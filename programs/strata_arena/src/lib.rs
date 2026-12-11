//! Strata arena: risk-balanced team rounds settled pro rata in a stake token (free-play points).
//! Version 1 rounds (seeds round, vault, position): entries open when a round is created and close at start_ts; one
//! entry per wallet per round, on one team; no boost (shares = amount), no moves, no fees. Version 2 rounds (seeds round2,
//! vault2, position2): the same entry rule plus an early boost (shares = points x 1.25x falling to 1.00x at start_ts) and
//! one move per position during checkpoints 6 to 18 (at most 50%, 4% fee kept in the round); winners and payouts follow
//! shares. A separate `payer` signer covers account rent on join and claim,
//! so a sponsor can pay for players. Every round stores two fingerprints: `snapshot_hash` (the drafted teams,
//! weights and config, fixed at creation) and `settlement_hash` (the scored price payload). Anyone can recompute both
//! off-chain (`npm run round:verify`).
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, MintTo, TokenAccount, TokenInterface, TransferChecked};

declare_id!("Hbn9jC3AJG1ttTeu4tfEfhoppcEeiLV8KiecNr7FKmjf");

pub const MAX_FACTIONS: usize = 4;
/// A round always spans this many scoring checkpoints (24 x 5 minutes = 2 hours, or 24 hours hourly).
pub const ROUND_CHECKPOINTS: i64 = 24;
/// A badge win needs at least 1 whole token (6 decimals) on the winning team.
pub const MIN_BADGE_STAKE: u64 = 1_000_000;
pub const TIER_THRESHOLDS: [u16; 3] = [1, 3, 7];

pub const CONFIG_SEED: &[u8] = b"config";
pub const ROUND_SEED: &[u8] = b"round";
pub const VAULT_SEED: &[u8] = b"vault";
pub const POSITION_SEED: &[u8] = b"position";
pub const PROGRESSION_SEED: &[u8] = b"progression";
pub const CLAIM_SEED: &[u8] = b"claim";
/// Kinds of points. Only play points exist today: free, no cash value, never withdrawable, on the config's stake mint.
/// A later SOL-backed kind gets its own number (and mint), so its claim records live at different addresses.
pub const POINTS_KIND_PLAY: u8 = 0;
/// Whole play points a wallet can claim, once ever.
pub const PLAY_CLAIM_POINTS: u64 = 500;

// Version 2 rounds (early boost, shares, one move per position).
pub const ROUND2_SEED: &[u8] = b"round2";
pub const VAULT2_SEED: &[u8] = b"vault2";
pub const POSITION2_SEED: &[u8] = b"position2";
pub const BPS: u128 = 10_000;
/// Boost when entries open (1.25x), falling in a straight line to 1.00x at start_ts.
pub const BOOST_START_BPS: u128 = 12_500;
pub const BOOST_END_BPS: u128 = 10_000;
/// A move may take at most 50% of the points on the source team, and pays a 4% fee that stays in the round.
pub const MOVE_MAX_BPS: u128 = 5_000;
pub const MOVE_FEE_BPS: u128 = 400;
/// The move window: from checkpoint 6 up to checkpoint 18 of the race; the last 6 checkpoints are locked.
pub const MOVE_OPEN_CHECKPOINT: i64 = 6;
pub const MOVE_CLOSE_CHECKPOINT: i64 = 18;

#[program]
pub mod strata_arena {
    use super::*;

    pub fn initialize_config(ctx: Context<InitializeConfig>, oracle_authority: Pubkey) -> Result<()> {
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.oracle_authority = oracle_authority;
        c.stake_mint = ctx.accounts.stake_mint.key();
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Admin or oracle only. Entries open now and close at start_ts; the round runs 24 checkpoints on cadence boundaries.
    pub fn create_round(
        ctx: Context<CreateRound>,
        round_id: u64,
        start_ts: i64,
        end_ts: i64,
        faction_count: u8,
        cadence_sec: u32,
        snapshot_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(now < start_ts, StrataError::InvalidRoundWindow);
        require!(
            cadence_sec >= 60 && start_ts % cadence_sec as i64 == 0 && end_ts - start_ts == ROUND_CHECKPOINTS * cadence_sec as i64,
            StrataError::InvalidRoundWindow
        );
        require!((2..=MAX_FACTIONS as u8).contains(&faction_count), StrataError::InvalidFactionIndex);
        require!(snapshot_hash != [0u8; 32], StrataError::MissingHash);
        let r = &mut ctx.accounts.round;
        r.round_id = round_id;
        r.creator = ctx.accounts.creator.key();
        r.vault = ctx.accounts.vault.key();
        r.open_ts = now;
        r.start_ts = start_ts;
        r.end_ts = end_ts;
        r.cadence_sec = cadence_sec;
        r.faction_count = faction_count;
        r.snapshot_hash = snapshot_hash;
        r.status = RoundStatus::Open;
        r.bump = ctx.bumps.round;
        r.vault_bump = ctx.bumps.vault;
        emit!(RoundCreated { round_id, start_ts, end_ts, faction_count, cadence_sec, snapshot_hash });
        Ok(())
    }

    /// One-time claim of free play points: creates the wallet's claim record for play points (`init`, so a second
    /// claim fails) and mints exactly PLAY_CLAIM_POINTS whole points to the wallet. The mint authority must sign;
    /// `payer` covers the record's rent.
    pub fn claim_play_points(ctx: Context<ClaimPlayPoints>) -> Result<()> {
        let amount = PLAY_CLAIM_POINTS.checked_mul(10u64.pow(ctx.accounts.stake_mint.decimals as u32)).ok_or_else(|| error!(StrataError::MathOverflow))?;
        let c = &mut ctx.accounts.claim;
        c.user = ctx.accounts.user.key();
        c.kind = POINTS_KIND_PLAY;
        c.amount = amount;
        c.claimed_at = Clock::get()?.unix_timestamp;
        c.bump = ctx.bumps.claim;
        token_interface::mint_to(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                MintTo { mint: ctx.accounts.stake_mint.to_account_info(), to: ctx.accounts.user_ata.to_account_info(), authority: ctx.accounts.mint_authority.to_account_info() },
            ),
            amount,
        )?;
        emit!(PointsClaimed { user: c.user, kind: POINTS_KIND_PLAY, amount });
        Ok(())
    }

    /// One entry per wallet per round (the position account can only be created once), on one team.
    pub fn join_round(ctx: Context<JoinRound>, round_id: u64, faction_idx: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now < r.start_ts, StrataError::EntriesClosed);
        require!(faction_idx < r.faction_count, StrataError::InvalidFactionIndex);
        require!(amount > 0, StrataError::ZeroAmount);
        let f = faction_idx as usize;
        r.faction_pools[f] = r.faction_pools[f].checked_add(amount).ok_or_else(|| error!(StrataError::MathOverflow))?;
        r.entries[f] = r.entries[f].checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;

        let p = &mut ctx.accounts.position;
        p.user = ctx.accounts.user.key();
        p.round_id = round_id;
        p.faction = faction_idx;
        p.amount = amount;
        p.bump = ctx.bumps.position;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.user_ata.to_account_info(),
                    mint: ctx.accounts.stake_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.stake_mint.decimals,
        )?;
        emit!(Joined { round_id, user: p.user, faction_idx, amount });
        Ok(())
    }

    /// Add points to the wallet's existing position in a round while its entries are open. Same team only (the
    /// position's own; there is no team argument), raises the position and that team's pool, never the player count.
    /// The transfer fails if the amount is above the wallet's balance. No account layout changes.
    pub fn add_to_position(ctx: Context<AddToPosition>, round_id: u64, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now < r.start_ts, StrataError::EntriesClosed);
        require!(amount > 0, StrataError::ZeroAmount);
        let p = &mut ctx.accounts.position;
        let f = p.faction as usize;
        r.faction_pools[f] = r.faction_pools[f].checked_add(amount).ok_or_else(|| error!(StrataError::MathOverflow))?;
        p.amount = p.amount.checked_add(amount).ok_or_else(|| error!(StrataError::MathOverflow))?;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.user_ata.to_account_info(),
                    mint: ctx.accounts.stake_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.stake_mint.decimals,
        )?;
        emit!(Joined { round_id, user: p.user, faction_idx: p.faction, amount });
        Ok(())
    }

    /// The oracle submits scores and the winner mask; the program recomputes the outcome from the scores and the
    /// on-chain team pools and rejects a mask that does not match. Refund outcomes require mask 0.
    pub fn settle_round(
        ctx: Context<SettleRound>,
        round_id: u64,
        faction_scores: [i64; MAX_FACTIONS],
        winning_factions_mask: u8,
        settlement_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now >= r.end_ts, StrataError::RoundNotEnded);
        let n = r.faction_count as usize;
        require!(faction_scores[n..].iter().all(|s| *s == 0), StrataError::InvalidFactionIndex);
        require!(settlement_hash != [0u8; 32], StrataError::MissingHash);

        let computed = compute_outcome(&faction_scores, &r.faction_pools, n);
        require!(computed == winning_factions_mask, StrataError::InvalidWinningMask);
        r.faction_scores = faction_scores;
        r.settlement_hash = settlement_hash;
        r.winning_factions_mask = computed;
        if computed == 0 {
            r.status = RoundStatus::CancelledRefundable;
            emit!(RoundSettled { round_id, winning_factions_mask: 0, refundable: true, prize: 0, settlement_hash });
            return Ok(());
        }
        let mut total: u64 = 0;
        let mut winning: u64 = 0;
        for i in 0..n {
            total = total.checked_add(r.faction_pools[i]).ok_or_else(|| error!(StrataError::MathOverflow))?;
            if computed & (1 << i) != 0 {
                winning += r.faction_pools[i];
            }
        }
        require!(ctx.accounts.vault.amount >= total, StrataError::VaultShortfall);
        r.prize = total;
        r.winning_pool = winning;
        r.status = RoundStatus::Settled;
        emit!(RoundSettled { round_id, winning_factions_mask: computed, refundable: false, prize: total, settlement_hash });
        Ok(())
    }

    /// Collect a win: pro rata share of the whole pot. Credits a badge win to the entry's team (one team per entry,
    /// so spreading across teams is impossible). `payer` covers the progression account's rent.
    pub fn claim_payout(ctx: Context<ClaimPayout>, round_id: u64) -> Result<()> {
        let r = &ctx.accounts.round;
        let p = &mut ctx.accounts.position;
        require!(r.status == RoundStatus::Settled, StrataError::NotSettled);
        require!(!p.claimed, StrataError::AlreadyClaimed);
        require!(r.winning_factions_mask & (1 << p.faction) != 0, StrataError::NotAWinner);
        p.claimed = true;
        let payout = u64::try_from((r.prize as u128) * (p.amount as u128) / (r.winning_pool as u128)).map_err(|_| error!(StrataError::MathOverflow))?;
        let user = ctx.accounts.user.key();
        let prog = &mut ctx.accounts.progression;
        if prog.user == Pubkey::default() {
            prog.user = user;
            prog.bump = ctx.bumps.progression;
        }
        if p.amount >= MIN_BADGE_STAKE {
            let i = p.faction as usize;
            prog.wins[i] = prog.wins[i].checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
            prog.total_wins = prog.total_wins.checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
            let tier = tier_for(prog.wins[i]);
            if tier > prog.tiers[i] {
                prog.tiers[i] = tier;
                emit!(BadgeEarned { user, doctrine: i as u8, tier, wins: prog.wins[i] });
            }
        }
        transfer_from_vault(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.stake_mint, &ctx.accounts.user_ata, r, round_id, payout)?;
        emit!(PayoutClaimed { round_id, user, amount: payout });
        Ok(())
    }

    pub fn claim_refund(ctx: Context<ClaimRefund>, round_id: u64) -> Result<()> {
        let r = &ctx.accounts.round;
        let p = &mut ctx.accounts.position;
        require!(r.status == RoundStatus::CancelledRefundable, StrataError::NotRefundable);
        require!(!p.claimed, StrataError::AlreadyClaimed);
        p.claimed = true;
        let amount = p.amount;
        transfer_from_vault(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.stake_mint, &ctx.accounts.user_ata, r, round_id, amount)?;
        emit!(RoundRefunded { round_id, user: ctx.accounts.user.key(), amount });
        Ok(())
    }

    // ---------------- Version 2 rounds: early boost, shares and one move per position ----------------
    // Separate accounts (seeds round2, vault2, position2), so version 1 rounds stay readable and collectable as before.

    /// Admin or oracle only. Same window rules as create_round; the round keeps shares per team and move fees.
    pub fn create_round_v2(
        ctx: Context<CreateRoundV2>,
        round_id: u64,
        start_ts: i64,
        end_ts: i64,
        faction_count: u8,
        cadence_sec: u32,
        snapshot_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(now < start_ts, StrataError::InvalidRoundWindow);
        require!(
            cadence_sec >= 60 && start_ts % cadence_sec as i64 == 0 && end_ts - start_ts == ROUND_CHECKPOINTS * cadence_sec as i64,
            StrataError::InvalidRoundWindow
        );
        require!((2..=MAX_FACTIONS as u8).contains(&faction_count), StrataError::InvalidFactionIndex);
        require!(snapshot_hash != [0u8; 32], StrataError::MissingHash);
        let r = &mut ctx.accounts.round;
        r.round_id = round_id;
        r.creator = ctx.accounts.creator.key();
        r.vault = ctx.accounts.vault.key();
        r.open_ts = now;
        r.start_ts = start_ts;
        r.end_ts = end_ts;
        r.cadence_sec = cadence_sec;
        r.faction_count = faction_count;
        r.snapshot_hash = snapshot_hash;
        r.status = RoundStatus::Open;
        r.bump = ctx.bumps.round;
        r.vault_bump = ctx.bumps.vault;
        emit!(RoundCreated { round_id, start_ts, end_ts, faction_count, cadence_sec, snapshot_hash });
        Ok(())
    }

    /// One team per wallet at join (the position can only be created once). Shares = points x the boost of the moment.
    pub fn join_round_v2(ctx: Context<JoinRoundV2>, round_id: u64, faction_idx: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now < r.start_ts, StrataError::EntriesClosed);
        require!(faction_idx < r.faction_count, StrataError::InvalidFactionIndex);
        require!(amount > 0, StrataError::ZeroAmount);
        let f = faction_idx as usize;
        let weight = boost_bps(r.open_ts, r.start_ts, now);
        let shares = mul_div(amount as u128, weight, BPS)?;
        r.faction_pools[f] = add_u64(r.faction_pools[f], amount)?;
        r.faction_shares[f] = add_u128(r.faction_shares[f], shares)?;
        r.entries[f] = r.entries[f].checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;

        let p = &mut ctx.accounts.position;
        p.user = ctx.accounts.user.key();
        p.round_id = round_id;
        p.faction = faction_idx;
        p.stakes[f] = amount;
        p.shares[f] = shares;
        p.deposited = amount;
        p.bump = ctx.bumps.position;
        stake_in(&ctx.accounts.token_program, &ctx.accounts.user_ata, &ctx.accounts.stake_mint, &ctx.accounts.vault, &ctx.accounts.user, amount)?;
        emit!(JoinedV2 { round_id, user: p.user, faction_idx, amount, shares, boost_bps: weight as u16 });
        Ok(())
    }

    /// Top up the position's own team while entries are open, at the boost of the moment. Never raises the player count.
    pub fn add_to_position_v2(ctx: Context<AddToPositionV2>, round_id: u64, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now < r.start_ts, StrataError::EntriesClosed);
        require!(amount > 0, StrataError::ZeroAmount);
        let p = &mut ctx.accounts.position;
        let f = p.faction as usize;
        let weight = boost_bps(r.open_ts, r.start_ts, now);
        let shares = mul_div(amount as u128, weight, BPS)?;
        r.faction_pools[f] = add_u64(r.faction_pools[f], amount)?;
        r.faction_shares[f] = add_u128(r.faction_shares[f], shares)?;
        p.stakes[f] = add_u64(p.stakes[f], amount)?;
        p.shares[f] = add_u128(p.shares[f], shares)?;
        p.deposited = add_u64(p.deposited, amount)?;
        stake_in(&ctx.accounts.token_program, &ctx.accounts.user_ata, &ctx.accounts.stake_mint, &ctx.accounts.vault, &ctx.accounts.user, amount)?;
        emit!(JoinedV2 { round_id, user: p.user, faction_idx: p.faction, amount, shares, boost_bps: weight as u16 });
        Ok(())
    }

    /// One move per position, from checkpoint 6 to checkpoint 18 of the race: at most 50% of the points on the source
    /// team; a 4% fee (floor) stays in the round; the moved shares keep their boost, scaled by (amount - fee) / amount.
    pub fn move_points(ctx: Context<MovePoints>, round_id: u64, from_faction: u8, to_faction: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        let p = &mut ctx.accounts.position;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        let c = r.cadence_sec as i64;
        require!(now >= r.start_ts + MOVE_OPEN_CHECKPOINT * c && now < r.start_ts + MOVE_CLOSE_CHECKPOINT * c, StrataError::MoveWindowClosed);
        require!(from_faction < r.faction_count && to_faction < r.faction_count, StrataError::InvalidFactionIndex);
        require!(from_faction != to_faction, StrataError::SameTeamMove);
        require!(!p.moved, StrataError::AlreadyMoved);
        require!(amount > 0, StrataError::ZeroAmount);
        let (from, to) = (from_faction as usize, to_faction as usize);
        require!(p.stakes[from] > 0, StrataError::NothingToMove);
        let max = mul_div(p.stakes[from] as u128, MOVE_MAX_BPS, BPS)?;
        require!((amount as u128) <= max, StrataError::MoveTooLarge);

        let fee = mul_div(amount as u128, MOVE_FEE_BPS, BPS)? as u64;
        let net = amount - fee;
        let shares_out = mul_div(p.shares[from], amount as u128, p.stakes[from] as u128)?;
        let shares_in = mul_div(shares_out, net as u128, amount as u128)?;
        if p.stakes[to] == 0 {
            r.entries[to] = r.entries[to].checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
        }
        p.stakes[from] = sub_u64(p.stakes[from], amount)?;
        p.shares[from] = sub_u128(p.shares[from], shares_out)?;
        p.stakes[to] = add_u64(p.stakes[to], net)?;
        p.shares[to] = add_u128(p.shares[to], shares_in)?;
        r.faction_pools[from] = sub_u64(r.faction_pools[from], amount)?;
        r.faction_shares[from] = sub_u128(r.faction_shares[from], shares_out)?;
        r.faction_pools[to] = add_u64(r.faction_pools[to], net)?;
        r.faction_shares[to] = add_u128(r.faction_shares[to], shares_in)?;
        r.move_fees = add_u64(r.move_fees, fee)?;
        p.moved = true;
        emit!(PointsMoved { round_id, user: p.user, from_faction, to_faction, amount, fee, shares_out, shares_in });
        Ok(())
    }

    /// Like settle_round, but the winners are recomputed from the scores and the on-chain team SHARES (a team with no
    /// shares cannot win). The prize is every point in the round: stakes plus move fees, no protocol fee.
    pub fn settle_round_v2(
        ctx: Context<SettleRoundV2>,
        round_id: u64,
        faction_scores: [i64; MAX_FACTIONS],
        winning_factions_mask: u8,
        settlement_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now >= r.end_ts, StrataError::RoundNotEnded);
        let n = r.faction_count as usize;
        require!(faction_scores[n..].iter().all(|s| *s == 0), StrataError::InvalidFactionIndex);
        require!(settlement_hash != [0u8; 32], StrataError::MissingHash);
        let computed = compute_outcome_shares(&faction_scores, &r.faction_shares, n);
        require!(computed == winning_factions_mask, StrataError::InvalidWinningMask);
        r.faction_scores = faction_scores;
        r.settlement_hash = settlement_hash;
        r.winning_factions_mask = computed;
        if computed == 0 {
            r.status = RoundStatus::CancelledRefundable;
            emit!(RoundSettled { round_id, winning_factions_mask: 0, refundable: true, prize: 0, settlement_hash });
            return Ok(());
        }
        let mut total: u64 = r.move_fees;
        let mut winning: u128 = 0;
        for i in 0..n {
            total = add_u64(total, r.faction_pools[i])?;
            if computed & (1 << i) != 0 {
                winning = add_u128(winning, r.faction_shares[i])?;
            }
        }
        require!(ctx.accounts.vault.amount >= total, StrataError::VaultShortfall);
        r.prize = total;
        r.winning_shares = winning;
        r.status = RoundStatus::Settled;
        emit!(RoundSettled { round_id, winning_factions_mask: computed, refundable: false, prize: total, settlement_hash });
        Ok(())
    }

    /// Collect a win: prize x my shares on winning teams / all winning shares, rounded down. A badge win goes only to
    /// the team holding more than 50% of the position's points (and at least 1 point), if that team won.
    pub fn claim_payout_v2(ctx: Context<ClaimPayoutV2>, round_id: u64) -> Result<()> {
        let r = &ctx.accounts.round;
        let p = &mut ctx.accounts.position;
        require!(r.status == RoundStatus::Settled, StrataError::NotSettled);
        require!(!p.claimed, StrataError::AlreadyClaimed);
        let n = r.faction_count as usize;
        let mut mine: u128 = 0;
        for i in 0..n {
            if r.winning_factions_mask & (1 << i) != 0 {
                mine = add_u128(mine, p.shares[i])?;
            }
        }
        require!(mine > 0, StrataError::NotAWinner);
        p.claimed = true;
        let payout = u64::try_from(mul_div(r.prize as u128, mine, r.winning_shares)?).map_err(|_| error!(StrataError::MathOverflow))?;
        let user = ctx.accounts.user.key();
        let prog = &mut ctx.accounts.progression;
        if prog.user == Pubkey::default() {
            prog.user = user;
            prog.bump = ctx.bumps.progression;
        }
        match primary_faction(&p.stakes, n) {
            Some(i) if r.winning_factions_mask & (1 << i) != 0 => {
                prog.wins[i] = prog.wins[i].checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
                prog.total_wins = prog.total_wins.checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
                let tier = tier_for(prog.wins[i]);
                if tier > prog.tiers[i] {
                    prog.tiers[i] = tier;
                    emit!(BadgeEarned { user, doctrine: i as u8, tier, wins: prog.wins[i] });
                }
            }
            _ => emit!(BadgeSkipped { user, round_id }),
        }
        let id = round_id.to_le_bytes();
        let seeds: &[&[u8]] = &[ROUND2_SEED, &id, &[r.bump]];
        pay_out(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.stake_mint, &ctx.accounts.user_ata, &r.to_account_info(), seeds, payout)?;
        emit!(PayoutClaimed { round_id, user, amount: payout });
        Ok(())
    }

    /// Refund: everything the position deposited, a move fee included.
    pub fn claim_refund_v2(ctx: Context<ClaimRefundV2>, round_id: u64) -> Result<()> {
        let r = &ctx.accounts.round;
        let p = &mut ctx.accounts.position;
        require!(r.status == RoundStatus::CancelledRefundable, StrataError::NotRefundable);
        require!(!p.claimed, StrataError::AlreadyClaimed);
        p.claimed = true;
        let amount = p.deposited;
        let id = round_id.to_le_bytes();
        let seeds: &[&[u8]] = &[ROUND2_SEED, &id, &[r.bump]];
        pay_out(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.stake_mint, &ctx.accounts.user_ata, &r.to_account_info(), seeds, amount)?;
        emit!(RoundRefunded { round_id, user: ctx.accounts.user.key(), amount });
        Ok(())
    }
}

fn transfer_from_vault<'info>(
    token_program: &Interface<'info, TokenInterface>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    mint: &InterfaceAccount<'info, Mint>,
    to: &InterfaceAccount<'info, TokenAccount>,
    round: &Account<'info, Round>,
    round_id: u64,
    amount: u64,
) -> Result<()> {
    let id = round_id.to_le_bytes();
    let seeds: &[&[u8]] = &[ROUND_SEED, &id, &[round.bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked { from: vault.to_account_info(), mint: mint.to_account_info(), to: to.to_account_info(), authority: round.to_account_info() },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}

/// 0 = no badge, 1 = Tier I (1 win), 2 = Tier II (3 wins), 3 = Tier III (7 wins).
pub fn tier_for(wins: u16) -> u8 {
    TIER_THRESHOLDS.iter().filter(|t| wins >= **t).count() as u8
}

/// Bitmask of winning teams, or 0 for a refund: fewer than 2 teams entered, or the top score has no entries.
/// Exact ties share the win; all-negative rounds pick the least negative.
pub fn compute_outcome(scores: &[i64; MAX_FACTIONS], pools: &[u64; MAX_FACTIONS], n: usize) -> u8 {
    if pools[..n].iter().filter(|s| **s > 0).count() < 2 {
        return 0;
    }
    let top = *scores[..n].iter().max().unwrap();
    (0..n).filter(|&i| scores[i] == top && pools[i] > 0).fold(0u8, |m, i| m | (1 << i))
}

fn stake_in<'info>(
    token_program: &Interface<'info, TokenInterface>,
    from: &InterfaceAccount<'info, TokenAccount>,
    mint: &InterfaceAccount<'info, Mint>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    user: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    token_interface::transfer_checked(
        CpiContext::new(
            token_program.key(),
            TransferChecked { from: from.to_account_info(), mint: mint.to_account_info(), to: vault.to_account_info(), authority: user.to_account_info() },
        ),
        amount,
        mint.decimals,
    )
}

fn pay_out<'info>(
    token_program: &Interface<'info, TokenInterface>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    mint: &InterfaceAccount<'info, Mint>,
    to: &InterfaceAccount<'info, TokenAccount>,
    authority: &AccountInfo<'info>,
    seeds: &[&[u8]],
    amount: u64,
) -> Result<()> {
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked { from: vault.to_account_info(), mint: mint.to_account_info(), to: to.to_account_info(), authority: authority.clone() },
            &[seeds],
        ),
        amount,
        mint.decimals,
    )
}

/// Share weight in bps: 12500 (1.25x) when entries open, falling in a straight line to 10000 (1.00x) at start_ts,
/// rounded down to a whole bps.
pub fn boost_bps(open_ts: i64, start_ts: i64, now: i64) -> u128 {
    if now <= open_ts || start_ts <= open_ts {
        return BOOST_START_BPS;
    }
    if now >= start_ts {
        return BOOST_END_BPS;
    }
    let span = (start_ts - open_ts) as u128;
    let elapsed = (now - open_ts) as u128;
    let drop = ((BOOST_START_BPS - BOOST_END_BPS) * elapsed + span - 1) / span;
    BOOST_START_BPS - drop
}

/// Winner mask from scores and team shares, or 0 for a refund: fewer than 2 teams hold shares, or the top score has
/// none. Exact ties share the win; all-negative rounds pick the least negative.
pub fn compute_outcome_shares(scores: &[i64; MAX_FACTIONS], shares: &[u128; MAX_FACTIONS], n: usize) -> u8 {
    if shares[..n].iter().filter(|s| **s > 0).count() < 2 {
        return 0;
    }
    let top = *scores[..n].iter().max().unwrap();
    (0..n).filter(|&i| scores[i] == top && shares[i] > 0).fold(0u8, |m, i| m | (1 << i))
}

/// The team holding a strict majority (> 50%) of the position's points, if that is at least MIN_BADGE_STAKE.
pub fn primary_faction(stakes: &[u64; MAX_FACTIONS], n: usize) -> Option<usize> {
    let total: u128 = stakes[..n].iter().map(|s| *s as u128).sum();
    (0..n).find(|&i| stakes[i] >= MIN_BADGE_STAKE && (stakes[i] as u128) * 2 > total)
}

fn mul_div(a: u128, b: u128, d: u128) -> Result<u128> {
    a.checked_mul(b).and_then(|x| x.checked_div(d)).ok_or_else(|| error!(StrataError::MathOverflow))
}
fn add_u64(a: u64, b: u64) -> Result<u64> { a.checked_add(b).ok_or_else(|| error!(StrataError::MathOverflow)) }
fn sub_u64(a: u64, b: u64) -> Result<u64> { a.checked_sub(b).ok_or_else(|| error!(StrataError::MathOverflow)) }
fn add_u128(a: u128, b: u128) -> Result<u128> { a.checked_add(b).ok_or_else(|| error!(StrataError::MathOverflow)) }
fn sub_u128(a: u128, b: u128) -> Result<u128> { a.checked_sub(b).ok_or_else(|| error!(StrataError::MathOverflow)) }

// ---------------- Accounts ----------------

#[account]
#[derive(InitSpace)]
pub struct ArenaConfig {
    pub admin: Pubkey,
    pub oracle_authority: Pubkey,
    pub stake_mint: Pubkey,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum RoundStatus {
    Open,
    Settled,
    CancelledRefundable,
}

#[account]
#[derive(InitSpace)]
pub struct Round {
    pub round_id: u64,
    pub creator: Pubkey,
    pub vault: Pubkey,
    /// Entries open at creation and close at start_ts.
    pub open_ts: i64,
    pub start_ts: i64,
    pub end_ts: i64,
    pub cadence_sec: u32,
    pub faction_count: u8,
    pub faction_pools: [u64; MAX_FACTIONS],
    pub entries: [u32; MAX_FACTIONS],
    pub faction_scores: [i64; MAX_FACTIONS],
    pub prize: u64,
    pub winning_pool: u64,
    pub winning_factions_mask: u8,
    pub status: RoundStatus,
    pub settlement_hash: [u8; 32],
    /// SHA-256 of the canonical draft snapshot (teams, weights, kappas, config); fixed at creation.
    pub snapshot_hash: [u8; 32],
    pub bump: u8,
    pub vault_bump: u8,
}

/// Per-wallet progression. Non-transferable by construction: the address is derived from the wallet, only
/// claim_payout writes it (for the signer's own winning entry), and no instruction changes `user` or closes it.
#[account]
#[derive(InitSpace)]
pub struct UserProgression {
    pub user: Pubkey,
    pub wins: [u16; MAX_FACTIONS],
    pub tiers: [u8; MAX_FACTIONS],
    pub total_wins: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct UserPosition {
    pub user: Pubkey,
    pub round_id: u64,
    pub faction: u8,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

/// A wallet's one-time claim of one kind of points. Address: [CLAIM_SEED, kind, user].
#[account]
#[derive(InitSpace)]
pub struct ClaimRecord {
    pub user: Pubkey,
    pub kind: u8,
    /// Base units minted by the claim.
    pub amount: u64,
    pub claimed_at: i64,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct ClaimPlayPoints<'info> {
    pub user: Signer<'info>,
    /// Pays the claim record's rent (a sponsor, or the user).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    /// `init` (not init_if_needed): a second claim by the same wallet fails here.
    #[account(init, payer = payer, space = 8 + ClaimRecord::INIT_SPACE, seeds = [CLAIM_SEED, &[POINTS_KIND_PLAY], user.key().as_ref()], bump)]
    pub claim: Account<'info, ClaimRecord>,
    #[account(mut)]
    pub stake_mint: InterfaceAccount<'info, Mint>,
    #[account(constraint = stake_mint.mint_authority == anchor_lang::solana_program::program_option::COption::Some(mint_authority.key()) @ StrataError::Unauthorized)]
    pub mint_authority: Signer<'info>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + ArenaConfig::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ArenaConfig>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct CreateRound<'info> {
    /// The admin or the oracle authority.
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint,
        constraint = creator.key() == config.admin || creator.key() == config.oracle_authority @ StrataError::Unauthorized
    )]
    pub config: Account<'info, ArenaConfig>,
    #[account(init, payer = creator, space = 8 + Round::INIT_SPACE, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump)]
    pub round: Account<'info, Round>,
    #[account(
        init, payer = creator, seeds = [VAULT_SEED, &round_id.to_le_bytes()], bump,
        token::mint = stake_mint, token::authority = round, token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct JoinRound<'info> {
    pub user: Signer<'info>,
    /// Pays the position account's rent (a sponsor, or the user).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// `init` (not init_if_needed): a second entry by the same wallet fails here.
    #[account(
        init, payer = payer, space = 8 + UserPosition::INIT_SPACE,
        seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump
    )]
    pub position: Account<'info, UserPosition>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct AddToPosition<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// The wallet's own position in this round (must exist: no init here).
    #[account(mut, seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, UserPosition>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct SettleRound<'info> {
    pub oracle: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.oracle_authority == oracle.key() @ StrataError::UnauthorizedOracle)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct ClaimPayout<'info> {
    pub user: Signer<'info>,
    /// Pays the progression account's rent on a first win (a sponsor, or the user).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, UserPosition>,
    #[account(
        init_if_needed, payer = payer, space = 8 + UserProgression::INIT_SPACE,
        seeds = [PROGRESSION_SEED, user.key().as_ref()], bump
    )]
    pub progression: Account<'info, UserProgression>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct ClaimRefund<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, UserPosition>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// Version 2 round: shares per team (points x boost), move fees, and the winning shares after settlement.
#[account]
#[derive(InitSpace)]
pub struct RoundV2 {
    pub round_id: u64,
    pub creator: Pubkey,
    pub vault: Pubkey,
    pub open_ts: i64,
    pub start_ts: i64,
    pub end_ts: i64,
    pub cadence_sec: u32,
    pub faction_count: u8,
    pub faction_pools: [u64; MAX_FACTIONS],
    pub faction_shares: [u128; MAX_FACTIONS],
    pub entries: [u32; MAX_FACTIONS],
    pub faction_scores: [i64; MAX_FACTIONS],
    /// 4% fees of moves, kept in the round's prize.
    pub move_fees: u64,
    pub prize: u64,
    pub winning_shares: u128,
    pub winning_factions_mask: u8,
    pub status: RoundStatus,
    pub settlement_hash: [u8; 32],
    pub snapshot_hash: [u8; 32],
    pub bump: u8,
    pub vault_bump: u8,
}

/// Version 2 position: one team at join; after its one move it can hold two teams.
#[account]
#[derive(InitSpace)]
pub struct PositionV2 {
    pub user: Pubkey,
    pub round_id: u64,
    /// The team chosen at join; top ups go here.
    pub faction: u8,
    pub stakes: [u64; MAX_FACTIONS],
    pub shares: [u128; MAX_FACTIONS],
    /// Every point paid in (a move fee included): the refund amount.
    pub deposited: u64,
    pub moved: bool,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct CreateRoundV2<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint,
        constraint = creator.key() == config.admin || creator.key() == config.oracle_authority @ StrataError::Unauthorized
    )]
    pub config: Account<'info, ArenaConfig>,
    #[account(init, payer = creator, space = 8 + RoundV2::INIT_SPACE, seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump)]
    pub round: Account<'info, RoundV2>,
    #[account(
        init, payer = creator, seeds = [VAULT2_SEED, &round_id.to_le_bytes()], bump,
        token::mint = stake_mint, token::authority = round, token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct JoinRoundV2<'info> {
    pub user: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, RoundV2>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init, payer = payer, space = 8 + PositionV2::INIT_SPACE,
        seeds = [POSITION2_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump
    )]
    pub position: Account<'info, PositionV2>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct AddToPositionV2<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, RoundV2>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION2_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, PositionV2>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct MovePoints<'info> {
    pub user: Signer<'info>,
    #[account(mut, seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, RoundV2>,
    #[account(mut, seeds = [POSITION2_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, PositionV2>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct SettleRoundV2<'info> {
    pub oracle: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = config.oracle_authority == oracle.key() @ StrataError::UnauthorizedOracle)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, RoundV2>,
    #[account(address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct ClaimPayoutV2<'info> {
    pub user: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, RoundV2>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION2_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, PositionV2>,
    #[account(
        init_if_needed, payer = payer, space = 8 + UserProgression::INIT_SPACE,
        seeds = [PROGRESSION_SEED, user.key().as_ref()], bump
    )]
    pub progression: Account<'info, UserProgression>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct ClaimRefundV2<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = stake_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(seeds = [ROUND2_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, RoundV2>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION2_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, PositionV2>,
    #[account(mut, token::mint = stake_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub stake_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

// ---------------- Events & errors ----------------

#[event]
pub struct RoundCreated { pub round_id: u64, pub start_ts: i64, pub end_ts: i64, pub faction_count: u8, pub cadence_sec: u32, pub snapshot_hash: [u8; 32] }
#[event]
pub struct Joined { pub round_id: u64, pub user: Pubkey, pub faction_idx: u8, pub amount: u64 }
#[event]
pub struct RoundSettled { pub round_id: u64, pub winning_factions_mask: u8, pub refundable: bool, pub prize: u64, pub settlement_hash: [u8; 32] }
#[event]
pub struct PayoutClaimed { pub round_id: u64, pub user: Pubkey, pub amount: u64 }
#[event]
pub struct RoundRefunded { pub round_id: u64, pub user: Pubkey, pub amount: u64 }
#[event]
pub struct PointsClaimed { pub user: Pubkey, pub kind: u8, pub amount: u64 }
#[event]
pub struct BadgeEarned { pub user: Pubkey, pub doctrine: u8, pub tier: u8, pub wins: u16 }
#[event]
pub struct JoinedV2 { pub round_id: u64, pub user: Pubkey, pub faction_idx: u8, pub amount: u64, pub shares: u128, pub boost_bps: u16 }
#[event]
pub struct PointsMoved { pub round_id: u64, pub user: Pubkey, pub from_faction: u8, pub to_faction: u8, pub amount: u64, pub fee: u64, pub shares_out: u128, pub shares_in: u128 }
#[event]
pub struct BadgeSkipped { pub user: Pubkey, pub round_id: u64 }

#[error_code]
pub enum StrataError {
    InvalidRoundWindow,
    InvalidFactionIndex,
    ZeroAmount,
    RoundNotEnded,
    AlreadySettled,
    NotSettled,
    AlreadyClaimed,
    NotAWinner,
    UnauthorizedOracle,
    MathOverflow,
    EntriesClosed,
    NotRefundable,
    InvalidWinningMask,
    VaultShortfall,
    Unauthorized,
    MissingHash,
    // version 2 (new codes go at the end so earlier codes keep their numbers)
    MoveWindowClosed,
    AlreadyMoved,
    MoveTooLarge,
    SameTeamMove,
    NothingToMove,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outcome_rules() {
        let s = [1u64, 1, 1, 1];
        assert_eq!(compute_outcome(&[-5, -2, -9, -3], &s, 4), 0b0010);
        assert_eq!(compute_outcome(&[7, 7, 1, 7], &[1, 1, 1, 0], 4), 0b0011);
        assert_eq!(compute_outcome(&[1, 2, 3, 4], &[0, 0, 0, 0], 4), 0);
        assert_eq!(compute_outcome(&[1, 2, 3, 4], &[0, 5, 0, 0], 4), 0);
        assert_eq!(compute_outcome(&[1, 2, 3, 9], &[5, 5, 0, 0], 4), 0);
        assert_eq!(compute_outcome(&[9, 2, 0, 0], &[5, 5, 0, 0], 2), 0b01);
    }
    #[test]
    fn boost_line() {
        assert_eq!(boost_bps(1000, 2000, 1000), 12_500);
        assert_eq!(boost_bps(1000, 2000, 1500), 11_250);
        assert_eq!(boost_bps(1000, 2000, 1999), 10_000);
        assert_eq!(boost_bps(1000, 2000, 1001), 12_497);
        assert_eq!(boost_bps(1000, 2000, 2000), 10_000);
    }
    #[test]
    fn primary_faction_rule() {
        assert_eq!(primary_faction(&[60_000_000, 40_000_000, 0, 0], 4), Some(0));
        assert_eq!(primary_faction(&[50_000_000, 50_000_000, 0, 0], 4), None);
        assert_eq!(primary_faction(&[900_000, 0, 0, 0], 4), None);
    }
    #[test]
    fn tiers() {
        let got: Vec<u8> = [0u16, 1, 2, 3, 6, 7, 100].iter().map(|w| tier_for(*w)).collect();
        assert_eq!(got, vec![0, 1, 1, 2, 2, 3, 3]);
    }
}
