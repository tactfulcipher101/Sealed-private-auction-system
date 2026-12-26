"use client";

import { useState } from "react";
import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { connectEmbeddedWallet } from "@/lib/embeddedWallet";

interface QuickStartProps {
  onConnected: (connection: ConnectedAztecWallet) => void;
}

export function QuickStart({ onConnected }: QuickStartProps) {
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    setIsStarting(true);
    try {
      onConnected(await connectEmbeddedWallet());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the account.");
    } finally {
      setIsStarting(false);
    }
  }

  return (
    <div className="mb-8 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
      <h2 className="text-sm font-semibold text-emerald-100">Quick start</h2>
      <p className="mt-1 text-xs leading-5 text-slate-400">
        No wallet to install. A test account is kept in this browser. Clearing browser data deletes it.
      </p>
      <button onClick={start} disabled={isStarting} className="mt-3 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">
        {isStarting ? "Setting up..." : "Start without a wallet"}
      </button>
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}
