"use client";

import { useState } from "react";
import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { connectEmbeddedWallet, type PasskeyMode } from "@/lib/embeddedWallet";

interface QuickStartProps {
  onConnected: (connection: ConnectedAztecWallet) => void;
}

export function QuickStart({ onConnected }: QuickStartProps) {
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(mode: PasskeyMode) {
    setError(null);
    setIsStarting(true);
    try {
      onConnected(await connectEmbeddedWallet(mode));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open the account.");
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
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}
