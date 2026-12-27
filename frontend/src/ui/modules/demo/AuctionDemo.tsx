"use client";

import { useEffect, useRef, useState } from "react";
import { Gavel, Tags, LogOut } from "lucide-react";
import { demoListings, type Listing, type SimulatedBid } from "@/lib/demoData";
import { WalletConnect } from "./WalletConnect";
import { QuickStart } from "./QuickStart";
import { ListingCatalog } from "./ListingCatalog";
import { ListingDetail } from "./ListingDetail";
import { BidCommitForm } from "./BidCommitForm";
import { LiveAuctionRoom } from "./LiveAuctionRoom";
import { SettlementReveal } from "./SettlementReveal";
import { SellAssetForm } from "./SellAssetForm";
import { ConfirmClosingPanel } from "./ConfirmClosingPanel";
import { FaucetPanel } from "./FaucetPanel";
import { SettlementStepsPanel } from "./SettlementStepsPanel";
import { loadOnChainListings, loadListingByIdOnChain } from "@/lib/sealedAuction";
import { parseShareLink } from "@/lib/shareLink";
import { useWalletSession } from "@/ui/layout/WalletSessionProvider";
import { loadSavedListings, saveListing } from "@/lib/listingStore";

type DemoStep = "catalog" | "sell" | "listing" | "bidding" | "live" | "settled";

export function AuctionDemo() {
  const { connection, setConnection } = useWalletSession();
  const [step, setStep] = useState<DemoStep>("catalog");
  const [listings, setListings] = useState<Listing[]>(demoListings);
  const [selectedListing, setSelectedListing] = useState<Listing | null>(null);
  const [userBid, setUserBid] = useState<SimulatedBid | null>(null);
  const [finalBids, setFinalBids] = useState<SimulatedBid[]>([]);
  const [justListedId, setJustListedId] = useState<string | null>(null);
  const [loaderNote, setLoaderNote] = useState<string | null>(null);
  const [sharedStatus, setSharedStatus] = useState<string | null>(null);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [pendingShareTitle, setPendingShareTitle] = useState<string | null>(null);

  function handleSelectListing(listing: Listing) {
    setSelectedListing(listing);
    setStep("listing");
  }

  function handleListingCreated(listing: Listing) {
    setListings((current) => [listing, ...current]);
    if (connection) saveListing(connection.address, listing);
    setJustListedId(listing.id);
    setStep("catalog");
  }

  function handleBidCommitted(bid: SimulatedBid) {
    setUserBid(bid);
    setStep("live");
  }

  function handleAuctionClosed(allBids: SimulatedBid[]) {
    setFinalBids(allBids);
    setStep("settled");
  }

  function handleRestart() {
    setSelectedListing(null);
    setUserBid(null);
    setFinalBids([]);
    setJustListedId(null);
    setStep("catalog");
  }

  async function handleSwitchWallet() {
    await connection?.disconnect();
    setConnection(null);
    setListings(demoListings);
    setSelectedListing(null);
    setUserBid(null);
    setFinalBids([]);
    setStep("catalog");
  }

  useEffect(() => {
      if (!connection) return;
      const activeConnection = connection;
      let cancelled = false;
      let inFlight = false;
      const refreshListings = () => {
      if (inFlight) return;
      inFlight = true;
      void loadOnChainListings(activeConnection)
        .then((result) => {
          if (cancelled) return;
          setListings((current) => {
            const knownIds = new Set(current.map((entry) => entry.id));
            return [...result.listings.filter((entry) => !knownIds.has(entry.id)), ...current];
          });
          setLoaderNote(result.skipped.length > 0 ? "Could not read on-chain listing: " + result.skipped.join("; ") : null);
        })
        .catch((error: unknown) => {
          if (!cancelled) setLoaderNote("Could not load on-chain listings: " + (error instanceof Error ? error.message : "read failed"));
        })
        .finally(() => {
          inFlight = false;
        });
      };
      refreshListings();
      const refreshTimer = setInterval(refreshListings, 20000);
      return () => {
        cancelled = true;
        clearInterval(refreshTimer);
      };
    }, [connection]);

  useEffect(() => {
    if (!connection) return;
    const saved = loadSavedListings(connection.address);
    if (saved.length === 0) return;
    setListings((current) => {
      const knownIds = new Set(current.map((entry) => entry.id));
      return [...saved.filter((entry) => !knownIds.has(entry.id)), ...current];
    });
  }, [connection]);

  useEffect(() => {
    const pending = parseShareLink();
    if (pending) setPendingShareTitle(pending.meta.title);
  }, []);

  const sharedLinkHandled = useRef(false);
  useEffect(() => {
    if (!connection || sharedLinkHandled.current) return;
    sharedLinkHandled.current = true;
    const shared = parseShareLink();
    if (!shared) return;
    const activeConnection = connection;
    setSharedStatus("Opening shared listing...");
    void loadListingByIdOnChain(activeConnection, shared.id, shared.meta)
      .then((loaded) => {
        const sameId = (entry: Listing) => entry.id.toLowerCase() === loaded.id.toLowerCase();
        const saved = loadSavedListings(activeConnection.address).find(sameId);
        const chosen = saved ?? loaded;
        setListings((current) => (current.some(sameId) ? current : [chosen, ...current]));
        setSelectedListing(chosen);
          setSharedStatus(null);
        setStep("listing");
      })
      .catch((error: unknown) => {
        setSharedStatus(null);
          setSharedError("Could not open the shared listing: " + (error instanceof Error ? error.message : "read failed"));
      });
  }, [connection]);

  const isOwnListing = selectedListing?.sellerWalletAddress === connection?.address;

  if (!connection) {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
        {pendingShareTitle && (
            <p className="mb-6 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3 text-xs leading-5 text-emerald-100/90">
              You opened a link to the listing &quot;{pendingShareTitle}&quot;. Use quick start or your own wallet and it will open automatically.
            </p>
          )}
          <QuickStart onConnected={setConnection} />
          <h2 className="mb-3 text-sm font-semibold text-slate-200">Use my wallet</h2>
          <WalletConnect onConnected={setConnection} />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto px-4 sm:px-6 py-10 sm:py-16">
      <div className="flex items-center justify-between mb-8 text-xs text-slate-500">
        <span className="font-mono">Aztec account {connection.address}</span>
        <button
          onClick={handleSwitchWallet}
          className="inline-flex items-center gap-1.5 hover:text-slate-300 transition-colors"
        >
          <LogOut className="h-3 w-3" /> Switch wallet
        </button>
      </div>

      <p className="mb-8 rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-xs leading-5 text-amber-100/80">
        Wallet connected. Listings on a newly deployed contract are permissionless and unverified. Bid reveal is manual from the bidder wallet; claims are sent from the bidder wallet.
      </p>

      {sharedStatus && (
          <p className="mb-8 text-xs leading-5 text-emerald-200/80">{sharedStatus}</p>
        )}

        {sharedError && (
          <p className="mb-8 text-xs leading-5 text-rose-300">{sharedError}</p>
        )}

        {loaderNote && (
        <p className="mb-8 text-xs leading-5 text-amber-200/80">{loaderNote}</p>
      )}

      {(step === "catalog" || step === "sell") && (
        <div className="flex gap-2 mb-8 p-1 rounded-lg bg-slate-900/60 border border-slate-800 w-fit mx-auto">
          <button
            onClick={() => setStep("catalog")}
            className={
              "flex items-center gap-2 px-4 py-2 rounded-md text-xs font-medium transition-all " +
              (step === "catalog" ? "bg-slate-100 text-slate-950" : "text-slate-400 hover:text-slate-200")
            }
          >
            <Gavel className="h-3.5 w-3.5" /> Browse & bid
          </button>
          <button
            onClick={() => setStep("sell")}
            className={
              "flex items-center gap-2 px-4 py-2 rounded-md text-xs font-medium transition-all " +
              (step === "sell" ? "bg-slate-100 text-slate-950" : "text-slate-400 hover:text-slate-200")
            }
          >
            <Tags className="h-3.5 w-3.5" /> List an asset
          </button>
        </div>
      )}

      {step === "catalog" && <FaucetPanel connection={connection} />}

      {step === "catalog" && (
        <ListingCatalog
          listings={listings}
          onSelectListing={handleSelectListing}
          highlightId={justListedId}
        />
      )}

      {step === "catalog" && <ConfirmClosingPanel connection={connection} />}

      {step === "catalog" && <SettlementStepsPanel connection={connection} />}

      {step === "sell" && (
        <SellAssetForm
          connection={connection}
          onListingCreated={handleListingCreated}
          onCancel={() => setStep("catalog")}
        />
      )}

      {step === "listing" && selectedListing && (
        <ListingDetail
          listing={selectedListing}
          isOwnListing={isOwnListing}
          connection={connection}
          onEnterBidding={() => setStep(isOwnListing ? "live" : "bidding")}
          onBack={() => setStep("catalog")}
        />
      )}

      {step === "bidding" && selectedListing && (
        <BidCommitForm
          listing={selectedListing}
          onBidCommitted={handleBidCommitted}
          onCancel={() => setStep("listing")}
        />
      )}

      {step === "live" && selectedListing && (userBid || isOwnListing) && (
        <LiveAuctionRoom
          listing={selectedListing}
          userBid={userBid}
          onAuctionClosed={handleAuctionClosed}
        />
      )}

      {step === "settled" && selectedListing && (
        <SettlementReveal
          listing={selectedListing}
          bids={finalBids}
          isSeller={isOwnListing}
          onRestart={handleRestart}
        />
      )}
    </div>
  );
}
