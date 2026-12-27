import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { getNetworkConfig } from "@/lib/network";
import { createPasskey, signInWithPasskey } from "@/lib/passkey";

export type PasskeyMode = "create" | "sign-in";

// Held in memory only, for the account that signed in with a passkey.
let passkeySession: { address: string; masterKey: Uint8Array } | null = null;

async function childBytes(masterKey: Uint8Array, domain: string) {
  const key = await crypto.subtle.importKey("raw", new Uint8Array(masterKey), "HKDF", false, ["deriveBits"]);
  const info = new Uint8Array(new TextEncoder().encode(`sealed.v1.${domain}`));
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info }, key, 256);
  return Buffer.from(bits);
}

async function createConnection(mode: PasskeyMode): Promise<ConnectedAztecWallet> {
  const nodeUrl = getNetworkConfig().nodeUrl;
  if (!nodeUrl) throw new Error("The Aztec node URL is not configured.");

  // The passkey prompt comes first: browsers require it to follow the click closely.
  const prfOutput = mode === "create" ? await createPasskey() : await signInWithPasskey();

  // Loaded on click, so the extension wallet path does not pay for it.
  const { EmbeddedWallet } = await import("@aztec-labs/wallets/embedded");
  const { Fr, Fq } = await import("@aztec-labs/foundation/curves/bn254");
  const masterKey = new Uint8Array(Fr.fromBufferReduce(Buffer.from(prfOutput)).toBuffer());

  const wallet = await EmbeddedWallet.create(nodeUrl, { pxe: { proverEnabled: true } });
  // Keys are stored unencrypted in this browser. Test tokens only.
  const account = await wallet.createSchnorrInitializerlessAccount(
    Fr.fromBufferReduce(await childBytes(masterKey, "account.secret")),
    Fr.fromBufferReduce(await childBytes(masterKey, "account.salt")),
    Fq.fromBufferReduce(await childBytes(masterKey, "account.signing")),
    "sealed-passkey",
  );
  const address = account.address.toString();
  passkeySession = { address, masterKey };

  return { address, wallet, disconnect: async () => {} };
}

// Returns null for any other wallet, so the caller uses a random secret.
export async function passkeyEscrowSecret(address: string, listingId: string) {
  if (!passkeySession || passkeySession.address !== address) return null;
  const { Fr } = await import("@aztec-labs/foundation/curves/bn254");
  return Fr.fromBufferReduce(await childBytes(passkeySession.masterKey, `escrow.${listingId}`));
}

let pendingConnection: Promise<ConnectedAztecWallet> | null = null;

// One wallet per page: a second instance cannot open the same browser storage.
export function connectEmbeddedWallet(mode: PasskeyMode) {
  pendingConnection ??= createConnection(mode).catch((cause) => {
    pendingConnection = null;
    throw cause;
  });
  return pendingConnection;
}
