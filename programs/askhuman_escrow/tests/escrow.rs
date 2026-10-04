use anchor_lang::solana_program::program_pack::Pack;
use anchor_lang::{prelude::Pubkey, AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_spl::{
    associated_token::get_associated_token_address,
    token::spl_token::{
        self,
        state::{Account as TokenState, AccountState, Mint},
    },
};
use askhuman_escrow::{accounts, instruction, Escrow, EscrowStatus, SETTLE_GRACE};
use litesvm::{
    types::{FailedTransactionMetadata, TransactionMetadata},
    LiteSVM,
};
use solana_account::Account;
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{account_meta::AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use std::str::FromStr;

fn address(key: Pubkey) -> Address {
    Address::new_from_array(key.to_bytes())
}
fn pubkey(key: Address) -> Pubkey {
    Pubkey::new_from_array(key.to_bytes())
}
fn ix(
    metas: Vec<anchor_lang::solana_program::instruction::AccountMeta>,
    data: Vec<u8>,
) -> Instruction {
    Instruction {
        program_id: address(askhuman_escrow::ID),
        accounts: metas
            .into_iter()
            .map(|m| AccountMeta {
                pubkey: address(m.pubkey),
                is_signer: m.is_signer,
                is_writable: m.is_writable,
            })
            .collect(),
        data,
    }
}

struct Fixture {
    svm: LiteSVM,
    deployer: Keypair,
    authority: Keypair,
    buyer: Keypair,
    mint: Pubkey,
    config: Pubkey,
    program_data: Pubkey,
    fee: Pubkey,
    experts: Vec<Pubkey>,
    nonce: u128,
}

impl Fixture {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        let deployer = Keypair::new();
        let authority = Keypair::new();
        let buyer = Keypair::new();
        for key in [&deployer, &authority, &buyer] {
            svm.airdrop(&key.pubkey(), 10_000_000_000).unwrap();
        }
        let loader = Pubkey::from_str("BPFLoaderUpgradeab1e11111111111111111111111").unwrap();
        let program_data = Pubkey::find_program_address(&[askhuman_escrow::ID.as_ref()], &loader).0;
        let binary = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/deploy/askhuman_escrow.so"
        ))
        .expect("Run anchor build first");
        // Real upgradeable loader layout, so initialize_config's deployer binding is exercised.
        let mut data = 3u32.to_le_bytes().to_vec();
        data.extend_from_slice(&0u64.to_le_bytes());
        data.push(1);
        data.extend_from_slice(&deployer.pubkey().to_bytes());
        data.extend_from_slice(&binary);
        svm.set_account(
            address(program_data),
            Account {
                lamports: svm.minimum_balance_for_rent_exemption(data.len()),
                data,
                owner: address(loader),
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
        let mut data = 2u32.to_le_bytes().to_vec();
        data.extend_from_slice(program_data.as_ref());
        svm.set_account(
            address(askhuman_escrow::ID),
            Account {
                lamports: svm.minimum_balance_for_rent_exemption(data.len()),
                data,
                owner: address(loader),
                executable: true,
                rent_epoch: 0,
            },
        )
        .unwrap();
        let mint = Pubkey::new_unique();
        let fee = Pubkey::new_unique();
        let experts = (0..3).map(|_| Pubkey::new_unique()).collect();
        let config = Pubkey::find_program_address(&[b"config"], &askhuman_escrow::ID).0;
        let mut result = Self {
            svm,
            deployer,
            authority,
            buyer,
            mint,
            config,
            program_data,
            fee,
            experts,
            nonce: 1,
        };
        let mint_state = Mint {
            mint_authority: None.into(),
            supply: u64::MAX,
            decimals: 6,
            is_initialized: true,
            freeze_authority: None.into(),
        };
        let mut data = vec![0; Mint::LEN];
        Mint::pack(mint_state, &mut data).unwrap();
        result.set_token_data(mint, data);
        result.token(pubkey(result.buyer.pubkey()), u64::MAX);
        result.token(fee, 0);
        for wallet in result.experts.clone() {
            result.token(wallet, 0);
        }
        result
    }
    fn set_token_data(&mut self, key: Pubkey, data: Vec<u8>) {
        self.svm
            .set_account(
                address(key),
                Account {
                    lamports: self.svm.minimum_balance_for_rent_exemption(data.len()),
                    data,
                    owner: address(spl_token::ID),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }
    fn token(&mut self, owner: Pubkey, amount: u64) -> Pubkey {
        let key = self.ata(owner);
        let state = TokenState {
            mint: self.mint,
            owner,
            amount,
            delegate: None.into(),
            state: AccountState::Initialized,
            is_native: None.into(),
            delegated_amount: 0,
            close_authority: None.into(),
        };
        let mut data = vec![0; TokenState::LEN];
        TokenState::pack(state, &mut data).unwrap();
        self.set_token_data(key, data);
        key
    }
    fn ata(&self, owner: Pubkey) -> Pubkey {
        get_associated_token_address(&owner, &self.mint)
    }
    fn balance(&self, wallet: Pubkey) -> u64 {
        self.token_balance(self.ata(wallet))
    }
    fn token_balance(&self, key: Pubkey) -> u64 {
        TokenState::unpack(&self.svm.get_account(&address(key)).unwrap().data)
            .unwrap()
            .amount
    }
    fn clock(&mut self, timestamp: i64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = timestamp;
        self.svm.set_sysvar(&clock);
    }
    fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }
    fn send(
        &mut self,
        instruction: Instruction,
        signer: &Keypair,
    ) -> Result<TransactionMetadata, Box<FailedTransactionMetadata>> {
        self.svm.expire_blockhash();
        let blockhash = self.svm.latest_blockhash();
        let message =
            Message::new_with_blockhash(&[instruction], Some(&signer.pubkey()), &blockhash);
        self.svm
            .send_transaction(Transaction::new(&[signer], message, blockhash))
            .map_err(Box::new)
    }
    fn init_ix(&self, deployer: Pubkey) -> Instruction {
        ix(
            accounts::InitializeConfig {
                deployer,
                config: self.config,
                mint: self.mint,
                program: askhuman_escrow::ID,
                program_data: self.program_data,
                system_program: anchor_lang::system_program::ID,
            }
            .to_account_metas(None),
            instruction::InitializeConfig {
                authority: pubkey(self.authority.pubkey()),
                fee_recipient: self.fee,
            }
            .data(),
        )
    }
    fn initialize(&mut self) {
        let key = self.deployer.insecure_clone();
        self.send(self.init_ix(pubkey(key.pubkey())), &key).unwrap();
    }
    fn open_ix(
        &self,
        id: [u8; 16],
        round: u32,
        fund: u64,
        fee: u64,
        deadline: i64,
        experts: Vec<Pubkey>,
    ) -> (Instruction, Pubkey, Pubkey) {
        let escrow = Pubkey::find_program_address(
            &[b"escrow", &id, &round.to_le_bytes()],
            &askhuman_escrow::ID,
        )
        .0;
        let vault =
            Pubkey::find_program_address(&[b"vault", escrow.as_ref()], &askhuman_escrow::ID).0;
        (
            ix(
                accounts::OpenCall {
                    buyer: pubkey(self.buyer.pubkey()),
                    config: self.config,
                    escrow,
                    mint: self.mint,
                    buyer_token: self.ata(pubkey(self.buyer.pubkey())),
                    vault,
                    token_program: spl_token::ID,
                    system_program: anchor_lang::system_program::ID,
                }
                .to_account_metas(None),
                instruction::OpenCall {
                    call_id: id,
                    round,
                    fund,
                    fee,
                    deadline,
                    experts,
                }
                .data(),
            ),
            escrow,
            vault,
        )
    }
    fn open(&mut self, fund: u64, fee: u64, experts: Vec<Pubkey>) -> (Pubkey, Pubkey, i64) {
        let deadline = self.now() + 60;
        let (ix, escrow, vault) =
            self.open_ix(self.nonce.to_le_bytes(), 1, fund, fee, deadline, experts);
        self.nonce += 1;
        let key = self.buyer.insecure_clone();
        self.send(ix, &key).unwrap();
        (escrow, vault, deadline)
    }
    fn settle_ix(&self, escrow: Pubkey, vault: Pubkey, selected: Vec<Pubkey>) -> Instruction {
        let mut metas = accounts::Settle {
            authority: pubkey(self.authority.pubkey()),
            config: self.config,
            escrow,
            mint: self.mint,
            vault,
            buyer: pubkey(self.buyer.pubkey()),
            buyer_token: self.ata(pubkey(self.buyer.pubkey())),
            fee_token: self.ata(self.fee),
            token_program: spl_token::ID,
        }
        .to_account_metas(None);
        for wallet in self.read(escrow).experts {
            if selected.contains(&wallet) {
                metas.push(anchor_lang::solana_program::instruction::AccountMeta::new(
                    self.ata(wallet),
                    false,
                ));
            }
        }
        ix(
            metas,
            instruction::Settle {
                valid_experts: selected,
            }
            .data(),
        )
    }
    fn refund_ix(&self, escrow: Pubkey, vault: Pubkey, signer: Pubkey) -> Instruction {
        ix(
            accounts::Refund {
                signer,
                config: self.config,
                escrow,
                mint: self.mint,
                vault,
                buyer: pubkey(self.buyer.pubkey()),
                buyer_token: self.ata(pubkey(self.buyer.pubkey())),
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
            instruction::Refund {}.data(),
        )
    }
    fn read(&self, escrow: Pubkey) -> Escrow {
        Escrow::try_deserialize(
            &mut self
                .svm
                .get_account(&address(escrow))
                .unwrap()
                .data
                .as_slice(),
        )
        .unwrap()
    }
    fn assert_rejected(
        &mut self,
        ix: Instruction,
        signer: &Keypair,
        escrow: Pubkey,
        vault: Pubkey,
    ) {
        let before = self.svm.get_account(&address(escrow));
        let vault_before = self.svm.get_account(&address(vault));
        let result = self.send(ix, signer);
        assert!(result.is_err(), "unexpected success: {result:?}");
        assert_eq!(before, self.svm.get_account(&address(escrow)));
        assert_eq!(vault_before, self.svm.get_account(&address(vault)));
    }
}

#[test]
fn initialize_only_upgrade_authority_once() {
    let mut f = Fixture::new();
    let impostor = f.buyer.insecure_clone();
    assert!(f
        .send(f.init_ix(pubkey(impostor.pubkey())), &impostor)
        .is_err());
    f.initialize();
    let key = f.deployer.insecure_clone();
    assert!(f.send(f.init_ix(pubkey(key.pubkey())), &key).is_err());
}

#[test]
fn configuration_rejects_freeze_authority_wrong_decimals_and_zero_wallets() {
    for freeze in [true, false] {
        let mut f = Fixture::new();
        let mut account = f.svm.get_account(&address(f.mint)).unwrap();
        let mut mint = Mint::unpack(&account.data).unwrap();
        if freeze {
            mint.freeze_authority = Some(pubkey(f.deployer.pubkey())).into();
        } else {
            mint.decimals = 9;
        }
        Mint::pack(mint, &mut account.data).unwrap();
        f.svm.set_account(address(f.mint), account).unwrap();
        let key = f.deployer.insecure_clone();
        assert!(f.send(f.init_ix(pubkey(key.pubkey())), &key).is_err());
        assert!(f.svm.get_account(&address(f.config)).is_none());
    }
    let mut f = Fixture::new();
    let key = f.deployer.insecure_clone();
    let mut instruction = f.init_ix(pubkey(key.pubkey()));
    instruction.data = instruction::InitializeConfig {
        authority: Pubkey::default(),
        fee_recipient: f.fee,
    }
    .data();
    assert!(f.send(instruction, &key).is_err());
}

#[test]
fn open_rejects_fake_accounts_and_insufficient_tokens() {
    let mut f = Fixture::new();
    f.initialize();
    let key = f.buyer.insecure_clone();
    let (good, escrow, vault) = f.open_ix([55; 16], 1, 8, 2, f.now() + 60, f.experts.clone());
    for slot in [1, 2, 3, 4, 5, 6, 7] {
        let mut fake = good.clone();
        fake.accounts[slot].pubkey = Address::new_unique();
        f.assert_rejected(fake, &key, escrow, vault);
    }
    f.token(pubkey(key.pubkey()), 9);
    f.assert_rejected(good, &key, escrow, vault);
    assert_eq!(f.balance(pubkey(key.pubkey())), 9);
}

#[test]
fn refund_rejects_outsiders_and_recipient_substitution_even_after_grace() {
    let mut f = Fixture::new();
    f.initialize();
    let (escrow, vault, deadline) = f.open(8, 2, f.experts.clone());
    f.clock(deadline + SETTLE_GRACE + 1);
    let outsider = f.deployer.insecure_clone();
    f.assert_rejected(
        f.refund_ix(escrow, vault, pubkey(outsider.pubkey())),
        &outsider,
        escrow,
        vault,
    );
    let buyer = f.buyer.insecure_clone();
    let good = f.refund_ix(escrow, vault, pubkey(buyer.pubkey()));
    for slot in [1, 2, 3, 4, 5, 6, 7] {
        let mut fake = good.clone();
        fake.accounts[slot].pubkey = Address::new_unique();
        f.assert_rejected(fake, &buyer, escrow, vault);
    }
}

#[test]
fn shared_vectors_execute_real_sbf_and_close_only_vault() {
    let vectors: serde_json::Value =
        serde_json::from_str(include_str!("vectors/payment-splits.json")).unwrap();
    let mut receipts = vec![];
    for vector in vectors.as_array().unwrap() {
        let mut f = Fixture::new();
        f.initialize();
        let fund = vector["fund"].as_str().unwrap().parse::<u64>().unwrap();
        let wallets: Vec<Pubkey> = vector["wallets"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| Pubkey::from_str(s.as_str().unwrap()).unwrap())
            .collect();
        for wallet in &wallets {
            f.token(*wallet, 0);
        }
        let buyer_before = f.balance(pubkey(f.buyer.pubkey()));
        let (escrow, vault, _) = f.open(fund, 500_000, wallets.clone());
        assert_eq!(f.token_balance(vault), fund + 500_000);
        let rent = f.svm.get_balance(&address(vault)).unwrap();
        let buyer_sol = f.svm.get_balance(&f.buyer.pubkey()).unwrap();
        let key = f.authority.insecure_clone();
        let mut reversed = wallets.clone();
        reversed.reverse();
        let settle = f.settle_ix(escrow, vault, reversed);
        f.send(settle.clone(), &key).unwrap();
        let receipt = f.read(escrow);
        receipts.push(serde_json::json!({"address": escrow.to_string(), "data": f.svm.get_account(&address(escrow)).unwrap().data, "fund": fund.to_string(), "fee": "500000", "wallets": wallets.iter().map(ToString::to_string).collect::<Vec<_>>(), "amounts": vector["amounts"]}));
        assert_eq!(receipt.status, EscrowStatus::Settled);
        assert_eq!(receipt.fee_paid, 500_000);
        let mut total = 0;
        for (i, wallet) in wallets.iter().enumerate() {
            let expected = vector["amounts"][i]
                .as_str()
                .unwrap()
                .parse::<u64>()
                .unwrap();
            assert_eq!(f.balance(*wallet), expected);
            assert_eq!(receipt.payouts[i], expected);
            total += expected;
        }
        assert_eq!(total, fund);
        assert_eq!(f.balance(f.fee), 500_000);
        assert_eq!(
            f.balance(pubkey(f.buyer.pubkey())),
            buyer_before - fund - 500_000
        );
        assert_eq!(
            f.svm.get_balance(&f.buyer.pubkey()).unwrap(),
            buyer_sol + rent
        );
        assert!(f
            .svm
            .get_account(&address(vault))
            .is_none_or(|a| a.lamports == 0));
        f.assert_rejected(settle, &key, escrow, vault);
        f.assert_rejected(
            f.refund_ix(escrow, vault, pubkey(key.pubkey())),
            &key,
            escrow,
            vault,
        );
    }
    std::fs::write(
        concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/escrow-test-receipts.json"
        ),
        serde_json::to_vec_pretty(&receipts).unwrap(),
    )
    .unwrap();
}

#[test]
fn refund_permissions_and_exact_grace_boundary() {
    let mut f = Fixture::new();
    f.initialize();
    let (escrow, vault, deadline) = f.open(8, 2, f.experts.clone());
    let buyer = f.buyer.insecure_clone();
    f.assert_rejected(
        f.refund_ix(escrow, vault, pubkey(buyer.pubkey())),
        &buyer,
        escrow,
        vault,
    );
    f.clock(deadline + SETTLE_GRACE);
    f.assert_rejected(
        f.refund_ix(escrow, vault, pubkey(buyer.pubkey())),
        &buyer,
        escrow,
        vault,
    );
    f.clock(deadline + SETTLE_GRACE + 1);
    let authority = f.authority.insecure_clone();
    f.assert_rejected(
        f.settle_ix(escrow, vault, f.experts.clone()),
        &authority,
        escrow,
        vault,
    );
    let refund = f.refund_ix(escrow, vault, pubkey(buyer.pubkey()));
    f.send(refund.clone(), &buyer).unwrap();
    assert_eq!(f.read(escrow).status, EscrowStatus::Refunded);
    assert_eq!(f.read(escrow).refunded_amount, 10);
    assert_eq!(f.balance(pubkey(buyer.pubkey())), u64::MAX);
    assert_eq!(f.balance(f.fee), 0);
    f.assert_rejected(refund, &buyer, escrow, vault);
    f.assert_rejected(
        f.settle_ix(escrow, vault, f.experts.clone()),
        &authority,
        escrow,
        vault,
    );
}

#[test]
fn settle_within_grace_and_selected_subset_registration_order() {
    let mut f = Fixture::new();
    f.initialize();
    let (escrow, vault, deadline) = f.open(5, 2, f.experts.clone());
    f.clock(deadline + SETTLE_GRACE);
    let authority = f.authority.insecure_clone();
    f.send(
        f.settle_ix(escrow, vault, vec![f.experts[2], f.experts[0]]),
        &authority,
    )
    .unwrap();
    assert_eq!(f.read(escrow).payouts, [3, 0, 2]);
}

#[test]
fn authority_refunds_early_and_surplus_is_returned_without_fee() {
    let mut f = Fixture::new();
    f.initialize();
    f.token(pubkey(f.buyer.pubkey()), 100);
    let (escrow, vault, _) = f.open(8, 2, f.experts.clone());
    let mut data = f.svm.get_account(&address(vault)).unwrap().data;
    let mut token = TokenState::unpack(&data).unwrap();
    token.amount += 3;
    TokenState::pack(token, &mut data).unwrap();
    f.set_token_data(vault, data);
    let key = f.authority.insecure_clone();
    f.send(f.refund_ix(escrow, vault, pubkey(key.pubkey())), &key)
        .unwrap();
    assert_eq!(f.read(escrow).refunded_amount, 13);
    assert_eq!(f.balance(pubkey(f.buyer.pubkey())), 103);
    assert_eq!(f.balance(f.fee), 0);
}

#[test]
fn settle_returns_surplus_to_buyer() {
    let mut f = Fixture::new();
    f.initialize();
    // Leave headroom for the unsolicited deposit.
    f.token(pubkey(f.buyer.pubkey()), 100);
    let (escrow, vault, _) = f.open(8, 2, f.experts.clone());
    let mut data = f.svm.get_account(&address(vault)).unwrap().data;
    let mut token = TokenState::unpack(&data).unwrap();
    token.amount += 3;
    TokenState::pack(token, &mut data).unwrap();
    f.set_token_data(vault, data);
    let key = f.authority.insecure_clone();
    f.send(f.settle_ix(escrow, vault, f.experts.clone()), &key)
        .unwrap();
    assert_eq!(f.balance(pubkey(f.buyer.pubkey())), 93);
    assert_eq!(f.read(escrow).refunded_amount, 3);
}

#[test]
fn invalid_open_arguments_fail_atomically() {
    let mut f = Fixture::new();
    f.initialize();
    let key = f.buyer.insecure_clone();
    let now = f.now();
    let cases = vec![
        (0, 8, 2, now + 60, f.experts.clone()),
        (1, 8, 2, now, f.experts.clone()),
        (1, 8, 2, now + 86401, f.experts.clone()),
        (1, 8, 2, now + 60, vec![]),
        (1, 8, 2, now + 60, vec![f.experts[0]; 2]),
        (1, 2, 2, now + 60, f.experts.clone()),
        (1, u64::MAX, 1, now + 60, f.experts.clone()),
        (1, 8, 2, now + 60, vec![Pubkey::default()]),
        (1, 8, 2, now + 60, vec![Pubkey::new_unique(); 4]),
    ];
    for (round, fund, fee, deadline, experts) in cases {
        let (ix, escrow, vault) =
            f.open_ix(f.nonce.to_le_bytes(), round, fund, fee, deadline, experts);
        f.nonce += 1;
        f.assert_rejected(ix, &key, escrow, vault);
        assert_eq!(f.balance(pubkey(key.pubkey())), u64::MAX);
    }
}

#[test]
fn malicious_settlement_accounts_signers_and_selection_fail_without_moving_tokens() {
    let mut f = Fixture::new();
    f.initialize();
    let (escrow, vault, _) = f.open(8, 2, f.experts.clone());
    let key = f.authority.insecure_clone();
    let good = f.settle_ix(escrow, vault, f.experts.clone());
    for selected in [vec![], vec![f.experts[0]; 2], vec![Pubkey::new_unique()]] {
        f.assert_rejected(f.settle_ix(escrow, vault, selected), &key, escrow, vault);
    }
    let buyer = f.buyer.insecure_clone();
    let mut wrong_signer = good.clone();
    wrong_signer.accounts[0].pubkey = buyer.pubkey();
    f.assert_rejected(wrong_signer, &buyer, escrow, vault);
    let mut unsigned = good.clone();
    unsigned.accounts[0].is_signer = false;
    f.assert_rejected(unsigned, &buyer, escrow, vault);
    // All explicit account slots plus the dynamic recipient slots are adversarial inputs.
    for slot in [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] {
        let mut bad = good.clone();
        bad.accounts[slot].pubkey = Address::new_unique();
        f.assert_rejected(bad, &key, escrow, vault);
    }
    let mut duplicate = good.clone();
    duplicate.accounts[10] = duplicate.accounts[9].clone();
    f.assert_rejected(duplicate, &key, escrow, vault);
    let mut reordered = good.clone();
    reordered.accounts.swap(9, 11);
    f.assert_rejected(reordered, &key, escrow, vault);
    let mut readonly = good.clone();
    readonly.accounts[9].is_writable = false;
    f.assert_rejected(readonly, &key, escrow, vault);
    let mut extra = good;
    extra
        .accounts
        .push(AccountMeta::new(Address::new_unique(), false));
    f.assert_rejected(extra, &key, escrow, vault);
}

#[test]
fn counterfeit_owner_mint_and_discriminator_are_rejected() {
    let mut f = Fixture::new();
    f.initialize();
    let (escrow, vault, _) = f.open(8, 2, f.experts.clone());
    let key = f.authority.insecure_clone();
    for target in [f.config, escrow, vault, f.ata(f.experts[0]), f.ata(f.fee)] {
        let original = f.svm.get_account(&address(target)).unwrap();
        let mut fake = original.clone();
        fake.owner = Address::new_unique();
        f.svm.set_account(address(target), fake).unwrap();
        f.assert_rejected(
            f.settle_ix(escrow, vault, f.experts.clone()),
            &key,
            escrow,
            vault,
        );
        f.svm.set_account(address(target), original).unwrap();
    }
    let original = f.svm.get_account(&address(escrow)).unwrap();
    let settle = f.settle_ix(escrow, vault, f.experts.clone());
    let mut fake = original.clone();
    fake.data[0] ^= 255;
    f.svm.set_account(address(escrow), fake).unwrap();
    f.assert_rejected(settle, &key, escrow, vault);
    f.svm.set_account(address(escrow), original).unwrap();
    for target in [vault, f.ata(f.experts[0]), f.ata(f.fee)] {
        let original = f.svm.get_account(&address(target)).unwrap();
        let mut fake = original.clone();
        fake.data[..32].copy_from_slice(Pubkey::new_unique().as_ref());
        f.svm.set_account(address(target), fake).unwrap();
        f.assert_rejected(
            f.settle_ix(escrow, vault, f.experts.clone()),
            &key,
            escrow,
            vault,
        );
        f.svm.set_account(address(target), original).unwrap();
    }
}

#[test]
fn same_call_new_round_has_independent_vault_and_receipt() {
    let mut f = Fixture::new();
    f.initialize();
    let id = [42; 16];
    let key = f.buyer.insecure_clone();
    let (one, e1, v1) = f.open_ix(id, 1, 8, 2, f.now() + 60, f.experts.clone());
    let (two, e2, v2) = f.open_ix(id, 2, 8, 2, f.now() + 60, f.experts.clone());
    f.send(one.clone(), &key).unwrap();
    f.send(two, &key).unwrap();
    f.assert_rejected(one, &key, e1, v1);
    assert_ne!(e1, e2);
    assert_ne!(v1, v2);
    let authority = f.authority.insecure_clone();
    f.send(f.settle_ix(e1, v1, f.experts.clone()), &authority)
        .unwrap();
    f.send(f.refund_ix(e2, v2, pubkey(authority.pubkey())), &authority)
        .unwrap();
    assert_eq!(f.read(e1).status, EscrowStatus::Settled);
    assert_eq!(f.read(e2).status, EscrowStatus::Refunded);
}
