/**
 * The size a backup can have and still be restored, and what gives way when an
 * account holds more. Shared by the export and the restore: a file the restore
 * would refuse is not a backup.
 */

export const MAX_BACKUP_BYTES = 20 * 1024 * 1024; // 20 MB

/** What the restore request adds around the file's data. */
const WRAPPER_BYTES = 4 * 1024;

/** Left out first to last. Pictures and saved results: nice to have back, but
 *  no money figure depends on them. */
export const OPTIONAL_SECTIONS = ["payeeLogos", "forecastSnapshots", "accountLogos"] as const;

const sizeOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");

/**
 * Remove optional sections, in place, until the file can be restored. Returns
 * the ones removed. Nothing is removed when that wouldn't be enough: the file is
 * then complete, for an install with a higher limit.
 */
export function fitToLimit(data: Record<string, unknown>, limit = MAX_BACKUP_BYTES): string[] {
  let total = WRAPPER_BYTES;
  const sizes = new Map<string, number>();
  for (const [key, value] of Object.entries(data)) {
    const size = sizeOf(value) + key.length + 4;
    sizes.set(key, size);
    total += size;
  }
  const optional = OPTIONAL_SECTIONS.filter((key) => Array.isArray(data[key]) && (data[key] as unknown[]).length > 0);
  const smallest = total - optional.reduce((sum, key) => sum + (sizes.get(key) ?? 0), 0);
  if (total <= limit || smallest > limit) return [];
  const removed: string[] = [];
  for (const key of optional) {
    if (total <= limit) break;
    total -= sizes.get(key) ?? 0;
    delete data[key];
    removed.push(key);
  }
  return removed;
}
