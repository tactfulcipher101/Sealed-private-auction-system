export function explainBidError(error: unknown, fallbackMessage: string): string {
  const rawMessage = error instanceof Error ? error.message : fallbackMessage;
  if (!/failed to get a note/i.test(rawMessage)) return rawMessage;
  console.warn("bid note not found", error);
  return "No bid found for this account.";
}
