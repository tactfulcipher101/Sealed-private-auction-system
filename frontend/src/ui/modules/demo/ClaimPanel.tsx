"use client";

import { explainBidError } from "./bidErrors";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import {
  claimLateRevealOnChain,
  claimLosingBidOnChain,
  claimStakeAfterClosingOnChain,
  claimWinningBidOnChain,
  readBidClaimedOnChain,
} from "@/lib/sealedAuction";
import { loadBidClaimed, loadCommitmentHash, markBidClaimed } from "@/lib/bidRecord";

type ClaimOutcome = "won" | "lost" | "unrevealed" | null;
type ClaimKey = "winning" | "losing" | "late" | "stake";

interface ClaimPanelProps {
  connection: ConnectedAztecWallet;
  listingId: string;
  isRealEstate: boolean;
  outcome: ClaimOutcome;
}

// Lives outside the component, so leaving the listing does not forget a claim in progress.
const pendingClaims = new Set<string>();
const pendingListeners = new Set<() => void>();

function setClaimPending(lookupKey: string, pending: boolean): void {
  if (pending) pendingClaims.add(lookupKey);
  else pendingClaims.delete(lookupKey);
  pendingListeners.forEach((listener) => listener());
}

function subscribePendingClaims(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
}

const CLAIM_LABELS: Record<ClaimKey, string> = {
  winning: "Pay for my winning bid",
  losing: "Claim my refund",
  late: "Claim refund (late-reveal penalty applies)",
  stake: "Claim my stake back",
};

function visibleClaimKeys(outcome: ClaimOutcome, isRealEstate: boolean): ClaimKey[] {
  if (outcome === "won") return isRealEstate ? ["winning", "stake"] : ["winning"];
  if (outcome === "lost") return ["losing"];
  if (outcome === "unrevealed") return ["late"];
  return isRealEstate ? ["winning", "losing", "late", "stake"] : ["winning", "losing", "late"];
}

export function ClaimPanel({ connection, listingId, isRealEstate, outcome }: ClaimPanelProps) {
  const [busyKey, setBusyKey] = useState<ClaimKey | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [txHashes, setTxHashes] = useState<Partial<Record<ClaimKey, string>>>({});

  const [, setClaimVersion] = useState(0);
  const claimLookupKey = connection.address + ":" + listingId;
  const claimPending = useSyncExternalStore(subscribePendingClaims, () => pendingClaims.has(claimLookupKey), () => false);
  const [chainClaim, setChainClaim] = useState<{ lookupKey: string; claimed: boolean } | null>(null);
  const chainClaimed = chainClaim?.lookupKey === claimLookupKey ? chainClaim.claimed : null;
  const bidClaimed = chainClaimed === true || loadBidClaimed(connection.address, listingId);

  useEffect(() => {
    const commitmentHash = loadCommitmentHash(connection.address, listingId);
    if (!commitmentHash) return;
    let cancelled = false;
    readBidClaimedOnChain(connection, listingId, commitmentHash)
      .then((claimed) => {
        if (!cancelled && claimed !== null) setChainClaim({ lookupKey: connection.address + ":" + listingId, claimed });
      })
      .catch((error) => console.warn("claim status read failed", error));
    return () => {
      cancelled = true;
    };
  }, [connection, listingId]);

  function rememberBidClaimed() {
    markBidClaimed(connection.address, listingId);
    setClaimVersion((previousVersion) => previousVersion + 1);
  }

  async function handleClaim(claimKey: ClaimKey) {
    setErrorText(null);
    setBusyKey(claimKey);
    setClaimPending(claimLookupKey, true);
    try {
      const txHash =
        claimKey === "winning"
          ? await claimWinningBidOnChain(connection, listingId)
          : claimKey === "losing"
            ? await claimLosingBidOnChain(connection, listingId)
            : claimKey === "late"
              ? await claimLateRevealOnChain(connection, listingId)
              : await claimStakeAfterClosingOnChain(connection, listingId);
      setTxHashes((previous) => ({ ...previous, [claimKey]: txHash }));
      if (claimKey !== "stake") rememberBidClaimed();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Claim failed.";
      if (claimKey !== "stake" && /bid already (settled|claimed)/.test(message)) rememberBidClaimed();
      else setErrorText(claimKey === "stake" ? message : explainBidError(error, "Claim failed."));
    } finally {
      setBusyKey(null);
      setClaimPending(claimLookupKey, false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <p className="text-xs font-medium text-slate-200">Claim from the bidder wallet</p>
      <p className="text-[11px] leading-5 text-slate-400">
        Claims are sent from the wallet that committed the bid, using the private escrow that wallet holds.
        {outcome === "won" && " As the winner you pay the seller (minus the fee) by submitting this claim; until you do, the seller is not paid."}
        {outcome === null && " This browser has no record of your bid, so every claim is listed. Only the one matching your bid can succeed."}
        {isRealEstate && " The stake claim works only after the seller confirms closing."}
      </p>
      {!bidClaimed && chainClaimed === false && <p className="text-xs font-medium text-amber-300">Bid found on chain: not claimed yet.</p>}
      {!bidClaimed && outcome === "unrevealed" && <p className="text-[11px] leading-5 text-slate-400">Your locked funds can be refunded minus a late-reveal penalty.</p>}
      {claimPending && busyKey === null && <p className="text-xs font-medium text-sky-300">Claim pending. Keep this tab open.</p>}
      {bidClaimed && (
        <p className="break-all text-xs font-medium text-emerald-300">
          {outcome === "won" ? "Winning bid paid" : outcome === null ? "Bid already claimed" : "Refund claimed"}
          {(txHashes.winning ?? txHashes.losing ?? txHashes.late) ? ". Tx " + (txHashes.winning ?? txHashes.losing ?? txHashes.late) : ""}
        </p>
      )}
      {visibleClaimKeys(outcome, isRealEstate).filter((claimKey) => claimKey === "stake" || !bidClaimed).map((claimKey) => (
        <div key={claimKey} className="space-y-1">
          <button
            type="button"
            onClick={() => void handleClaim(claimKey)}
            disabled={claimPending || busyKey !== null || txHashes[claimKey] !== undefined}
            className="w-full rounded-lg bg-slate-100 py-2 text-sm font-medium text-slate-950 disabled:opacity-50"
          >
            {busyKey === claimKey ? "Waiting for wallet and proof..." : txHashes[claimKey] ? "Claim sent" : CLAIM_LABELS[claimKey]}
          </button>
          {busyKey === claimKey && <p className="text-[11px] leading-5 text-slate-400">Keep this tab open. This can take a few minutes.</p>}
          {txHashes[claimKey] && <p className="break-all font-mono text-[10px] text-emerald-200/80">Claim tx {txHashes[claimKey]}</p>}
        </div>
      ))}
      {errorText && <p className="break-words text-[11px] text-rose-300">{errorText}</p>}
    </div>
  );
}
