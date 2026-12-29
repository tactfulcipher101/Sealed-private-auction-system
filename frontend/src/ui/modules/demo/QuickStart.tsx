"use client";

import { useEffect, useState } from "react";
import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { connectEmbeddedWallet, type PasskeyMode } from "@/lib/embeddedWallet";

interface QuickStartProps {
  onConnected: (connection: ConnectedAztecWallet) => void;
}

export function QuickStart({ onConnected }: QuickStartProps) {
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Start the large wallet download when the page opens, not on click.
  useEffect(() => {
    // The proving library's largest file, not exported by name. Same choice it makes itself.
    const provingCode = window.crossOriginIsolated
      // @ts-ignore
      ? import("../../../../node_modules/@aztec-foundation/bb.js/dest/browser/barretenberg_wasm/fetch_code/browser/barretenberg-threads.js")
      // @ts-ignore
      : import("../../../../node_modules/@aztec-foundation/bb.js/dest/browser/barretenberg_wasm/fetch_code/browser/barretenberg.js");
    void Promise.all([import("@aztec-labs/wallets/embedded"), import("@aztec-labs/foundation/curves/bn254"), provingCode]).catch(() => {});
  }, []);

  async function start(mode: PasskeyMode) {
    setError(null);
    setIsStarting(true);
    try {
      onConnected(await connectEmbeddedWallet(mode));
    } catch (cause) {
      const errorMessage = cause instanceof Error ? cause.message : "Could not open the account.";
      const openElsewhere = errorMessage.includes("already in use by another store instance");
      setError(openElsewhere ? "SEALED is already open somewhere else. Close your other SEALED tabs, then reload this page. If it still fails, restart your browser." : errorMessage);
    } finally {
      setIsStarting(false);
    }
  }

  return (
    <div className="mb-8 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
      <h2 className="text-sm font-semibold text-emerald-100">Quick start</h2>
      <p className="mt-1 text-xs leading-5 text-slate-400">
        No wallet to install. Your passkey opens a test account. Test tokens only.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={() => start("create")} disabled={isStarting} className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">
          {isStarting ? "Setting up..." : "Create account with passkey"}
        </button>
        <button onClick={() => start("sign-in")} disabled={isStarting} className="rounded-lg border border-emerald-500/40 px-4 py-2 text-xs font-semibold text-emerald-100 disabled:opacity-50">
          Sign in with passkey
        </button>
      </div>
      {isStarting && <p className="mt-2 text-xs text-slate-400">The first time on a device can take several minutes. Keep this tab open.</p>}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}
