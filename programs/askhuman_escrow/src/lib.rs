use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::get_associated_token_address,
    token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked},
};

declare_id!("8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K");

pub const SETTLE_GRACE: i64 = 300;
pub const MAX_DEADLINE_SECONDS: i64 = 86_400;
pub const MAX_EXPERTS: usize = 3;

#[program]
pub mod askhuman_escrow {
    use super::*;

    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        authority: Pubkey,
        fee_recipient: Pubkey,
    ) -> Result<()> {
        require!(
            authority != Pubkey::default() && fee_recipient != Pubkey::default(),
            EscrowError::InvalidWallet
        );
        require!(ctx.accounts.mint.decimals == 6, EscrowError::InvalidMint);
        // A freeze authority could immobilize the vault and defeat independent refunds.
        require!(
            ctx.accounts.mint.freeze_authority.is_none(),
            EscrowError::InvalidMint
        );
        ctx.accounts.config.set_inner(Config {
            authority,
            fee_recipient,
            mint: ctx.accounts.mint.key(),
            bump: ctx.bumps.config,
        });
        emit!(ConfigInitialized {
            authority,
            fee_recipient,
            mint: ctx.accounts.mint.key()
        });
        Ok(())
    }

    pub fn open_call(
        ctx: Context<OpenCall>,
        call_id: [u8; 16],
        round: u32,
        fund: u64,
        fee: u64,
        deadline: i64,
        experts: Vec<Pubkey>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(round > 0, EscrowError::InvalidRound);
        require!(
            deadline > now
                && deadline
                    <= now
                        .checked_add(MAX_DEADLINE_SECONDS)
                        .ok_or(EscrowError::Overflow)?,
            EscrowError::InvalidDeadline
        );
        validate_experts(&experts)?;
        require!(
            fund >= u64::try_from(experts.len()).map_err(|_| EscrowError::Overflow)?,
            EscrowError::InvalidFund
        );
        let total = fund.checked_add(fee).ok_or(EscrowError::Overflow)?;
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.buyer_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.buyer.to_account_info(),
                },
            ),
            total,
            ctx.accounts.mint.decimals,
        )?;
        ctx.accounts.vault.reload()?;
        require!(
            ctx.accounts.vault.amount == total,
            EscrowError::InvalidVault
        );
        ctx.accounts.escrow.set_inner(Escrow {
            buyer: ctx.accounts.buyer.key(),
            mint: ctx.accounts.mint.key(),
            call_id,
            round,
            fund,
            fee,
            deadline,
            experts,
            status: EscrowStatus::Open,
            payouts: [0; MAX_EXPERTS],
            fee_paid: 0,
            refunded_amount: 0,
            closed_at: 0,
            bump: ctx.bumps.escrow,
            vault_bump: ctx.bumps.vault,
        });
        emit!(CallOpened {
            escrow: ctx.accounts.escrow.key(),
            buyer: ctx.accounts.buyer.key(),
            call_id,
            round,
            fund,
            fee,
            deadline
        });
        Ok(())
    }

    // Remaining accounts are exactly the selected experts' canonical ATAs, in registration order.
    // Validate the entire set before the first CPI; the input list order never controls remainder ties.
    pub fn settle<'info>(
        ctx: Context<'info, Settle<'info>>,
        valid_experts: Vec<Pubkey>,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(
            now <= ctx
                .accounts
                .escrow
                .deadline
                .checked_add(SETTLE_GRACE)
                .ok_or(EscrowError::Overflow)?,
            EscrowError::SettlementExpired
        );
        validate_experts(&valid_experts)?;
        let escrow = &ctx.accounts.escrow;
        require!(
            valid_experts
                .iter()
                .all(|wallet| escrow.experts.contains(wallet)),
            EscrowError::UnregisteredExpert
        );
        let selected: Vec<Pubkey> = escrow
            .experts
            .iter()
            .copied()
            .filter(|wallet| valid_experts.contains(wallet))
            .collect();
        require!(
            ctx.remaining_accounts.len() == selected.len(),
            EscrowError::InvalidRecipients
        );
        for (wallet, account) in selected.iter().zip(ctx.remaining_accounts.iter()) {
            require!(account.is_writable, EscrowError::InvalidRecipients);
            require_keys_eq!(
                account.key(),
                get_associated_token_address(wallet, &escrow.mint),
                EscrowError::InvalidRecipients
            );
            let token = Account::<TokenAccount>::try_from(account)?;
            require_keys_eq!(token.owner, *wallet, EscrowError::InvalidRecipients);
            require_keys_eq!(token.mint, escrow.mint, EscrowError::InvalidMint);
            require_keys_neq!(
                account.key(),
                ctx.accounts.vault.key(),
                EscrowError::InvalidRecipients
            );
        }
        let total = escrow
            .fund
            .checked_add(escrow.fee)
            .ok_or(EscrowError::Overflow)?;
        let surplus = ctx
            .accounts
            .vault
            .amount
            .checked_sub(total)
            .ok_or(EscrowError::InvalidVault)?;
        let amounts = split_fund(escrow.fund, selected.len())?;
        let round = escrow.round.to_le_bytes();
        let bump = [escrow.bump];
        let seeds: &[&[u8]] = &[b"escrow", &escrow.call_id, &round, &bump];
        let signers = &[seeds];
        let mut payouts = [0; MAX_EXPERTS];
        for ((wallet, account), amount) in selected
            .iter()
            .zip(ctx.remaining_accounts.iter())
            .zip(amounts)
        {
            transfer_from_vault(
                &ctx.accounts.token_program,
                &ctx.accounts.vault,
                &ctx.accounts.mint,
                &ctx.accounts.escrow,
                account.clone(),
                amount,
                signers,
            )?;
            let index = escrow
                .experts
                .iter()
                .position(|registered| registered == wallet)
                .ok_or(EscrowError::UnregisteredExpert)?;
            payouts[index] = amount;
        }
        transfer_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.escrow,
            ctx.accounts.fee_token.to_account_info(),
            escrow.fee,
            signers,
        )?;
        transfer_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.escrow,
            ctx.accounts.buyer_token.to_account_info(),
            surplus,
            signers,
        )?;
        close_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.escrow,
            ctx.accounts.buyer.to_account_info(),
            signers,
        )?;
        let escrow = &mut ctx.accounts.escrow;
        escrow.status = EscrowStatus::Settled;
        escrow.payouts = payouts;
        escrow.fee_paid = escrow.fee;
        escrow.refunded_amount = surplus;
        escrow.closed_at = now;
        emit!(CallSettled {
            escrow: escrow.key(),
            payouts,
            fee_paid: escrow.fee_paid,
            refunded_amount: surplus,
            closed_at: now
        });
        Ok(())
    }

    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let escrow = &ctx.accounts.escrow;
        let signer = ctx.accounts.signer.key();
        require!(
            signer == ctx.accounts.config.authority
                || (signer == escrow.buyer
                    && now
                        > escrow
                            .deadline
                            .checked_add(SETTLE_GRACE)
                            .ok_or(EscrowError::Overflow)?),
            EscrowError::RefundUnauthorized
        );
        let amount = ctx.accounts.vault.amount;
        let round = escrow.round.to_le_bytes();
        let bump = [escrow.bump];
        let seeds: &[&[u8]] = &[b"escrow", &escrow.call_id, &round, &bump];
        let signers = &[seeds];
        transfer_from_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.mint,
            &ctx.accounts.escrow,
            ctx.accounts.buyer_token.to_account_info(),
            amount,
            signers,
        )?;
        close_vault(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.escrow,
            ctx.accounts.buyer.to_account_info(),
            signers,
        )?;
        let escrow = &mut ctx.accounts.escrow;
        escrow.status = EscrowStatus::Refunded;
        escrow.refunded_amount = amount;
        escrow.closed_at = now;
        emit!(CallRefunded {
            escrow: escrow.key(),
            buyer: escrow.buyer,
            amount,
            closed_at: now
        });
        Ok(())
    }
}

fn validate_experts(experts: &[Pubkey]) -> Result<()> {
    require!(
        !experts.is_empty() && experts.len() <= MAX_EXPERTS,
        EscrowError::InvalidExperts
    );
    for (index, wallet) in experts.iter().enumerate() {
        require!(
            *wallet != Pubkey::default() && !experts[..index].contains(wallet),
            EscrowError::InvalidExperts
        );
    }
    Ok(())
}

pub fn split_fund(fund: u64, count: usize) -> Result<Vec<u64>> {
    require!(
        (1..=MAX_EXPERTS).contains(&count),
        EscrowError::InvalidExperts
    );
    let count = u64::try_from(count).map_err(|_| EscrowError::Overflow)?;
    require!(fund >= count, EscrowError::InvalidFund);
    let base = fund.checked_div(count).ok_or(EscrowError::Overflow)?;
    let remainder = fund.checked_rem(count).ok_or(EscrowError::Overflow)?;
    (0..count)
        .map(|index| {
            base.checked_add(u64::from(index < remainder))
                .ok_or_else(|| error!(EscrowError::Overflow))
        })
        .collect()
}

fn transfer_from_vault<'info>(
    program: &Program<'info, Token>,
    vault: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    escrow: &Account<'info, Escrow>,
    destination: AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    token::transfer_checked(
        CpiContext::new_with_signer(
            program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: mint.to_account_info(),
                to: destination,
                authority: escrow.to_account_info(),
            },
            seeds,
        ),
        amount,
        mint.decimals,
    )
}

fn close_vault<'info>(
    program: &Program<'info, Token>,
    vault: &Account<'info, TokenAccount>,
    escrow: &Account<'info, Escrow>,
    buyer: AccountInfo<'info>,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    token::close_account(CpiContext::new_with_signer(
        program.key(),
        CloseAccount {
            account: vault.to_account_info(),
            destination: buyer,
            authority: escrow.to_account_info(),
        },
        seeds,
    ))
}

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub deployer: Signer<'info>,
    #[account(init, payer = deployer, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Account<'info, Mint>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ EscrowError::InvalidDeployer)]
    pub program: Program<'info, crate::program::AskhumanEscrow>,
    #[account(constraint = program_data.upgrade_authority_address == Some(deployer.key()) @ EscrowError::InvalidDeployer)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(call_id: [u8; 16], round: u32)]
pub struct OpenCall<'info> {
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = mint)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = buyer, space = 8 + Escrow::INIT_SPACE, seeds = [b"escrow", call_id.as_ref(), &round.to_le_bytes()], bump)]
    pub escrow: Box<Account<'info, Escrow>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = buyer)]
    pub buyer_token: Account<'info, TokenAccount>,
    #[account(init, payer = buyer, seeds = [b"vault", escrow.key().as_ref()], bump, token::mint = mint, token::authority = escrow)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority, has_one = mint)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [b"escrow", escrow.call_id.as_ref(), &escrow.round.to_le_bytes()], bump = escrow.bump, has_one = buyer, has_one = mint, constraint = escrow.status == EscrowStatus::Open @ EscrowError::AlreadyClosed)]
    pub escrow: Box<Account<'info, Escrow>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [b"vault", escrow.key().as_ref()], bump = escrow.vault_bump, token::mint = mint, token::authority = escrow)]
    pub vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: Address bound by escrow.has_one; only receives returned vault rent.
    #[account(mut)]
    pub buyer: UncheckedAccount<'info>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = buyer)]
    pub buyer_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, constraint = fee_token.key() == get_associated_token_address(&config.fee_recipient, &mint.key()) @ EscrowError::InvalidRecipients, token::mint = mint, token::authority = config.fee_recipient)]
    pub fee_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Refund<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = mint)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"escrow", escrow.call_id.as_ref(), &escrow.round.to_le_bytes()], bump = escrow.bump, has_one = buyer, has_one = mint, constraint = escrow.status == EscrowStatus::Open @ EscrowError::AlreadyClosed)]
    pub escrow: Account<'info, Escrow>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"vault", escrow.key().as_ref()], bump = escrow.vault_bump, token::mint = mint, token::authority = escrow)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: Bound to escrow.buyer; receives returned vault rent, need not sign authority refunds.
    #[account(mut)]
    pub buyer: UncheckedAccount<'info>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = buyer)]
    pub buyer_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub fee_recipient: Pubkey,
    pub mint: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Escrow {
    pub buyer: Pubkey,
    pub mint: Pubkey,
    pub call_id: [u8; 16],
    pub round: u32,
    pub fund: u64,
    pub fee: u64,
    pub deadline: i64,
    #[max_len(3)]
    pub experts: Vec<Pubkey>,
    pub status: EscrowStatus,
    pub payouts: [u64; MAX_EXPERTS],
    pub fee_paid: u64,
    pub refunded_amount: u64,
    pub closed_at: i64,
    pub bump: u8,
    pub vault_bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum EscrowStatus {
    Open,
    Settled,
    Refunded,
}

#[event]
pub struct ConfigInitialized {
    pub authority: Pubkey,
    pub fee_recipient: Pubkey,
    pub mint: Pubkey,
}
#[event]
pub struct CallOpened {
    pub escrow: Pubkey,
    pub buyer: Pubkey,
    pub call_id: [u8; 16],
    pub round: u32,
    pub fund: u64,
    pub fee: u64,
    pub deadline: i64,
}
#[event]
pub struct CallSettled {
    pub escrow: Pubkey,
    pub payouts: [u64; MAX_EXPERTS],
    pub fee_paid: u64,
    pub refunded_amount: u64,
    pub closed_at: i64,
}
#[event]
pub struct CallRefunded {
    pub escrow: Pubkey,
    pub buyer: Pubkey,
    pub amount: u64,
    pub closed_at: i64,
}

#[error_code]
pub enum EscrowError {
    #[msg("Only the program upgrade authority may initialize configuration")]
    InvalidDeployer,
    #[msg("Wallet must be nonzero")]
    InvalidWallet,
    #[msg("Invalid token mint")]
    InvalidMint,
    #[msg("Round must be positive")]
    InvalidRound,
    #[msg("Deadline must be in the future and within 24 hours")]
    InvalidDeadline,
    #[msg("One to three distinct nonzero experts are required")]
    InvalidExperts,
    #[msg("Fund must cover at least one base unit per expert")]
    InvalidFund,
    #[msg("Integer overflow")]
    Overflow,
    #[msg("Escrow is already closed")]
    AlreadyClosed,
    #[msg("Settlement grace period has expired")]
    SettlementExpired,
    #[msg("Expert was not registered at deposit")]
    UnregisteredExpert,
    #[msg("Invalid recipient token accounts or order")]
    InvalidRecipients,
    #[msg("Invalid vault balance")]
    InvalidVault,
    #[msg("Only authority, or buyer after deadline plus grace, may refund")]
    RefundUnauthorized,
}
