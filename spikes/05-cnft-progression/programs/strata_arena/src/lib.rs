//! Strata arena: 24h parimutuel squad rounds settled in USDC.
//! Spike 03. Mirrors spikes/02-scoring-engine/src/parimutuel.ts (approved decisions in docs/SPIKE_NOTES.md).
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

declare_id!("9SitDaYmWm4yREJYdrB1x8jaD1j8BkfMfXba2iXgd5wG");

pub const BPS: u128 = 10_000;
pub const MAX_FACTIONS: usize = 4;
pub const BOOST_START_BPS: u128 = 12_500;
pub const BOOST_END_BPS: u128 = 10_000;
pub const MAX_FEE_BPS: u16 = 1_000; // 10% ceiling on either fee

pub const CONFIG_SEED: &[u8] = b"config";
pub const ROUND_SEED: &[u8] = b"round";
pub const VAULT_SEED: &[u8] = b"vault";
pub const POSITION_SEED: &[u8] = b"position";
pub const PROGRESSION_SEED: &[u8] = b"progression";
/// Faction index i is always doctrine i: 0 Vault Tactician, 1 Trend Rider, 2 Pack Scout, 3 Contrarian Edge.
pub const TIER_THRESHOLDS: [u16; 3] = [1, 3, 7];
/// A win only counts toward a doctrine when the winning stake on that faction is at least 1 USDC (anti dust-farming).
pub const MIN_BADGE_STAKE: u64 = 1_000_000;

#[program]
pub mod strata_arena {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        oracle_authority: Pubkey,
        protocol_fee_bps: u16,
        pivot_fee_bps: u16,
        max_pivot_bps: u16,
    ) -> Result<()> {
        require!(
            protocol_fee_bps <= MAX_FEE_BPS && pivot_fee_bps <= MAX_FEE_BPS && max_pivot_bps > 0 && max_pivot_bps <= 10_000,
            StrataError::InvalidFeeConfig
        );
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.oracle_authority = oracle_authority;
        c.usdc_mint = ctx.accounts.usdc_mint.key();
        c.treasury_ata = ctx.accounts.treasury_ata.key();
        c.protocol_fee_bps = protocol_fee_bps;
        c.pivot_fee_bps = pivot_fee_bps;
        c.max_pivot_bps = max_pivot_bps;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn create_round(
        ctx: Context<CreateRound>,
        round_id: u64,
        start_ts: i64,
        early_boost_end_ts: i64,
        pivot_end_ts: i64,
        end_ts: i64,
        faction_count: u8,
    ) -> Result<()> {
        require!(
            start_ts < early_boost_end_ts && early_boost_end_ts <= pivot_end_ts && pivot_end_ts <= end_ts,
            StrataError::InvalidRoundWindow
        );
        require!((2..=MAX_FACTIONS as u8).contains(&faction_count), StrataError::InvalidFactionIndex);
        let r = &mut ctx.accounts.round;
        r.round_id = round_id;
        r.creator = ctx.accounts.admin.key();
        r.usdc_vault = ctx.accounts.vault.key();
        r.start_ts = start_ts;
        r.early_boost_end_ts = early_boost_end_ts;
        r.pivot_end_ts = pivot_end_ts;
        r.end_ts = end_ts;
        r.faction_count = faction_count;
        r.status = RoundStatus::Open;
        r.bump = ctx.bumps.round;
        r.vault_bump = ctx.bumps.vault;
        emit!(RoundCreated { round_id, start_ts, end_ts, faction_count });
        Ok(())
    }

    pub fn place_stake(ctx: Context<PlaceStake>, round_id: u64, faction_idx: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now >= r.start_ts && now < r.pivot_end_ts, StrataError::StakingClosed);
        let f = faction(r, faction_idx)?;
        require!(amount > 0, StrataError::ZeroAmount);

        let weight = boost_bps(r, now)?;
        let shares = mul_div(amount as u128, weight, BPS)?;

        let p = &mut ctx.accounts.position;
        if p.user == Pubkey::default() {
            p.user = ctx.accounts.user.key();
            p.round_id = round_id;
            p.bump = ctx.bumps.position;
        }
        r.faction_pools[f] = add_u64(r.faction_pools[f], amount)?;
        r.faction_shares[f] = add_u128(r.faction_shares[f], shares)?;
        p.faction_stakes[f] = add_u64(p.faction_stakes[f], amount)?;
        p.faction_shares[f] = add_u128(p.faction_shares[f], shares)?;
        p.deposited = add_u64(p.deposited, amount)?;

        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.user_ata.to_account_info(),
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.usdc_mint.decimals,
        )?;
        emit!(StakePlaced { round_id, user: p.user, faction_idx, amount, shares, weight_bps: weight as u16 });
        Ok(())
    }

    pub fn pivot_stake(ctx: Context<PivotStake>, round_id: u64, from_faction: u8, to_faction: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let r = &mut ctx.accounts.round;
        let p = &mut ctx.accounts.position;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now >= r.early_boost_end_ts && now < r.pivot_end_ts, StrataError::PivotWindowClosed);
        let from = faction(r, from_faction)?;
        let to = faction(r, to_faction)?;
        require!(from != to, StrataError::SameFactionPivot);
        require!(amount > 0, StrataError::ZeroAmount);
        require!(p.pivots_used < 1, StrataError::PivotLimitExceeded);
        let max = mul_div(p.faction_stakes[from] as u128, cfg.max_pivot_bps as u128, BPS)?;
        require!((amount as u128) <= max, StrataError::PivotExceedsMaxPercent);

        let fee = mul_div(amount as u128, cfg.pivot_fee_bps as u128, BPS)? as u64;
        let net = amount - fee;
        let shares_out = mul_div(p.faction_shares[from], amount as u128, p.faction_stakes[from] as u128)?;
        let shares_in = mul_div(shares_out, net as u128, amount as u128)?;

        p.faction_stakes[from] = sub_u64(p.faction_stakes[from], amount)?;
        p.faction_shares[from] = sub_u128(p.faction_shares[from], shares_out)?;
        p.faction_stakes[to] = add_u64(p.faction_stakes[to], net)?;
        p.faction_shares[to] = add_u128(p.faction_shares[to], shares_in)?;
        r.faction_pools[from] = sub_u64(r.faction_pools[from], amount)?;
        r.faction_shares[from] = sub_u128(r.faction_shares[from], shares_out)?;
        r.faction_pools[to] = add_u64(r.faction_pools[to], net)?;
        r.faction_shares[to] = add_u128(r.faction_shares[to], shares_in)?;
        r.pivot_fees = add_u64(r.pivot_fees, fee)?;
        p.pivots_used += 1;
        emit!(StakePivoted { round_id, user: p.user, from_faction, to_faction, amount, fee, shares_out, shares_in });
        Ok(())
    }

    /// The oracle submits scores and the winner mask; the program recomputes the outcome from the scores and
    /// on-chain shares and rejects a mask that does not match. Refund outcomes require mask 0.
    pub fn settle_round(
        ctx: Context<SettleRound>,
        round_id: u64,
        faction_scores: [i64; MAX_FACTIONS],
        winning_factions_mask: u8,
        settlement_hash: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::Open, StrataError::AlreadySettled);
        require!(now >= r.end_ts, StrataError::RoundNotEnded);
        let n = r.faction_count as usize;
        require!(faction_scores[n..].iter().all(|s| *s == 0), StrataError::InvalidFactionIndex);

        let computed = compute_outcome(&faction_scores, &r.faction_shares, n);
        require!(computed == winning_factions_mask, StrataError::InvalidWinningMask);
        r.faction_scores = faction_scores;
        r.settlement_hash = settlement_hash;
        r.winning_factions_mask = computed;

        if computed == 0 {
            r.status = RoundStatus::CancelledRefundable;
            emit!(RoundSettled { round_id, winning_factions_mask: 0, refundable: true, protocol_fee: 0, net_prize: 0 });
            return Ok(());
        }

        let mut total: u64 = r.pivot_fees;
        for i in 0..n {
            total = add_u64(total, r.faction_pools[i])?;
        }
        require!(ctx.accounts.vault.amount >= total, StrataError::VaultShortfall);
        let fee = mul_div(total as u128, cfg.protocol_fee_bps as u128, BPS)? as u64;
        let mut winning_shares: u128 = 0;
        for i in 0..n {
            if computed & (1 << i) != 0 {
                winning_shares = add_u128(winning_shares, r.faction_shares[i])?;
            }
        }
        require!(winning_shares > 0, StrataError::ZeroWinningShares);
        r.net_prize = total - fee;
        r.winning_shares = winning_shares;
        r.status = RoundStatus::Settled;

        if fee > 0 {
            let id = round_id.to_le_bytes();
            let seeds: &[&[u8]] = &[ROUND_SEED, &id, &[r.bump]];
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.vault.to_account_info(),
                        mint: ctx.accounts.usdc_mint.to_account_info(),
                        to: ctx.accounts.treasury_ata.to_account_info(),
                        authority: r.to_account_info(),
                    },
                    &[seeds],
                ),
                fee,
                ctx.accounts.usdc_mint.decimals,
            )?;
        }
        emit!(RoundSettled { round_id, winning_factions_mask: computed, refundable: false, protocol_fee: fee, net_prize: total - fee });
        Ok(())
    }

    pub fn claim_payout(ctx: Context<ClaimPayout>, round_id: u64) -> Result<()> {
        let payout = {
            let r = &ctx.accounts.round;
            let p = &mut ctx.accounts.position;
            require!(r.status == RoundStatus::Settled, StrataError::NotSettled);
            require!(!p.claimed, StrataError::AlreadyClaimed);
            let mut mine: u128 = 0;
            for i in 0..r.faction_count as usize {
                if r.winning_factions_mask & (1 << i) != 0 {
                    mine = add_u128(mine, p.faction_shares[i])?;
                }
            }
            require!(mine > 0, StrataError::ZeroWinningShares);
            p.claimed = true;
            u64::try_from(mul_div(r.net_prize as u128, mine, r.winning_shares)?).map_err(|_| error!(StrataError::MathOverflow))?
        };
        let user = ctx.accounts.user.key();
        // Progression: credit each winning faction where this position held at least MIN_BADGE_STAKE.
        {
            let mask = ctx.accounts.round.winning_factions_mask;
            let n = ctx.accounts.round.faction_count as usize;
            let stakes = ctx.accounts.position.faction_stakes;
            let prog = &mut ctx.accounts.progression;
            if prog.user == Pubkey::default() {
                prog.user = user;
                prog.bump = ctx.bumps.progression;
            }
            for i in 0..n {
                if mask & (1 << i) != 0 && stakes[i] >= MIN_BADGE_STAKE {
                    prog.wins[i] = prog.wins[i].checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
                    prog.total_wins = prog.total_wins.checked_add(1).ok_or_else(|| error!(StrataError::MathOverflow))?;
                    let tier = tier_for(prog.wins[i]);
                    if tier > prog.tiers[i] {
                        prog.tiers[i] = tier;
                        emit!(BadgeEarned { user, doctrine: i as u8, tier, wins: prog.wins[i] });
                    }
                }
            }
        }
        transfer_from_vault(
            &ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.usdc_mint, &ctx.accounts.user_ata,
            &ctx.accounts.round, round_id, payout,
        )?;
        emit!(PayoutClaimed { round_id, user, amount: payout });
        Ok(())
    }

    pub fn claim_refund(ctx: Context<Claim>, round_id: u64) -> Result<()> {
        let amount = {
            let p = &mut ctx.accounts.position;
            require!(ctx.accounts.round.status == RoundStatus::CancelledRefundable, StrataError::NotRefundable);
            require!(!p.claimed, StrataError::AlreadyClaimed);
            require!(p.deposited > 0, StrataError::ZeroAmount);
            p.claimed = true;
            p.deposited
        };
        pay_out(&ctx, round_id, amount)?;
        emit!(RoundRefunded { round_id, user: ctx.accounts.user.key(), amount });
        Ok(())
    }
}

fn pay_out(ctx: &Context<Claim>, round_id: u64, amount: u64) -> Result<()> {
    transfer_from_vault(
        &ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.usdc_mint, &ctx.accounts.user_ata,
        &ctx.accounts.round, round_id, amount,
    )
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
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: to.to_account_info(),
                authority: round.to_account_info(),
            },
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

/// Bitmask of winning factions, or 0 for a refund: fewer than 2 factions staked, or the top score unbacked.
/// Exact ties share the win; all-negative rounds pick the least negative.
pub fn compute_outcome(scores: &[i64; MAX_FACTIONS], shares: &[u128; MAX_FACTIONS], n: usize) -> u8 {
    if shares[..n].iter().filter(|s| **s > 0).count() < 2 {
        return 0;
    }
    let top = *scores[..n].iter().max().unwrap();
    (0..n).filter(|&i| scores[i] == top && shares[i] > 0).fold(0u8, |m, i| m | (1 << i))
}

/// 12500 bps at start_ts falling linearly (floor) to 10000 at early_boost_end_ts.
fn boost_bps(r: &Round, now: i64) -> Result<u128> {
    require!(now >= r.start_ts, StrataError::InvalidRoundWindow);
    if now >= r.early_boost_end_ts {
        return Ok(BOOST_END_BPS);
    }
    let elapsed = (now - r.start_ts) as u128;
    let span = (r.early_boost_end_ts - r.start_ts) as u128;
    Ok(BOOST_START_BPS - mul_div(BOOST_START_BPS - BOOST_END_BPS, elapsed, span)?)
}

fn faction(r: &Round, idx: u8) -> Result<usize> {
    require!(idx < r.faction_count, StrataError::InvalidFactionIndex);
    Ok(idx as usize)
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
    pub usdc_mint: Pubkey,
    pub treasury_ata: Pubkey,
    pub protocol_fee_bps: u16,
    pub pivot_fee_bps: u16,
    pub max_pivot_bps: u16,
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
    pub usdc_vault: Pubkey,
    pub start_ts: i64,
    pub early_boost_end_ts: i64,
    /// Stakes and pivots close here; this is also the lock time.
    pub pivot_end_ts: i64,
    pub end_ts: i64,
    pub faction_count: u8,
    pub faction_pools: [u64; MAX_FACTIONS],
    pub faction_shares: [u128; MAX_FACTIONS],
    pub faction_scores: [i64; MAX_FACTIONS],
    pub pivot_fees: u64,
    pub net_prize: u64,
    pub winning_shares: u128,
    pub winning_factions_mask: u8,
    pub status: RoundStatus,
    pub settlement_hash: [u8; 32],
    pub bump: u8,
    pub vault_bump: u8,
}

/// Per-wallet progression. Non-transferable by construction: the address is derived from the wallet, only
/// claim_payout writes it (and only for the signer's own winning position), and no instruction changes `user`
/// or closes it.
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
    pub faction_stakes: [u64; MAX_FACTIONS],
    pub faction_shares: [u128; MAX_FACTIONS],
    pub deposited: u64,
    pub pivots_used: u8,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + ArenaConfig::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, ArenaConfig>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    #[account(token::mint = usdc_mint)]
    pub treasury_ata: InterfaceAccount<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct CreateRound<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ StrataError::Unauthorized, has_one = usdc_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(init, payer = admin, space = 8 + Round::INIT_SPACE, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump)]
    pub round: Account<'info, Round>,
    #[account(
        init, payer = admin, seeds = [VAULT_SEED, &round_id.to_le_bytes()], bump,
        token::mint = usdc_mint, token::authority = round, token::token_program = token_program
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct PlaceStake<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = usdc_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.usdc_vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(
        init_if_needed, payer = user, space = 8 + UserPosition::INIT_SPACE,
        seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump
    )]
    pub position: Account<'info, UserPosition>,
    #[account(mut, token::mint = usdc_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct PivotStake<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, UserPosition>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct SettleRound<'info> {
    pub oracle: Signer<'info>,
    #[account(
        seeds = [CONFIG_SEED], bump = config.bump, has_one = usdc_mint, has_one = treasury_ata,
        constraint = config.oracle_authority == oracle.key() @ StrataError::UnauthorizedOracle
    )]
    pub config: Account<'info, ArenaConfig>,
    #[account(mut, seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.usdc_vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut)]
    pub treasury_ata: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct Claim<'info> {
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = usdc_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.usdc_vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, UserPosition>,
    #[account(mut, token::mint = usdc_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct ClaimPayout<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = usdc_mint)]
    pub config: Account<'info, ArenaConfig>,
    #[account(seeds = [ROUND_SEED, &round_id.to_le_bytes()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, address = round.usdc_vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, seeds = [POSITION_SEED, &round_id.to_le_bytes(), user.key().as_ref()], bump = position.bump, has_one = user)]
    pub position: Account<'info, UserPosition>,
    #[account(
        init_if_needed, payer = user, space = 8 + UserProgression::INIT_SPACE,
        seeds = [PROGRESSION_SEED, user.key().as_ref()], bump
    )]
    pub progression: Account<'info, UserProgression>,
    #[account(mut, token::mint = usdc_mint, token::authority = user)]
    pub user_ata: InterfaceAccount<'info, TokenAccount>,
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

// ---------------- Events & errors ----------------

#[event]
pub struct RoundCreated { pub round_id: u64, pub start_ts: i64, pub end_ts: i64, pub faction_count: u8 }
#[event]
pub struct StakePlaced { pub round_id: u64, pub user: Pubkey, pub faction_idx: u8, pub amount: u64, pub shares: u128, pub weight_bps: u16 }
#[event]
pub struct StakePivoted { pub round_id: u64, pub user: Pubkey, pub from_faction: u8, pub to_faction: u8, pub amount: u64, pub fee: u64, pub shares_out: u128, pub shares_in: u128 }
#[event]
pub struct RoundSettled { pub round_id: u64, pub winning_factions_mask: u8, pub refundable: bool, pub protocol_fee: u64, pub net_prize: u64 }
#[event]
pub struct PayoutClaimed { pub round_id: u64, pub user: Pubkey, pub amount: u64 }
#[event]
pub struct RoundRefunded { pub round_id: u64, pub user: Pubkey, pub amount: u64 }
#[event]
pub struct BadgeEarned { pub user: Pubkey, pub doctrine: u8, pub tier: u8, pub wins: u16 }

#[error_code]
pub enum StrataError {
    InvalidRoundWindow,
    InvalidFactionIndex,
    ZeroAmount,
    PivotLimitExceeded,
    PivotExceedsMaxPercent,
    SameFactionPivot,
    RoundNotEnded,
    AlreadySettled,
    NotSettled,
    AlreadyClaimed,
    ZeroWinningShares,
    UnauthorizedOracle,
    MathOverflow,
    StakingClosed,
    PivotWindowClosed,
    NotRefundable,
    InvalidWinningMask,
    InvalidFeeConfig,
    VaultShortfall,
    Unauthorized,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outcome_rules() {
        let s = [1u128, 1, 1, 1];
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
