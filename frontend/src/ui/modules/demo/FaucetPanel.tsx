"use client";

import { useState } from "react";
import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { faucetTestTokens, readTestBalance } from "@/lib/sealedAuction";

interface FaucetPanelProps {
  connection: ConnectedAztecWallet;
}

export function FaucetPanel({ connection }: FaucetPanelProps) {
  const [amountText, setAmountText] = useState("1000");
  const [isMinting, setIsMinting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [mintTxHash, setMintTxHash] = useState<string | null>(null);
  const [balanceText, setBalanceText] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);

  async function showBalance() {
    setErrorText(null);
    setIsReading(true);
    try {
      setBalanceText((await readTestBalance(connection, "TEST")).toString());
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Could not read the balance.");
    } finally {
      setIsReading(false);
    }
  }

  async function handleMint() {
    setErrorText(null);
    setMintTxHash(null);
    if (!/^[0-9]+$/.test(amountText)) {
      setErrorText("Enter the amount as a whole number.");
      return;
    }
    setIsMinting(true);
    try {
      setMintTxHash(await faucetTestTokens(connection, "TEST", BigInt(amountText)));
      setBalanceText(null);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Faucet failed.");
    } finally {
      setIsMinting(false);
    }
  }

  return (
    <div className="mb-6 space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-4">
      <p className="text-xs font-medium text-slate-200">Test token faucet</p>
      <p className="text-xs leading-5 text-slate-500">
        Mint test tokens here before you create or open a listing, so the mint does not use up your commit window. The token has no value.
      </p>
      <div className="flex gap-2">
        <input
          type="text"
          inputMode="numeric"
          value={amountText}
          onChange={(event) => setAmountText(event.target.value)}
          disabled={isMinting}
          className="w-24 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-100"
        />
        <button
          type="button"
          onClick={() => void handleMint()}
          disabled={isMinting}
          className="flex-1 rounded-lg border border-slate-700 py-1 text-xs text-slate-100 disabled:opacity-50"
        >
          {isMinting ? "Minting test tokens..." : "Get test tokens"}
        </button>
      </div>
      {isMinting && <p className="text-[11px] leading-5 text-slate-400">Keep this tab open. This can take a few minutes.</p>}
      {mintTxHash && <p className="break-all font-mono text-[10px] text-emerald-200/80">Faucet tx {mintTxHash}</p>}
      {!connection.provider && (
        <button type="button" onClick={() => void showBalance()} disabled={isReading || isMinting} className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-100 disabled:opacity-50">
          {isReading ? "Reading balance..." : "Show balance"}
        </button>
      )}
      {balanceText !== null && <p className="text-xs text-slate-200">Balance: {balanceText} test tokens</p>}
      {errorText && <p className="text-xs text-red-300">{errorText}</p>}
    </div>
  );
}
