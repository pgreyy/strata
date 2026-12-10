//! Strata arena: risk-balanced team rounds settled pro rata in a stake token (free-play points).
//! Rules: entries open when a round is created and close at start_ts; one entry per wallet per round, on one team;
//! no boost (shares = amount), no pivots, no fees. A separate `payer` signer covers account rent on join and claim,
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
    fn tiers() {
        let got: Vec<u8> = [0u16, 1, 2, 3, 6, 7, 100].iter().map(|w| tier_for(*w)).collect();
        assert_eq!(got, vec![0, 1, 1, 2, 2, 3, 3]);
    }
}
