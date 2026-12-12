use aztec::oracle::random::random;
use aztec::protocol::{address::AztecAddress, traits::ToField};
use aztec::test::helpers::{
    authwit::add_private_authwit_from_call,
    test_environment::{CallPrivateOptions, ExecuteUtilityOptions, TestEnvironment},
    txe_oracles as cheatcodes,
    utils::ContractDeployment,
};
use private_token::PrivateToken;
use sealed_auction::SealedAuction;

global TOKEN_AUTHWIT_NONCE: Field = 1;
global ESCROW_SECRET: Field = 424242;

// Deploys a throwaway escrow to read the escrow contract class id.
unconstrained fn get_escrow_class_id() -> Field {
    let escrow_instance = cheatcodes::deploy(
        "@escrow_contract/Escrow",
        "",
        [],
        random(),
        random(),
        AztecAddress::zero(),
        0,
    );
    escrow_instance.original_contract_class_id.to_field()
}

// The escrow salt is the auction address, so only the auction can withdraw.
unconstrained fn deploy_escrow_for_auction(
    env: &mut TestEnvironment,
    escrow_secret: Field,
    auction: AztecAddress,
) -> AztecAddress {
    let _escrow_account = cheatcodes::add_account(escrow_secret);
    let escrow_deployment = ContractDeployment {
        env: *env,
        path: "@escrow_contract/Escrow",
        secret: escrow_secret,
        salt: auction.to_field(),
        immutables_hash: 0,
    };
    escrow_deployment.without_initializer()
}

#[test]
unconstrained fn v9_late_claim_from_bidder_escrow_refunds_minus_penalty() {
    let mut env = TestEnvironment::new();
    let seller = env.create_light_account();
    let treasury = env.create_light_account();
    let guardian_one = env.create_light_account();
    let guardian_two = env.create_light_account();
    let guardian_three = env.create_light_account();
    let bidder = env.create_contract_account();
    let token = env.deploy("@private_token/PrivateToken").without_initializer();
    let escrow_class_id = get_escrow_class_id();
    let auction = env.deploy("@sealed_auction/SealedAuction").with_public_initializer(
        seller,
        SealedAuction::interface().constructor(treasury, seller, [guardian_one, guardian_two, guardian_three], 2, 300, 2000, 10000, escrow_class_id),
    );
    let escrow = deploy_escrow_for_auction(&mut env, ESCROW_SECRET, auction);
    env.call_private(bidder, PrivateToken::at(token).faucet(700));
    let close_timestamp = env.last_block_timestamp() + 1000;
    let reveal_deadline = close_timestamp + 1000;
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        7006, token, 100, close_timestamp, reveal_deadline, seller, 0, 0, 0,
    ));
    add_private_authwit_from_call(
        env, bidder, auction,
        PrivateToken::at(token).transfer_in_private(bidder, escrow, 110, TOKEN_AUTHWIT_NONCE),
    );
    env.call_private_opts(
        bidder, CallPrivateOptions::new().with_additional_scopes([auction, token, escrow]),
        SealedAuction::at(auction).commit_bid(7006, 110, 0x7006, TOKEN_AUTHWIT_NONCE, ESCROW_SECRET),
    );
    env.mine_block_at(close_timestamp + 1);
    env.call_public(seller, SealedAuction::at(auction).close_auction(7006));
    env.mine_block_at(reveal_deadline + 1);
    env.call_private_opts(
        bidder, CallPrivateOptions::new().with_additional_scopes([auction, token, escrow]),
        SealedAuction::at(auction).claim_late_reveal(7006),
    );
    let bidder_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(bidder), PrivateToken::at(token).balance_of_private(bidder),
    );
    let treasury_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(treasury), PrivateToken::at(token).balance_of_private(treasury),
    );
    assert_eq(bidder_balance, 678);
    assert_eq(treasury_balance, 22);
}

global LOSER_ESCROW_SECRET: Field = 535353;

#[test]
unconstrained fn v9_winner_and_loser_claim_from_own_escrows() {
    let mut env = TestEnvironment::new();
    let seller = env.create_light_account();
    let treasury = env.create_light_account();
    let guardian_one = env.create_light_account();
    let guardian_two = env.create_light_account();
    let guardian_three = env.create_light_account();
    let winner = env.create_contract_account();
    let loser = env.create_contract_account();
    let token = env.deploy("@private_token/PrivateToken").without_initializer();
    let escrow_class_id = get_escrow_class_id();
    let auction = env.deploy("@sealed_auction/SealedAuction").with_public_initializer(
        seller,
        SealedAuction::interface().constructor(treasury, seller, [guardian_one, guardian_two, guardian_three], 2, 300, 2000, 10000, escrow_class_id),
    );
    let winner_escrow = deploy_escrow_for_auction(&mut env, ESCROW_SECRET, auction);
    let loser_escrow = deploy_escrow_for_auction(&mut env, LOSER_ESCROW_SECRET, auction);
    env.call_private(winner, PrivateToken::at(token).faucet(700));
    env.call_private(loser, PrivateToken::at(token).faucet(700));
    let close_timestamp = env.last_block_timestamp() + 1000;
    let reveal_deadline = close_timestamp + 1000;
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        7006, token, 100, close_timestamp, reveal_deadline, seller, 0, 0, 0,
    ));
    add_private_authwit_from_call(
        env, winner, auction,
        PrivateToken::at(token).transfer_in_private(winner, winner_escrow, 150, TOKEN_AUTHWIT_NONCE),
    );
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).commit_bid(7006, 150, 0x7006, TOKEN_AUTHWIT_NONCE, ESCROW_SECRET),
    );
    add_private_authwit_from_call(
        env, loser, auction,
        PrivateToken::at(token).transfer_in_private(loser, loser_escrow, 120, TOKEN_AUTHWIT_NONCE),
    );
    env.call_private_opts(
        loser, CallPrivateOptions::new().with_additional_scopes([auction, token, loser_escrow]),
        SealedAuction::at(auction).commit_bid(7006, 120, 0x7007, TOKEN_AUTHWIT_NONCE, LOSER_ESCROW_SECRET),
    );
    env.mine_block_at(close_timestamp + 1);
    env.call_public(seller, SealedAuction::at(auction).close_auction(7006));
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).reveal_bid(7006),
    );
    env.call_private_opts(
        loser, CallPrivateOptions::new().with_additional_scopes([auction, token, loser_escrow]),
        SealedAuction::at(auction).reveal_bid(7006),
    );
    env.call_public(seller, SealedAuction::at(auction).finalize_settlement(7006));
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).claim_winning_bid(7006),
    );
    env.call_private_opts(
        loser, CallPrivateOptions::new().with_additional_scopes([auction, token, loser_escrow]),
        SealedAuction::at(auction).claim_losing_bid(7006),
    );
    let winner_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(winner), PrivateToken::at(token).balance_of_private(winner),
    );
    let loser_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(loser), PrivateToken::at(token).balance_of_private(loser),
    );
    let seller_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(seller), PrivateToken::at(token).balance_of_private(seller),
    );
    let treasury_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(treasury), PrivateToken::at(token).balance_of_private(treasury),
    );
    assert_eq(winner_balance, 550);
    assert_eq(loser_balance, 700);
    assert_eq(seller_balance, 146);
    assert_eq(treasury_balance, 4);
}

#[test]
unconstrained fn v9_real_estate_winner_gets_stake_back_after_closing() {
    let mut env = TestEnvironment::new();
    let seller = env.create_light_account();
    let treasury = env.create_light_account();
    let guardian_one = env.create_light_account();
    let guardian_two = env.create_light_account();
    let guardian_three = env.create_light_account();
    let winner = env.create_contract_account();
    let token = env.deploy("@private_token/PrivateToken").without_initializer();
    let escrow_class_id = get_escrow_class_id();
    let auction = env.deploy("@sealed_auction/SealedAuction").with_public_initializer(
        seller,
        SealedAuction::interface().constructor(treasury, seller, [guardian_one, guardian_two, guardian_three], 2, 300, 2000, 10000, escrow_class_id),
    );
    let winner_escrow = deploy_escrow_for_auction(&mut env, ESCROW_SECRET, auction);
    env.call_private(winner, PrivateToken::at(token).faucet(700));
    let close_timestamp = env.last_block_timestamp() + 1000;
    let reveal_deadline = close_timestamp + 1000;
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        7008, token, 100, close_timestamp, reveal_deadline, seller, 1, 1000, 1000,
    ));
    add_private_authwit_from_call(
        env, winner, auction,
        PrivateToken::at(token).transfer_in_private(winner, winner_escrow, 165, TOKEN_AUTHWIT_NONCE),
    );
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).commit_bid(7008, 150, 0x7008, TOKEN_AUTHWIT_NONCE, ESCROW_SECRET),
    );
    env.mine_block_at(close_timestamp + 1);
    env.call_public(seller, SealedAuction::at(auction).close_auction(7008));
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).reveal_bid(7008),
    );
    env.call_public(seller, SealedAuction::at(auction).finalize_settlement(7008));
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).claim_winning_bid(7008),
    );
    env.call_public(seller, SealedAuction::at(auction).confirm_closing(7008));
    env.call_private_opts(
        winner, CallPrivateOptions::new().with_additional_scopes([auction, token, winner_escrow]),
        SealedAuction::at(auction).claim_stake_after_closing(7008),
    );
    let winner_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(winner), PrivateToken::at(token).balance_of_private(winner),
    );
    let seller_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(seller), PrivateToken::at(token).balance_of_private(seller),
    );
    let treasury_balance = env.execute_utility_opts(
        ExecuteUtilityOptions::new().with_from(treasury), PrivateToken::at(token).balance_of_private(treasury),
    );
    assert_eq(winner_balance, 550);
    assert_eq(seller_balance, 146);
    assert_eq(treasury_balance, 4);
}

unconstrained fn deploy_with_params(
    env: &mut TestEnvironment,
    guardians: [AztecAddress; 3],
    threshold: u8,
    fee: u128,
    penalty: u128,
    slash: u128,
    escrow_class_id: Field,
) -> AztecAddress {
    let seller = env.create_light_account();
    let treasury = env.create_light_account();
    env.deploy("@sealed_auction/SealedAuction").with_public_initializer(
        seller,
        SealedAuction::interface().constructor(treasury, seller, guardians, threshold, fee, penalty, slash, escrow_class_id),
    )
}

unconstrained fn setup_default_auction(env: &mut TestEnvironment) -> (AztecAddress, AztecAddress, AztecAddress) {
    let seller = env.create_light_account();
    let guardian_one = env.create_light_account();
    let guardian_two = env.create_light_account();
    let guardian_three = env.create_light_account();
    let token = env.deploy("@private_token/PrivateToken").without_initializer();
    let auction = deploy_with_params(
        env, [guardian_one, guardian_two, guardian_three], 2, 300, 2000, 10000, get_escrow_class_id(),
    );
    (seller, token, auction)
}

#[test(should_fail_with = "settlement fee exceeds 1000 basis points")]
unconstrained fn v9_constructor_rejects_fee_above_cap() {
    let mut env = TestEnvironment::new();
    let g1 = env.create_light_account();
    let g2 = env.create_light_account();
    let g3 = env.create_light_account();
    let _auction = deploy_with_params(&mut env, [g1, g2, g3], 2, 1001, 2000, 10000, get_escrow_class_id());
}

#[test(should_fail_with = "late reveal penalty exceeds 5000 basis points")]
unconstrained fn v9_constructor_rejects_penalty_above_cap() {
    let mut env = TestEnvironment::new();
    let g1 = env.create_light_account();
    let g2 = env.create_light_account();
    let g3 = env.create_light_account();
    let _auction = deploy_with_params(&mut env, [g1, g2, g3], 2, 300, 5001, 10000, get_escrow_class_id());
}

#[test(should_fail_with = "slash seller share exceeds 10000 basis points")]
unconstrained fn v9_constructor_rejects_slash_share_above_cap() {
    let mut env = TestEnvironment::new();
    let g1 = env.create_light_account();
    let g2 = env.create_light_account();
    let g3 = env.create_light_account();
    let _auction = deploy_with_params(&mut env, [g1, g2, g3], 2, 300, 2000, 10001, get_escrow_class_id());
}

#[test(should_fail_with = "pause threshold exceeds guardian count")]
unconstrained fn v9_constructor_rejects_threshold_above_guardian_count() {
    let mut env = TestEnvironment::new();
    let g1 = env.create_light_account();
    let g2 = env.create_light_account();
    let g3 = env.create_light_account();
    let _auction = deploy_with_params(&mut env, [g1, g2, g3], 4, 300, 2000, 10000, get_escrow_class_id());
}

#[test(should_fail_with = "pause guardians must be distinct")]
unconstrained fn v9_constructor_rejects_duplicate_guardians() {
    let mut env = TestEnvironment::new();
    let g1 = env.create_light_account();
    let g3 = env.create_light_account();
    let _auction = deploy_with_params(&mut env, [g1, g1, g3], 2, 300, 2000, 10000, get_escrow_class_id());
}

#[test(should_fail_with = "escrow class id cannot be zero")]
unconstrained fn v9_constructor_rejects_zero_escrow_class_id() {
    let mut env = TestEnvironment::new();
    let g1 = env.create_light_account();
    let g2 = env.create_light_account();
    let g3 = env.create_light_account();
    let _auction = deploy_with_params(&mut env, [g1, g2, g3], 2, 300, 2000, 10000, 0);
}

#[test(should_fail_with = "reserve price must be positive")]
unconstrained fn v9_create_listing_rejects_zero_reserve() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8001, token, 0, now + 1000, now + 2000, seller, 0, 0, 0,
    ));
}

#[test(should_fail_with = "close time must be in the future")]
unconstrained fn v9_create_listing_rejects_close_in_past() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8002, token, 100, 1, now + 2000, seller, 0, 0, 0,
    ));
}

#[test(should_fail_with = "reveal deadline must follow close time")]
unconstrained fn v9_create_listing_rejects_reveal_not_after_close() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8003, token, 100, now + 1000, now + 1000, seller, 0, 0, 0,
    ));
}

#[test(should_fail_with = "listing id already used")]
unconstrained fn v9_create_listing_rejects_reused_id() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8004, token, 100, now + 1000, now + 2000, seller, 0, 0, 0,
    ));
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8004, token, 100, now + 1000, now + 2000, seller, 0, 0, 0,
    ));
}

#[test(should_fail_with = "only the current asset verifier can rotate the role")]
unconstrained fn v9_update_asset_verifier_rejects_non_verifier() {
    let mut env = TestEnvironment::new();
    let (_seller, _token, auction) = setup_default_auction(&mut env);
    let outsider = env.create_light_account();
    env.call_public(outsider, SealedAuction::at(auction).update_asset_verifier(outsider));
}

#[test(should_fail_with = "real-estate listings require a nonzero stake")]
unconstrained fn v9_create_listing_rejects_real_estate_without_stake() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8005, token, 100, now + 1000, now + 2000, seller, 1, 0, 100,
    ));
}

#[test(should_fail_with = "mobile-goods listings cannot require a stake")]
unconstrained fn v9_create_listing_rejects_mobile_goods_with_stake() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8006, token, 100, now + 1000, now + 2000, seller, 0, 500, 0,
    ));
}

#[test(should_fail_with = "unknown listing category")]
unconstrained fn v9_create_listing_rejects_unknown_category() {
    let mut env = TestEnvironment::new();
    let (seller, token, auction) = setup_default_auction(&mut env);
    let now = env.last_block_timestamp();
    env.call_public(seller, SealedAuction::at(auction).create_listing(
        8007, token, 100, now + 1000, now + 2000, seller, 2, 0, 0,
    ));
}
