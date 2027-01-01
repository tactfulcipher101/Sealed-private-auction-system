import { Contract, getContractInstanceFromInstantiationParams } from "@aztec-labs/aztec.js/contracts";
import type { AppCapabilities } from "@aztec-labs/aztec.js/wallet";
import { AztecAddress } from "@aztec-labs/aztec.js/addresses";
import { createAztecNodeClient, waitForTx } from "@aztec-labs/aztec.js/node";
import { TxStatus } from "@aztec-labs/stdlib/tx";
import { getStandardHandshakeRegistry } from "@aztec-labs/standard-contracts/handshake-registry/lazy";
import { STANDARD_HANDSHAKE_REGISTRY_ADDRESS } from "@aztec-labs/standard-contracts/handshake-registry/constants";
import { Fr } from "@aztec-labs/foundation/curves/bn254";
import { deriveKeys } from "@aztec-labs/aztec.js/keys";
import { EventSelector, getAllFunctionAbis, loadContractArtifact, type ContractArtifact, type EventMetadataDefinition, type FunctionCall } from "@aztec-labs/stdlib/abi";
import type { AuthWitness } from "@aztec-labs/stdlib/auth-witness";
import { getConfiguredChainInfo, type ConnectedAztecWallet } from "@/lib/aztecWallet";
import type { Listing } from "@/lib/demoData";
import { getNetworkConfig, type SupportedCurrency } from "@/lib/network";
import { ON_CHAIN_LISTING_METADATA } from "@/lib/onChainListings";
import { passkeyEscrowSecret } from "@/lib/embeddedWallet";
import { saveCommitmentHash } from "@/lib/bidRecord";
import { SponsoredFeePaymentMethod } from "@aztec-labs/aztec.js/fee";

export type AuctionArtifact = ContractArtifact & {
  aztec_version?: string;
  functions?: Array<{ name: string }>;
};

let artifactPromise: Promise<AuctionArtifact> | null = null;

export function getSealedAuctionFunctionNames(artifact: AuctionArtifact): Set<string> {
  return new Set(getAllFunctionAbis(artifact).map((entry) => entry.name));
}

export async function getSealedAuctionArtifact(): Promise<AuctionArtifact> {
  if (!artifactPromise) {
    artifactPromise = fetch("/artifacts/sealed_auction-SealedAuction.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Compiled auction artifact is unavailable. Run aztec compile --workspace and restart the frontend.");
        }
        return loadContractArtifact(await response.json()) as AuctionArtifact;
      })
      .catch((error: unknown) => {
        artifactPromise = null;
        throw error;
      });
  }
  return artifactPromise;
}

export async function hasSealedAuctionFunction(functionName: string): Promise<boolean> {
  const artifact = await getSealedAuctionArtifact();
  return getSealedAuctionFunctionNames(artifact).has(functionName);
}

export async function assertSealedAuctionFunction(functionName: string): Promise<void> {
  if (!(await hasSealedAuctionFunction(functionName))) {
    throw new Error(`Function "${functionName}" is not available in this contract version.`);
  }
}

export function validateListingCategoryRules(
  category: Listing["category"],
  stakeBps: number,
  legalClosingWindowSeconds: number,
): string | null {
  if (category === "real-estate") {
    if (stakeBps <= 0 || stakeBps > 10000) {
      return "Real-estate listings require a stake greater than zero and at most 100 percent.";
    }
    if (legalClosingWindowSeconds <= 0) {
      return "Real-estate listings require a positive legal closing window.";
    }
    return null;
  }

  if (stakeBps !== 0 || legalClosingWindowSeconds !== 0) {
    return "Mobile goods listings must set stake and legal closing window to zero.";
  }
  return null;
}

export function configuredAddress(value: string | null, label: string) {
  if (!value) throw new Error(`${label} is not configured for this network.`);
  try {
    return AztecAddress.schema.parse(value);
  } catch {
    throw new Error(`${label} is not a valid Aztec address.`);
  }
}

interface SealedAuctionMethods {
  get_status: (listing_id: Fr) => {
    simulate: (options: { from: AztecAddress }) => Promise<{ result: unknown }>;
  };
  get_effective_deadlines: SealedAuctionMethods["get_listing"];
  get_listing: (listing_id: Fr) => {
    simulate: (options: { from: AztecAddress }) => Promise<{ result: unknown }>;
  };
  get_settlement: (listing_id: Fr) => {
    simulate: (options: { from: AztecAddress }) => Promise<{ result: unknown }>;
  };
  confirm_closing: (listing_id: Fr) => {
    send: (options: { from: AztecAddress; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
  close_auction: (listing_id: Fr) => {
    send: (options: { from: AztecAddress; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
  finalize_settlement: (listing_id: Fr) => {
    send: (options: { from: AztecAddress; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
  reveal_bid: (listing_id: Fr) => {
    send: (options: { from: AztecAddress; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
  create_listing: (...args: unknown[]) => {
    send: (options: { from: AztecAddress; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
}

const walletsWithSponsorRegistered = new WeakSet<object>();
let sponsorArtifactPromise: Promise<ContractArtifact> | null = null;

async function getSponsorFeePayment(connection: ConnectedAztecWallet): Promise<SponsoredFeePaymentMethod> {
  const config = getNetworkConfig();
  if (!config.nodeUrl) throw new Error("Node URL is not configured.");
  if (!config.sponsoredFpcAddress) throw new Error("Sponsored FPC address is not configured.");
  const sponsorAddress = configuredAddress(config.sponsoredFpcAddress, "Sponsored FPC");
  if (!walletsWithSponsorRegistered.has(connection.wallet)) {
    sponsorArtifactPromise ??= fetch("/artifacts/sponsored_fpc_contract-SponsoredFPC.json").then(async (response) => {
      if (!response.ok) throw new Error("Sponsored FPC artifact is missing.");
      return loadContractArtifact(await response.json());
    });
    const artifact = await sponsorArtifactPromise;
    const instance = await createAztecNodeClient(config.nodeUrl, { maxBatchSize: 3 }).getContract(sponsorAddress);
    if (!instance) throw new Error("The Sponsored FPC instance was not found on the configured node.");
    await connection.wallet.registerContract(instance, artifact);
    walletsWithSponsorRegistered.add(connection.wallet);
  }
  return new SponsoredFeePaymentMethod(sponsorAddress);
}

const walletsWithAuctionRegistered = new WeakSet<object>();

async function registerAuctionWithWallet(connection: ConnectedAztecWallet, artifact: AuctionArtifact, auctionAddress: AztecAddress): Promise<void> {
  if (walletsWithAuctionRegistered.has(connection.wallet)) return;
  const config = getNetworkConfig();
  if (!config.nodeUrl) throw new Error("Node URL is not configured.");
  const instance = await createAztecNodeClient(config.nodeUrl, { maxBatchSize: 3 }).getContract(auctionAddress);
  if (!instance) throw new Error("The auction contract instance was not found on the configured node.");
  await connection.wallet.registerContract(instance, artifact);
  walletsWithAuctionRegistered.add(connection.wallet);
}

const SCOPED_FUNCTION_NAMES = new Set(["commit_bid", "claim_winning_bid", "claim_losing_bid", "claim_late_reveal", "claim_stake_after_closing"]);

export function buildCapabilityManifest(escrowAddresses?: AztecAddress[]): AppCapabilities {
  const scopeGrant: AztecAddress[] | "*" = "*";
  const escrowWithdrawPatterns = (escrowAddresses ?? []).map((escrowAddress) => ({ contract: escrowAddress, function: "withdraw", additionalScopes: scopeGrant }));
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const tokenAddresses = Object.values(config.tokenAddresses)
    .filter((value): value is string => Boolean(value))
    .map((value) => configuredAddress(value, "Token"));
  return {
    version: "1.0",
    metadata: { name: "Sealed private auction", version: "0.1.0" },
    capabilities: [
      { type: "accounts", canGet: true, canCreateAuthWit: true },
      { type: "contracts", contracts: "*" as const, canRegister: true, canGetMetadata: true }, { type: "data", privateEvents: { contracts: [auctionAddress] } },
      {
        type: "simulation",
        transactions: { scope: [...escrowWithdrawPatterns, { contract: auctionAddress, function: "*", additionalScopes: scopeGrant }, ...tokenAddresses.map((tokenAddress) => ({ contract: tokenAddress, function: "*", additionalScopes: scopeGrant })), ...(config.sponsoredFpcAddress ? [{ contract: configuredAddress(config.sponsoredFpcAddress, "Sponsored FPC"), function: "sponsor_unconditionally", additionalScopes: scopeGrant }] : [])] },
        utilities: { scope: [{ contract: auctionAddress, function: "*", additionalScopes: scopeGrant }, ...tokenAddresses.map((tokenAddress) => ({ contract: tokenAddress, function: "*", additionalScopes: scopeGrant }))] },
      },
      {
        type: "transaction",
        scope: [
          ...[
            "create_listing",
            "commit_bid",
            "close_auction",
            "reveal_bid",
            "claim_late_reveal",
            "claim_stake_after_closing",
            "finalize_settlement",
            "claim_winning_bid",
            "claim_losing_bid",
              "confirm_closing",
          ].map((functionName) => ({ contract: auctionAddress, function: functionName, ...(SCOPED_FUNCTION_NAMES.has(functionName) ? { additionalScopes: scopeGrant } : {}) })),
          ...escrowWithdrawPatterns, ...tokenAddresses.map((tokenAddress) => ({ contract: tokenAddress, function: "faucet" })),
          ...(config.sponsoredFpcAddress ? [{ contract: configuredAddress(config.sponsoredFpcAddress, "Sponsored FPC"), function: "sponsor_unconditionally", additionalScopes: scopeGrant }] : []),
        ],
      },
    ],
  };
}

export interface OnChainListingState {
  status: bigint;
  statusLabel: string;
  verified: boolean;
  closeTimestamp: bigint;
  revealDeadline: bigint | null;
}

const LISTING_STATUS_LABELS: Record<string, string> = {
  "1": "open for commitments",
  "2": "reveal window",
  "3": "settled",
};

export async function readListingOnChain(connection: ConnectedAztecWallet, listingId: Fr): Promise<OnChainListingState> {
  await assertSealedAuctionFunction("get_status");
  await assertSealedAuctionFunction("get_listing");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const connectedAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as SealedAuctionMethods;
  const statusResult = await methods.get_status(listingId).simulate({ from: connectedAddress });
  const listingResult = await methods.get_listing(listingId).simulate({ from: connectedAddress });
  let revealDeadline: bigint | null = null;
  if (statusResult.result === BigInt(2)) {
    try {
      await assertSealedAuctionFunction("get_effective_deadlines");
      const deadlinesResult = await methods.get_effective_deadlines(listingId).simulate({ from: connectedAddress });
      const effectiveDeadlines = deadlinesResult.result as { reveal_deadline?: unknown } | null | undefined;
      if (typeof effectiveDeadlines?.reveal_deadline === "bigint") revealDeadline = effectiveDeadlines.reveal_deadline;
    } catch (error) {
      console.warn("reveal deadline read failed", error);
    }
  }

  const status = statusResult.result;
  const listingInfo = listingResult.result as { verified?: unknown; close_timestamp?: unknown } | null | undefined;
  if (typeof status !== "bigint") {
    throw new Error("get_status returned an unexpected value.");
  }
  if (!listingInfo || typeof listingInfo.verified !== "boolean" || typeof listingInfo.close_timestamp !== "bigint") {
    throw new Error("get_listing returned an unexpected value.");
  }
  return {
    status,
    statusLabel: LISTING_STATUS_LABELS[status.toString()] ?? `unknown (${status})`,
    verified: listingInfo.verified,
    closeTimestamp: listingInfo.close_timestamp,
    revealDeadline,
  };
}

export interface CreateListingInput {
  title: string;
  category: Listing["category"];
  region: string;
  description: string;
  reservePrice: number;
  currency: SupportedCurrency;
  stakeBps: number;
  legalClosingWindowSeconds: number;
  closeTimestamp: number;
  revealDeadline: number;
  imageUrls: string[];
  sellerAddress: string;
}

export async function createListingOnChain(
  connection: ConnectedAztecWallet,
  input: CreateListingInput,
): Promise<Listing> {
  await assertSealedAuctionFunction("create_listing");
  const config = getNetworkConfig();
  const artifact = await getSealedAuctionArtifact();
  const expectedChain = await getConfiguredChainInfo();
  const connectedChain = await connection.wallet.getChainInfo();
  if (!connectedChain.chainId.equals(expectedChain.chainId) || !connectedChain.version.equals(expectedChain.version)) {
    throw new Error("Connected wallet is on a different Aztec network than the configured node.");
  }

  const connectedAddress = configuredAddress(connection.address, "Connected account");

  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const sellerAddress = configuredAddress(input.sellerAddress, "Seller account");
  const tokenAddress = configuredAddress(config.tokenAddresses[input.currency] ?? null, `${input.currency} token`);

  const categoryValidation = validateListingCategoryRules(input.category, input.stakeBps, input.legalClosingWindowSeconds);
  if (categoryValidation) {
    throw new Error(categoryValidation);
  }

  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const listingId = Fr.random();
  const categoryId = input.category === "real-estate" ? BigInt(1) : BigInt(0);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const { receipt } = await (auction.methods as unknown as SealedAuctionMethods).create_listing(
    listingId,
    tokenAddress,
    BigInt(input.reservePrice),
    BigInt(input.closeTimestamp),
    BigInt(input.revealDeadline),
    sellerAddress,
    categoryId,
    BigInt(input.stakeBps),
    BigInt(input.legalClosingWindowSeconds),
  ).send({ from: connectedAddress, fee: { paymentMethod: await getSponsorFeePayment(connection) } });
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) {
    throw new Error(receipt.error ?? "The listing transaction did not execute successfully.");
  }

  return {
    id: listingId.toString(),
    title: input.title,
    category: input.category,
    region: input.region,
    description: input.description,
    reservePrice: input.reservePrice,
    stakeBps: input.stakeBps,
    legalClosingWindowSeconds: input.legalClosingWindowSeconds,
    currency: input.currency,
    verifiedBy: "Not independently verified (permissionless demo listing)",
    sellerWalletAddress: sellerAddress.toString(),
    onChain: true,
    imageUrls: input.imageUrls,
    transactionHash: receipt.txHash.toString(),
  };
}

let privateTokenArtifactPromise: Promise<ContractArtifact> | null = null;

async function getPrivateTokenArtifact(): Promise<ContractArtifact> {
  if (!privateTokenArtifactPromise) {
    privateTokenArtifactPromise = fetch("/artifacts/private_token-PrivateToken.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Compiled token artifact is unavailable. Run aztec compile --workspace and restart the frontend.");
        }
        return loadContractArtifact(await response.json());
      })
      .catch((error: unknown) => {
        privateTokenArtifactPromise = null;
        throw error;
      });
  }
  return privateTokenArtifactPromise;
}

interface PrivateTokenPullMethods {
  transfer_in_private: (from: AztecAddress, to: AztecAddress, amount: bigint, authwitNonce: Fr) => {
    getFunctionCall: () => Promise<FunctionCall>;
  };
}

interface CommitBidMethods {
  commit_bid: (listingId: Fr, amount: bigint, salt: Fr, tokenAuthwitNonce: Fr, escrowSecret: Fr) => {
    send: (options: { from: AztecAddress; authWitnesses: AuthWitness[]; additionalScopes?: AztecAddress[]; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
}

export interface CommittedBid {
  listingId: string;
  amount: string;
  salt: string;
  tokenAuthwitNonce: string;
  escrowAddress: string;
  escrowSecret: string;
  transactionHash: string;
}

/**
 * Commits a sealed bid on chain. The bidder can reveal from their private note; amount and salt are needed only for the relayer path.
 * The token authwit lets the auction pull amount plus stake from the bidder through transfer_in_private.
 */
const walletsWithTokensRegistered = new WeakMap<object, Set<string>>();

async function registerTokenWithWallet(connection: ConnectedAztecWallet, artifact: ContractArtifact, tokenAddress: AztecAddress): Promise<void> {
  const registeredForWallet = walletsWithTokensRegistered.get(connection.wallet) ?? new Set<string>();
  const tokenKey = tokenAddress.toString();
  if (registeredForWallet.has(tokenKey)) return;
  const config = getNetworkConfig();
  if (!config.nodeUrl) throw new Error("Node URL is not configured.");
  const instance = await createAztecNodeClient(config.nodeUrl, { maxBatchSize: 3 }).getContract(tokenAddress);
  if (!instance) throw new Error("The token contract instance was not found on the configured node.");
  await connection.wallet.registerContract(instance, artifact);
  registeredForWallet.add(tokenKey);
  walletsWithTokensRegistered.set(connection.wallet, registeredForWallet);
}

interface FaucetMethods {
  faucet: (amount: bigint) => {
    send: (options: { from: AztecAddress; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{
      receipt: { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };
    }>;
  };
}

const walletsWithHandshakeRegistered = new WeakSet<object>();

async function registerHandshakeRegistryWithWallet(connection: ConnectedAztecWallet): Promise<void> {
  if (walletsWithHandshakeRegistered.has(connection.wallet)) return;
  const standardRegistry = await getStandardHandshakeRegistry();
  await connection.wallet.registerContract(standardRegistry.instance, standardRegistry.artifact);
  walletsWithHandshakeRegistered.add(connection.wallet);
}

type ReceiptLike = { hasExecutionSucceeded: () => boolean; error?: string; txHash: { toString: () => string } };

async function confirmReceipt(receipt: ReceiptLike): Promise<ReceiptLike> {
  if (receipt.hasExecutionSucceeded()) return receipt;
  const config = getNetworkConfig();
  if (!config.nodeUrl) throw new Error("Node URL is not configured.");
  const node = createAztecNodeClient(config.nodeUrl, { maxBatchSize: 3 });
  const mined = await waitForTx(node, receipt.txHash as unknown as Parameters<typeof waitForTx>[1], { waitForStatus: TxStatus.PROPOSED, timeout: 180 });
  return mined as unknown as ReceiptLike;
}

export async function faucetTestTokens(connection: ConnectedAztecWallet, currency: SupportedCurrency, amount: bigint): Promise<string> {
  if (amount <= BigInt(0)) throw new Error("Faucet amount must be positive.");
  const config = getNetworkConfig();
  const tokenAddress = configuredAddress(config.tokenAddresses[currency] ?? null, `${currency} token`);
  const bidderAddress = configuredAddress(connection.address, "Connected account");
  const tokenArtifact = await getPrivateTokenArtifact();
  await registerTokenWithWallet(connection, tokenArtifact, tokenAddress);
  const token = Contract.at(tokenAddress, tokenArtifact, connection.wallet);
  await registerHandshakeRegistryWithWallet(connection);
  const { receipt } = await (token.methods as unknown as FaucetMethods).faucet(amount).send({ from: bidderAddress, fee: { paymentMethod: await getSponsorFeePayment(connection) } });
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) throw new Error(receipt.error ?? "The faucet transaction did not execute successfully.");
  return receipt.txHash.toString();
}

export async function commitBidOnChain(
  connection: ConnectedAztecWallet,
  input: { listingId: string; currency: SupportedCurrency; amount: bigint; stakeBps: number; onSaltReady?: (preview: Omit<CommittedBid, "transactionHash">) => void },
): Promise<CommittedBid> {
  await assertSealedAuctionFunction("commit_bid");
  if (input.amount <= BigInt(0)) throw new Error("Bid amount must be positive.");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const tokenAddress = configuredAddress(config.tokenAddresses[input.currency] ?? null, `${input.currency} token`);
  const bidderAddress = configuredAddress(connection.address, "Connected account");

  const stake = input.amount * BigInt(input.stakeBps) / BigInt(10000);
  const totalLocked = input.amount + stake;
  const listingId = Fr.fromString(input.listingId);
  const salt = Fr.random();
  const escrowSecret = (await passkeyEscrowSecret(connection.address, listingId.toString())) ?? Fr.random();
  const escrow = await deriveEscrow(escrowSecret, auctionAddress);
  const tokenAuthwitNonce = Fr.random();
  input.onSaltReady?.({ listingId: input.listingId, amount: input.amount.toString(), salt: salt.toString(), tokenAuthwitNonce: tokenAuthwitNonce.toString(), escrowAddress: escrow.address.toString(), escrowSecret: escrowSecret.toString() });

  const [auctionArtifact, tokenArtifact] = await Promise.all([getSealedAuctionArtifact(), getPrivateTokenArtifact()]);
  const token = Contract.at(tokenAddress, tokenArtifact, connection.wallet);
  const auction = Contract.at(auctionAddress, auctionArtifact, connection.wallet);
  await registerAuctionWithWallet(connection, auctionArtifact, auctionAddress);
  await registerHandshakeRegistryWithWallet(connection);
  await registerTokenWithWallet(connection, tokenArtifact, tokenAddress);
  await registerEscrowWithWallet(connection, escrow).catch(labelStep("register-escrow"));

  const pullCall = await (token.methods as unknown as PrivateTokenPullMethods)
    .transfer_in_private(bidderAddress, escrow.address, totalLocked, tokenAuthwitNonce)
    .getFunctionCall();
  const tokenAuthwit = await connection.wallet.createAuthWit(bidderAddress, { caller: auctionAddress, call: pullCall }).catch(labelStep("authwit"));

  const { receipt } = await (auction.methods as unknown as CommitBidMethods)
    .commit_bid(listingId, input.amount, salt, tokenAuthwitNonce, escrowSecret)
    .send({ from: bidderAddress, authWitnesses: [tokenAuthwit], ...(typeof window !== "undefined" && window.location.search.includes("noscopes=1") ? {} : { additionalScopes: [escrow.address] }), fee: { paymentMethod: await getSponsorFeePayment(connection) } }).catch(labelStep("send"));
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) {
    throw new Error(receipt.error ?? "The bid commitment transaction did not execute successfully.");
  }
  try {
    const { poseidon2Hash } = await import("@aztec-labs/foundation/crypto/poseidon");
    const commitmentHash = await poseidon2Hash([new Fr(input.amount), salt, bidderAddress.toField()]);
    saveCommitmentHash(connection.address, input.listingId, commitmentHash.toString());
  } catch (hashError) {
    console.warn("could not save the commitment hash", hashError);
  }
  return {
    listingId: input.listingId,
    amount: input.amount.toString(),
    salt: salt.toString(),
    tokenAuthwitNonce: tokenAuthwitNonce.toString(),
    escrowAddress: escrow.address.toString(),
    escrowSecret: escrowSecret.toString(),
    transactionHash: receipt.txHash.toString(),
  };
}

type EscrowHandle = {
  secret: Fr;
  address: AztecAddress;
  instance: Awaited<ReturnType<typeof getContractInstanceFromInstantiationParams>>;
  artifact: ContractArtifact;
};

let escrowArtifactPromise: Promise<ContractArtifact> | null = null;

async function getEscrowArtifact(): Promise<ContractArtifact> {
  if (!escrowArtifactPromise) {
    escrowArtifactPromise = fetch("/artifacts/escrow_contract-Escrow.json")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Compiled escrow artifact is unavailable. Restart the frontend so artifacts are synced.");
        }
        return loadContractArtifact(await response.json());
      })
      .catch((error: unknown) => {
        escrowArtifactPromise = null;
        throw error;
      });
  }
  return escrowArtifactPromise;
}

function labelStep(stepName: string) {
  return (error: unknown): never => {
    const detail = error instanceof Error ? error.message : JSON.stringify(error);
    throw new Error("[" + stepName + "] " + detail);
  };
}

async function deriveEscrow(escrowSecret: Fr, auctionAddress: AztecAddress): Promise<EscrowHandle> {
  const artifact = await getEscrowArtifact();
  const keys = await deriveKeys(escrowSecret);
  const instance = await getContractInstanceFromInstantiationParams(artifact, {
    salt: auctionAddress.toField(),
    publicKeys: keys.publicKeys,
  });
  return { secret: escrowSecret, address: instance.address, instance, artifact };
}

const walletsWithEscrowsRegistered = new WeakMap<object, Set<string>>();

async function registerEscrowWithWallet(connection: ConnectedAztecWallet, escrow: EscrowHandle): Promise<void> {
  const registeredForWallet = walletsWithEscrowsRegistered.get(connection.wallet) ?? new Set<string>();
  const escrowKey = escrow.address.toString();
  if (registeredForWallet.has(escrowKey)) return;
  await connection.wallet.registerContract(escrow.instance, escrow.artifact, escrow.secret);
  registeredForWallet.add(escrowKey);
  walletsWithEscrowsRegistered.set(connection.wallet, registeredForWallet);
}

async function buildEscrowEventMetadata(artifact: AuctionArtifact): Promise<EventMetadataDefinition> {
  const events = (artifact as unknown as { outputs?: { structs?: { events?: Array<{ path?: string }> } } }).outputs?.structs?.events ?? [];
  const eventEntry = events.find((candidate) => candidate.path === "SealedAuction::EscrowDetailsLogContent");
  if (!eventEntry) throw new Error("The auction artifact has no EscrowDetailsLogContent event.");
  return {
    eventSelector: await EventSelector.fromSignature("EscrowDetailsLogContent((Field),Field)"),
    abiType: eventEntry as unknown as EventMetadataDefinition["abiType"],
    fieldNames: ["escrow", "secret_key"],
  };
}

function fieldFromDecoded(value: unknown): Fr {
  if (typeof value === "bigint") return new Fr(value);
  return Fr.fromString(String(value));
}

export async function recoverBidderEscrows(connection: ConnectedAztecWallet): Promise<EscrowHandle[]> {
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const bidderAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const metadata = await buildEscrowEventMetadata(artifact);
  const events = await connection.wallet.getPrivateEvents<{ escrow: unknown; secret_key: unknown }>(metadata, {
    contractAddress: auctionAddress,
    scopes: [bidderAddress],
  });
  const handlesByAddress = new Map<string, EscrowHandle>();
  for (const entry of events) {
    const handle = await deriveEscrow(fieldFromDecoded(entry.event.secret_key), auctionAddress);
    const decodedEscrowText = String(entry.event.escrow);
    if (decodedEscrowText.startsWith("0x") && decodedEscrowText.toLowerCase() !== handle.address.toString().toLowerCase()) {
      throw new Error("The escrow address derived in this browser does not match the contract's. Do not send more bids.");
    }
    await registerEscrowWithWallet(connection, handle);
    handlesByAddress.set(handle.address.toString(), handle);
  }
  return [...handlesByAddress.values()];
}

type ClaimFunctionName = "claim_winning_bid" | "claim_losing_bid" | "claim_late_reveal" | "claim_stake_after_closing";

type ClaimMethods = Record<
  ClaimFunctionName,
  (listingId: Fr) => {
    send: (options: { from: AztecAddress; additionalScopes?: AztecAddress[]; fee?: { paymentMethod: SponsoredFeePaymentMethod } }) => Promise<{ receipt: ReceiptLike }>;
  }
>;

async function sendClaim(connection: ConnectedAztecWallet, functionName: ClaimFunctionName, rawListingId: string): Promise<string> {
  const listingIdHex = /^0x[0-9a-fA-F]{1,64}$/.test(rawListingId) ? "0x" + rawListingId.slice(2).padStart(64, "0") : rawListingId;
  if (!/^0x[0-9a-fA-F]{64}$/.test(listingIdHex)) {
    throw new Error("Listing id must be 0x followed by 64 hex characters.");
  }
  await assertSealedAuctionFunction(functionName);
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const bidderAddress = configuredAddress(connection.address, "Connected account");
  const [auctionArtifact, tokenArtifact] = await Promise.all([getSealedAuctionArtifact(), getPrivateTokenArtifact()]);
  await registerAuctionWithWallet(connection, auctionArtifact, auctionAddress);
  await registerHandshakeRegistryWithWallet(connection);
  for (const tokenAddressText of Object.values(config.tokenAddresses)) {
    if (tokenAddressText) await registerTokenWithWallet(connection, tokenArtifact, configuredAddress(tokenAddressText, "Token"));
  }
  const escrows = typeof window !== "undefined" && window.location.search.includes("noscopes=1") ? ([] as EscrowHandle[]) : await recoverBidderEscrows(connection);
  if (escrows.length === 0 && !(typeof window !== "undefined" && window.location.search.includes("noscopes=1"))) {
    throw new Error("No escrow was found for this wallet. Claims need the private escrow event from this wallet's own commit.");
  }
  const auction = Contract.at(auctionAddress, auctionArtifact, connection.wallet);
  if (escrows.length > 0) {
    try {
      await connection.wallet.requestCapabilities(buildCapabilityManifest(escrows.map((escrow) => escrow.address)));
    } catch (capabilityError) {
      console.warn("claim requestCapabilities failed:", capabilityError);
    }
  }
  const methods = auction.methods as unknown as ClaimMethods;
  const { receipt } = await methods[functionName](Fr.fromString(listingIdHex)).send({
    from: bidderAddress,
    ...(typeof window !== "undefined" && window.location.search.includes("noscopes=1") ? {} : { additionalScopes: escrows.map((escrow) => escrow.address) }),
    fee: { paymentMethod: await getSponsorFeePayment(connection) },
  });
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) {
    throw new Error(receipt.error ?? functionName + " did not execute successfully.");
  }
  return receipt.txHash.toString();
}

export function claimWinningBidOnChain(connection: ConnectedAztecWallet, listingId: string): Promise<string> {
  return sendClaim(connection, "claim_winning_bid", listingId);
}

export function claimLosingBidOnChain(connection: ConnectedAztecWallet, listingId: string): Promise<string> {
  return sendClaim(connection, "claim_losing_bid", listingId);
}

export function claimLateRevealOnChain(connection: ConnectedAztecWallet, listingId: string): Promise<string> {
  return sendClaim(connection, "claim_late_reveal", listingId);
}

export function claimStakeAfterClosingOnChain(connection: ConnectedAztecWallet, listingId: string): Promise<string> {
  return sendClaim(connection, "claim_stake_after_closing", listingId);
}

export async function confirmClosingOnChain(connection: ConnectedAztecWallet, listingIdHex: string): Promise<string> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(listingIdHex)) {
    throw new Error("Listing id must be 0x followed by 64 hex characters.");
  }
  await assertSealedAuctionFunction("confirm_closing");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const connectedAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const { receipt } = await (auction.methods as unknown as SealedAuctionMethods)
    .confirm_closing(Fr.fromString(listingIdHex))
    .send({ from: connectedAddress, fee: { paymentMethod: await getSponsorFeePayment(connection) } });
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) {
    throw new Error(receipt.error ?? "confirm_closing did not execute successfully.");
  }
  return receipt.txHash.toString();
}

export interface LoadedOnChainListings {
  listings: Listing[];
  skipped: string[];
}

function readAddressText(value: unknown): string | null {
  const text = typeof value === "string" ? value : value ? String(value) : "";
  return /^0x[0-9a-fA-F]{64}$/.test(text) ? text : null;
}

export async function loadOnChainListings(connection: ConnectedAztecWallet): Promise<LoadedOnChainListings> {
  await assertSealedAuctionFunction("get_listing");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const connectedAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as SealedAuctionMethods;
  const listings: Listing[] = [];
  const skipped: string[] = [];
  for (const metadata of ON_CHAIN_LISTING_METADATA) {
    try {
      const { result } = await methods.get_listing(Fr.fromString(metadata.id)).simulate({ from: connectedAddress });
      const info = result as {
        seller?: unknown;
        reserve_price?: unknown;
        verified?: unknown;
        category?: unknown;
        stake_bps?: unknown;
        legal_closing_window?: unknown;
      } | null | undefined;
      const sellerText = info ? readAddressText(info.seller) : null;
      if (
        !info ||
        !sellerText ||
        typeof info.verified !== "boolean" ||
        typeof info.reserve_price !== "bigint" ||
        typeof info.category !== "bigint" ||
        typeof info.stake_bps !== "bigint" ||
        typeof info.legal_closing_window !== "bigint"
      ) {
        throw new Error("get_listing returned an unexpected value.");
      }
      listings.push({
        id: metadata.id,
        title: metadata.title,
        category: info.category === BigInt(1) ? "real-estate" : "mobile-goods",
        region: metadata.region,
        description: metadata.description,
        reservePrice: Number(info.reserve_price),
        stakeBps: Number(info.stake_bps),
        legalClosingWindowSeconds: Number(info.legal_closing_window),
        currency: "TEST",
        verifiedBy: info.verified
          ? "Legacy verifier attestation; not independently verified"
          : "Not independently verified (permissionless demo listing)",
        sellerWalletAddress: sellerText,
        onChain: true,
      });
    } catch (error) {
      skipped.push(metadata.title + ": " + (error instanceof Error ? error.message : "read failed"));
    }
  }
  return { listings, skipped };
}

export async function loadListingByIdOnChain(
  connection: ConnectedAztecWallet,
  listingIdHex: string,
  metadata: { title: string; region: string; description: string },
): Promise<Listing> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(listingIdHex)) {
    throw new Error("Listing id must be 0x followed by 64 hex characters.");
  }
  await assertSealedAuctionFunction("get_listing");
  await assertSealedAuctionFunction("get_status");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const connectedAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as SealedAuctionMethods;
  const listingId = Fr.fromString(listingIdHex);
  const statusResult = await methods.get_status(listingId).simulate({ from: connectedAddress });
  if (typeof statusResult.result !== "bigint" || statusResult.result === BigInt(0)) {
    throw new Error("No listing with this id exists on the auction contract.");
  }
  const { result } = await methods.get_listing(listingId).simulate({ from: connectedAddress });
  const info = result as {
    seller?: unknown;
    reserve_price?: unknown;
    verified?: unknown;
    category?: unknown;
    stake_bps?: unknown;
    legal_closing_window?: unknown;
  } | null | undefined;
  const sellerText = info ? readAddressText(info.seller) : null;
  if (
    !info ||
    !sellerText ||
    typeof info.verified !== "boolean" ||
    typeof info.reserve_price !== "bigint" ||
    typeof info.category !== "bigint" ||
    typeof info.stake_bps !== "bigint" ||
    typeof info.legal_closing_window !== "bigint"
  ) {
    throw new Error("get_listing returned an unexpected value.");
  }
  return {
    id: listingIdHex,
    title: metadata.title,
    category: info.category === BigInt(1) ? "real-estate" : "mobile-goods",
    region: metadata.region,
    description: metadata.description,
    reservePrice: Number(info.reserve_price),
    stakeBps: Number(info.stake_bps),
    legalClosingWindowSeconds: Number(info.legal_closing_window),
    currency: "TEST",
    verifiedBy: "Not independently verified (permissionless demo listing)",
    sellerWalletAddress: sellerText,
    onChain: true,
  };
}

export async function readSettlementOnChain(
  connection: ConnectedAztecWallet,
  listingId: Fr,
): Promise<{ hasWinner: boolean; winningAmount: bigint }> {
  await assertSealedAuctionFunction("get_settlement");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const connectedAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as SealedAuctionMethods;
  const { result } = await methods.get_settlement(listingId).simulate({ from: connectedAddress });
  const info = result as { has_winner?: unknown; winning_amount?: unknown } | null | undefined;
  if (!info || typeof info.has_winner !== "boolean" || typeof info.winning_amount !== "bigint") {
    throw new Error("get_settlement returned an unexpected value.");
  }
  return { hasWinner: info.has_winner, winningAmount: info.winning_amount };
}

export async function revealBidOnChain(connection: ConnectedAztecWallet, rawListingId: string): Promise<string> {
  const listingIdHex = /^0x[0-9a-fA-F]{1,64}$/.test(rawListingId) ? "0x" + rawListingId.slice(2).padStart(64, "0") : rawListingId;
  if (!/^0x[0-9a-fA-F]{64}$/.test(listingIdHex)) {
    throw new Error("Listing id must be 0x followed by 64 hex characters.");
  }
  await assertSealedAuctionFunction("reveal_bid");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const bidderAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as SealedAuctionMethods;
  const { receipt } = await methods.reveal_bid(Fr.fromString(listingIdHex)).send({
    from: bidderAddress,
    fee: { paymentMethod: await getSponsorFeePayment(connection) },
  });
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) {
    throw new Error(receipt.error ?? "The bid reveal transaction did not execute successfully.");
  }
  return receipt.txHash.toString();
}

async function sendPublicListingCall(
  connection: ConnectedAztecWallet,
  functionName: "close_auction" | "finalize_settlement",
  listingIdHex: string,
): Promise<string> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(listingIdHex)) {
    throw new Error("Listing id must be 0x followed by 64 hex characters.");
  }
  await assertSealedAuctionFunction(functionName);
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const connectedAddress = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as SealedAuctionMethods;
  const { receipt } = await methods[functionName](Fr.fromString(listingIdHex)).send({ from: connectedAddress, fee: { paymentMethod: await getSponsorFeePayment(connection) } });
  if (!(await confirmReceipt(receipt)).hasExecutionSucceeded()) {
    throw new Error(receipt.error ?? functionName + " did not execute successfully.");
  }
  return receipt.txHash.toString();
}

export function closeAuctionOnChain(connection: ConnectedAztecWallet, listingIdHex: string): Promise<string> {
  return sendPublicListingCall(connection, "close_auction", listingIdHex);
}

export function finalizeSettlementOnChain(connection: ConnectedAztecWallet, listingIdHex: string): Promise<string> {
  return sendPublicListingCall(connection, "finalize_settlement", listingIdHex);
}

export async function readTestBalance(connection: ConnectedAztecWallet, currency: SupportedCurrency): Promise<bigint> {
  const config = getNetworkConfig();
  const tokenAddress = configuredAddress(config.tokenAddresses[currency] ?? null, `${currency} token`);
  const owner = configuredAddress(connection.address, "Connected account");
  const tokenArtifact = await getPrivateTokenArtifact();
  await registerTokenWithWallet(connection, tokenArtifact, tokenAddress);
  await registerHandshakeRegistryWithWallet(connection);
  const token = Contract.at(tokenAddress, tokenArtifact, connection.wallet);
  const methods = token.methods as unknown as { balance_of_private: (owner: AztecAddress) => { simulate: (options: { from: AztecAddress }) => Promise<unknown> } };
  const simulated = await methods.balance_of_private(owner).simulate({ from: owner });
  const value = (simulated as { result?: unknown }).result ?? simulated;
  return BigInt(String(value));
}

type CommitmentView = { simulate: (options: { from: AztecAddress }) => Promise<{ result: unknown }> };

export async function readBidClaimedOnChain(connection: ConnectedAztecWallet, listingIdHex: string, commitmentHash: string): Promise<boolean | null> {
  await assertSealedAuctionFunction("get_commitment");
  const config = getNetworkConfig();
  const auctionAddress = configuredAddress(config.contractAddress, "Auction contract");
  const from = configuredAddress(connection.address, "Connected account");
  const artifact = await getSealedAuctionArtifact();
  await registerAuctionWithWallet(connection, artifact, auctionAddress);
  const auction = Contract.at(auctionAddress, artifact, connection.wallet);
  const methods = auction.methods as unknown as {
    get_commitment_count: (listingId: Fr) => CommitmentView;
    get_commitment: (listingId: Fr, index: number) => CommitmentView;
  };
  const listingId = Fr.fromString(listingIdHex);
  const count = Number((await methods.get_commitment_count(listingId).simulate({ from })).result);
  for (let index = 0; index < count; index++) {
    const record = (await methods.get_commitment(listingId, index).simulate({ from })).result as { commitment_hash?: unknown; claimed?: unknown };
    if (BigInt(String(record.commitment_hash)) === BigInt(commitmentHash)) return record.claimed === true;
  }
  return null;
}
