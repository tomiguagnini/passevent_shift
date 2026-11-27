export function amountAtRate(amountCents: number, rateBps: number): number {
  return Number((BigInt(amountCents) * BigInt(rateBps) + 5_000n) / 10_000n);
}
