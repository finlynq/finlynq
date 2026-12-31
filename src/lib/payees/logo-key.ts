/**
 * How a payee name is matched to its icon: case and spacing do not matter.
 * Client-safe twin of the normalization inside `nameLookup` (which keys the
 * stored row); `tests/payee-logos.test.ts` pins that the two agree.
 */
export function payeeLogoKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}
