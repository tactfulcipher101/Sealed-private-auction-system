const STORAGE_PREFIX = "sealed-bids-v1:";

function storageKey(accountAddress: string): string {
  return STORAGE_PREFIX + accountAddress.toLowerCase();
}

function readRecords(accountAddress: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(storageKey(accountAddress));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// Own bid amount only. Never store salts, bid boxes or the auction secret here.
export function saveBidRecord(accountAddress: string | null | undefined, listingId: string, amount: string): void {
  if (!accountAddress) return;
  try {
    const records = readRecords(accountAddress);
    records[listingId.toLowerCase()] = amount;
    window.localStorage.setItem(storageKey(accountAddress), JSON.stringify(records));
  } catch {
    // Storage blocked or full: the bid still exists on chain, it just is not remembered here.
  }
}

export function loadBidRecord(accountAddress: string | null | undefined, listingId: string): string | null {
  if (!accountAddress) return null;
  const value = readRecords(accountAddress)[listingId.toLowerCase()];
  return typeof value === "string" && /^[0-9]{1,39}$/.test(value) ? value : null;
}

const REVEALED_PREFIX = "sealed-revealed-v1:";

function revealedKey(accountAddress: string): string {
  return REVEALED_PREFIX + accountAddress.toLowerCase();
}

function readRevealed(accountAddress: string): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(revealedKey(accountAddress));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

// Flag only: this browser saw its own reveal succeed. No amounts, salts or secrets.
export function markBidRevealed(accountAddress: string | null | undefined, listingId: string): void {
  if (!accountAddress) return;
  try {
    const flags = readRevealed(accountAddress);
    flags[listingId.toLowerCase()] = true;
    window.localStorage.setItem(revealedKey(accountAddress), JSON.stringify(flags));
  } catch {
    // Storage blocked or full: the reveal still happened on chain.
  }
}

export function loadBidRevealed(accountAddress: string | null | undefined, listingId: string): boolean {
  if (!accountAddress) return false;
  return readRevealed(accountAddress)[listingId.toLowerCase()] === true;
}

const CLAIMED_PREFIX = "sealed-claimed-v1:";

function claimedKey(accountAddress: string, listingId: string): string {
  return CLAIMED_PREFIX + accountAddress.toLowerCase() + ":" + listingId.toLowerCase();
}

// Flag only: this browser saw the bid claim succeed, or the contract said it already had.
export function markBidClaimed(accountAddress: string | null | undefined, listingId: string): void {
  if (!accountAddress) return;
  try {
    window.localStorage.setItem(claimedKey(accountAddress, listingId), "1");
  } catch {
    // Storage blocked: the claim still happened on chain.
  }
}

export function loadBidClaimed(accountAddress: string | null | undefined, listingId: string): boolean {
  if (!accountAddress) return false;
  try {
    return window.localStorage.getItem(claimedKey(accountAddress, listingId)) === "1";
  } catch {
    return false;
  }
}

const COMMITMENT_PREFIX = "sealed-commitment-v1:";

function commitmentKey(accountAddress: string, listingId: string): string {
  return COMMITMENT_PREFIX + accountAddress.toLowerCase() + ":" + listingId.toLowerCase();
}

// The commitment hash is already public on chain. The salt is never stored.
export function saveCommitmentHash(accountAddress: string | null | undefined, listingId: string, commitmentHash: string): void {
  if (!accountAddress) return;
  try {
    window.localStorage.setItem(commitmentKey(accountAddress, listingId), commitmentHash);
  } catch {
    // Storage blocked: claim status falls back to the claim button.
  }
}

export function loadCommitmentHash(accountAddress: string | null | undefined, listingId: string): string | null {
  if (!accountAddress) return null;
  try {
    return window.localStorage.getItem(commitmentKey(accountAddress, listingId));
  } catch {
    return null;
  }
}
