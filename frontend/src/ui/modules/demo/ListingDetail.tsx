import { ArrowLeft, ShieldCheck, EyeOff, Ban } from "lucide-react";
import type { Listing } from "@/lib/demoData";
import { formatCurrency } from "@/lib/demoCrypto";
import { useEffect, useState } from "react";
import { Fr } from "@aztec-labs/foundation/curves/bn254";
import type { ConnectedAztecWallet } from "@/lib/aztecWallet";
import { closeAuctionOnChain, confirmClosingOnChain, finalizeSettlementOnChain, readListingOnChain, readSettlementOnChain } from "@/lib/sealedAuction";
import { loadBidRecord, loadBidRevealed } from "@/lib/bidRecord";
import { OnChainBidPanel } from "./OnChainBidPanel";
import { ClaimPanel } from "./ClaimPanel";
import { buildShareLink } from "@/lib/shareLink";

interface ListingDetailProps {
  listing: Listing;
  isOwnListing?: boolean;
  connection?: ConnectedAztecWallet | null;
  onEnterBidding: () => void;
  onBack: () => void;
}

type ChainStatus = { id: string; line: string; status: bigint | null; closeTimestamp: bigint | null };

export function ListingDetail({ listing, isOwnListing, connection, onEnterBidding, onBack }: ListingDetailProps) {
  const [chainStatus, setChainStatus] = useState<ChainStatus | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [settlement, setSettlement] = useState<{ id: string; hasWinner: boolean; winningAmount: bigint } | null>(null);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closeTx, setCloseTx] = useState<string | null>(null);
  const [finalizeBusy, setFinalizeBusy] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [finalizeTx, setFinalizeTx] = useState<string | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmTx, setConfirmTx] = useState<string | null>(null);
  const [revealClosesAt, setRevealClosesAt] = useState<{ id: string; timestamp: bigint | null } | null>(null);

  useEffect(() => {
    if (!listing.onChain || !connection) return;
    const activeConnection = connection;
    const targetListingId = listing.id;
    let cancelled = false;
    let inFlight = false;
    const loadChainStatus = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const state = await Promise.race([
            readListingOnChain(activeConnection, Fr.fromString(targetListingId)),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("wallet read timed out")), 150000)),
          ]);
        if (!cancelled) {
          setRevealClosesAt({ id: targetListingId, timestamp: state.revealDeadline });
          setChainStatus({
            id: targetListingId,
            line: `Chain status: ${state.status === BigInt(1) && Date.now() / 1000 >= Number(state.closeTimestamp) ? "close time passed, no bids accepted, waiting for close" : state.statusLabel}, closes ${new Date(Number(state.closeTimestamp) * 1000).toLocaleString()} (timestamp ${state.closeTimestamp})`,
            status: state.status,
              closeTimestamp: state.closeTimestamp,
          });
        }
      } catch (error) {
        if (!cancelled) {
          setChainStatus((previousStatus) => ({
            id: targetListingId,
            line: `Chain status unavailable: ${error instanceof Error ? error.message : "read failed"}`,
            status: previousStatus?.id === targetListingId ? previousStatus.status : null,
            closeTimestamp: previousStatus?.id === targetListingId ? previousStatus.closeTimestamp : null,
          }));
        }
      } finally {
        inFlight = false;
      }
    };
    void loadChainStatus();
    const refreshTimer = setInterval(() => void loadChainStatus(), 20000);
    return () => {
      cancelled = true;
      clearInterval(refreshTimer);
    };
  }, [connection, listing.id, listing.onChain]);

  async function handleConfirmClosing() {
    if (!connection) return;
    setConfirmError(null);
    setConfirmBusy(true);
    try {
      setConfirmTx(await confirmClosingOnChain(connection, listing.id));
    } catch (error) {
      setConfirmError(error instanceof Error ? error.message : "Confirm closing failed.");
    } finally {
      setConfirmBusy(false);
    }
  }

  async function handleClose() {
    if (!connection) return;
    setCloseError(null);
    setCloseBusy(true);
    try {
      setCloseTx(await closeAuctionOnChain(connection, listing.id));
    } catch (error) {
      setCloseError(error instanceof Error ? error.message : "Close failed.");
    } finally {
      setCloseBusy(false);
    }
  }

  async function handleFinalize() {
    if (!connection) return;
    setFinalizeError(null);
    setFinalizeBusy(true);
    try {
      setFinalizeTx(await finalizeSettlementOnChain(connection, listing.id));
    } catch (error) {
      setFinalizeError(error instanceof Error ? error.message : "Finalize failed.");
    } finally {
      setFinalizeBusy(false);
    }
  }

  async function handleCopyLink() {
    const link = buildShareLink(listing);
    try {
      await navigator.clipboard.writeText(link);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", link);
    }
  }

  const currentStatus = chainStatus?.id === listing.id ? chainStatus.status : null;
  const closePassed =
    chainStatus?.id === listing.id &&
    currentStatus === BigInt(1) &&
    chainStatus.closeTimestamp !== null &&
    Date.now() / 1000 >= Number(chainStatus.closeTimestamp);
  const revealTimeOver =
    currentStatus === BigInt(2) &&
    revealClosesAt?.id === listing.id &&
    revealClosesAt.timestamp !== null &&
    Date.now() / 1000 > Number(revealClosesAt.timestamp);

  useEffect(() => {
    if (!listing.onChain || !connection || currentStatus !== BigInt(3)) return;
    let cancelled = false;
    void readSettlementOnChain(connection, Fr.fromString(listing.id))
      .then((result) => {
        if (!cancelled) setSettlement({ id: listing.id, ...result });
      })
      .catch((error) => console.warn("settlement read failed", error));
    return () => {
      cancelled = true;
    };
  }, [connection, listing.id, listing.onChain, currentStatus]);

  const settled = settlement && settlement.id === listing.id ? settlement : null;

  const ownBid = settled && connection ? loadBidRecord(connection.address, listing.id) : null;
  const ownRevealed = settled && connection ? loadBidRevealed(connection.address, listing.id) : false;
  let ownLine: string | null = null;
  if (settled && ownBid !== null) {
    if (settled.hasWinner && BigInt(ownBid) === settled.winningAmount) {
      ownLine = "Your bid of " + ownBid + " won.";
    } else if (ownRevealed) {
      ownLine = "Your bid of " + ownBid + " did not win.";
    } else {
      ownLine = "You committed a bid on this listing but this browser has no record of revealing it. An unrevealed bid cannot win.";
    }
  }

  return (
    <div className="space-y-6">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs text-slate-500 hover:text-slate-300 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to catalog
      </button>

      {listing.imageUrls && listing.imageUrls.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {listing.imageUrls.map((url, index) => (
            <img
              key={index}
              src={url}
              alt={listing.title + " photo " + (index + 1)}
              className="w-full h-24 object-cover rounded-lg border border-slate-800"
            />
          ))}
        </div>
      )}

      <div className="space-y-3">
        <h1 className="text-2xl font-bold text-slate-100">{listing.title}</h1>
        <p className="text-sm text-slate-400 leading-relaxed">{listing.description}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-lg bg-slate-900/40 border border-slate-800">
          <p className="text-xs text-slate-500">Reserve price</p>
          <p className="text-base font-mono text-slate-100 mt-1">
            {formatCurrency(listing.reservePrice, listing.currency)}
          </p>
        </div>
        <div className="p-4 rounded-lg bg-slate-900/40 border border-slate-800">
          <p className="text-xs text-slate-500">Verification status</p>
          <p className="text-sm text-slate-200 mt-1">{listing.verifiedBy}</p>
        </div>
      </div>

      {listing.onChain ? (
        <div className="space-y-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4">
          <p className="text-xs leading-relaxed text-amber-100/90">
            This permissionless listing is not independently verified. Bids can be committed while it is open and manually revealed from the bidder&apos;s wallet after close. Claims are sent from the bidder wallet that committed the bid, using the private escrow held by that wallet.
          </p>
          <p className="text-[11px] leading-5 text-slate-400">
            The description shown here comes from this browser or the share link. It is not stored in the auction contract.
          </p>
          <p className="break-all font-mono text-[10px] text-slate-300">
            Listing id: <span className="select-all">{listing.id}</span>
          </p>
          <p className={"inline-block rounded-full border px-3 py-1 text-[11px] font-semibold " + (currentStatus === BigInt(1) && !closePassed ? "border-emerald-400 text-emerald-300" : "border-amber-400 text-amber-300")}>
            {currentStatus === BigInt(1) && !closePassed ? "OPEN for bids" : currentStatus === BigInt(1) ? "CLOSED to bids, reveals not started" : currentStatus === BigInt(2) ? (revealTimeOver ? "CLOSED to bids, reveal time over" : "CLOSED to bids, reveal stage") : currentStatus === BigInt(3) ? "CLOSED, settled" : "Still checking status"}
          </p>
          {chainStatus?.id === listing.id && (
            <p className="font-mono text-[11px] text-emerald-200/80">{chainStatus.line}</p>
          )}
          {connection && closePassed && (
            <div className="space-y-1">
              <button type="button" onClick={() => void handleClose()} disabled={closeBusy || closeTx !== null} className="w-full rounded-lg border border-slate-700 py-2 text-xs text-slate-100 disabled:opacity-50">
                {closeBusy ? "Submitting close..." : closeTx ? "Close submitted" : "Close auction"}
              </button>
              {closeBusy && <p className="text-[11px] leading-5 text-slate-400">Keep this tab open. This can take a few minutes.</p>}
              <p className="text-[11px] leading-5 text-slate-400">Anyone can close once the close time has passed. Reveal opens after the close transaction is mined.</p>
              {closeTx && <p className="break-all font-mono text-[10px] text-emerald-200/80">Close tx {closeTx}</p>}
              {closeError && <p className="break-words text-[11px] text-rose-300">{closeError}</p>}
            </div>
          )}
          {connection && revealTimeOver && (
            <div className="space-y-1">
              <button type="button" onClick={() => void handleFinalize()} disabled={finalizeBusy || finalizeTx !== null} className="w-full rounded-lg border border-slate-700 py-2 text-xs text-slate-100 disabled:opacity-50">
                {finalizeBusy ? "Submitting finalize..." : finalizeTx ? "Finalize submitted" : "Finalize settlement"}
              </button>
              {finalizeBusy && <p className="text-[11px] leading-5 text-slate-400">Keep this tab open. This can take a few minutes.</p>}
              <p className="text-[11px] leading-5 text-slate-400">Anyone can finalize once reveal time is over. This moves no funds. Claims open after it is mined.</p>
              {finalizeTx && <p className="break-all font-mono text-[10px] text-emerald-200/80">Finalize tx {finalizeTx}</p>}
              {finalizeError && <p className="break-words text-[11px] text-rose-300">{finalizeError}</p>}
            </div>
          )}
          {connection && !isOwnListing && (currentStatus === BigInt(1) || currentStatus === BigInt(2)) && (
            <OnChainBidPanel
              listing={listing}
              connection={connection}
              revealWindow={currentStatus === BigInt(2)}
              commitClosed={closePassed}
              revealTimeOver={revealTimeOver}
            />
          )}
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-[11px] text-slate-300 hover:border-slate-500 hover:text-slate-100 transition-colors"
            >
              {linkCopied ? "Link copied" : "Copy share link"}
            </button>
          {settled && (
            <div className="space-y-1 rounded border border-slate-700 bg-slate-950/60 p-3">
              <p className="text-xs font-medium text-slate-200">
                {settled.hasWinner
                  ? "Auction settled. Winning bid: " + settled.winningAmount.toString() + " " + listing.currency
                  : "Auction settled with no winner. No bid was revealed in time."}
              </p>
              {connection && isOwnListing && listing.category === "real-estate" && settled.hasWinner && (
                  <div className="space-y-1">
                    <button type="button" onClick={() => void handleConfirmClosing()} disabled={confirmBusy || confirmTx !== null} className="w-full rounded-lg bg-slate-100 py-2 text-sm font-medium text-slate-950 disabled:opacity-50">
                      {confirmBusy ? "Waiting for wallet..." : confirmTx ? "Closing confirmed" : "Confirm legal closing completed"}
                    </button>
                    {confirmBusy && <p className="text-[11px] leading-5 text-slate-400">Keep this tab open. This can take a few minutes.</p>}
                    <p className="text-[11px] leading-5 text-slate-400">Only the seller can confirm. This moves no funds. It unlocks the stake claim for the winner.</p>
                    {confirmTx && <p className="break-all font-mono text-[10px] text-emerald-200/80">Confirm tx {confirmTx}</p>}
                    {confirmError && <p className="break-words text-[11px] text-rose-300">{confirmError}</p>}
                  </div>
                )}
                {ownLine !== null && (
              <p className="text-[11px] text-slate-300">{ownLine}</p>
            )}
              {connection && !isOwnListing && (
                <ClaimPanel
                  connection={connection}
                  listingId={listing.id}
                  isRealEstate={listing.category === "real-estate"}
                  outcome={ownBid === null ? null : settled.hasWinner && BigInt(ownBid) === settled.winningAmount ? "won" : ownRevealed ? "lost" : "unrevealed"}
                />
              )}
            </div>
          )}
          {listing.transactionHash && (
            <p className="break-all font-mono text-[10px] text-emerald-200/70">Transaction {listing.transactionHash}</p>
          )}
        </div>
      ) : isOwnListing ? (
        <div className="p-4 rounded-lg bg-slate-950 border border-slate-800/80 flex items-start gap-3">
          <Ban className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
          <p className="text-xs text-slate-400 leading-relaxed">
            This listing belongs to your connected wallet, so bidding is disabled in this demo.
            The contract rejects bids from the listing&apos;s seller address; a second account is not blocked.
          </p>
        </div>
      ) : (
        <div className="p-4 rounded-lg bg-slate-950 border border-slate-800/80 flex items-start gap-3">
          <EyeOff className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
          <p className="text-xs text-slate-400 leading-relaxed">
            Once bidding opens, no other participant sees your wallet or your bid amount. You will
            not see theirs either. Everything unlocks together when the auction closes.
          </p>
        </div>
      )}

      {!listing.onChain && (
        <button
          onClick={onEnterBidding}
          className="w-full py-3 bg-slate-100 text-slate-950 text-sm font-medium rounded-lg hover:bg-white transition-all flex items-center justify-center gap-2"
        >
          <ShieldCheck className="h-4 w-4" />
          <span>{isOwnListing ? "Monitor auction" : "Enter private bidding"}</span>
        </button>
      )}
    </div>
  );
}
