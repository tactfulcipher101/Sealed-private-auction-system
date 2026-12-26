import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { getNetworkConfig } from "@/lib/network";

async function createConnection(): Promise<ConnectedAztecWallet> {
  const nodeUrl = getNetworkConfig().nodeUrl;
  if (!nodeUrl) throw new Error("The Aztec node URL is not configured.");

  // Loaded on click, so the extension wallet path does not pay for it.
  const { EmbeddedWallet } = await import("@aztec-labs/wallets/embedded");
  const { Fr, Fq } = await import("@aztec-labs/foundation/curves/bn254");

  const wallet = await EmbeddedWallet.create(nodeUrl, { pxe: { proverEnabled: true } });
  let accounts = await wallet.getAccounts();
  if (accounts.length === 0) {
    // Keys are stored unencrypted in this browser. Test tokens only.
    await wallet.createSchnorrInitializerlessAccount(Fr.random(), Fr.random(), Fq.random(), "sealed");
    accounts = await wallet.getAccounts();
  }

  return {
    address: accounts[0].item.toString(),
    wallet,
    disconnect: async () => {},
  };
}

let pendingConnection: Promise<ConnectedAztecWallet> | null = null;

// One wallet per page: a second instance cannot open the same browser storage.
export function connectEmbeddedWallet() {
  pendingConnection ??= createConnection().catch((cause) => {
    pendingConnection = null;
    throw cause;
  });
  return pendingConnection;
}
