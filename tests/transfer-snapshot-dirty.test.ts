/**
 * Static gate: every writer that moves cash without going through
 * `PUT /api/transactions` or `deleteTransactionsCascade` must still mark the
 * stored balance history stale.
 *
 * Why it matters: the Net Worth / Balance Over Time self-heal has a fast path
 * that rebuilds ONLY the accounts carrying a dirty marker and then records the
 * whole user as up to date. A writer that leaves no marker is silently skipped
 * whenever any other write did leave one, and its account's chart stays flat
 * until a manual rebuild. Transfers used to be such a writer.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) =>
  readFileSync(join(__dirname, "..", rel), "utf8").replace(/\r\n/g, "\n");

/** Body of an exported function, up to the next top-level declaration. */
function fnBody(src: string, name: string): string {
  const start = src.indexOf(`export async function ${name}(`);
  expect(start, `${name} not found`).toBeGreaterThan(-1);
  const rest = src.slice(start + 1);
  const next = rest.search(/\n(export )?(async )?function /);
  return next === -1 ? rest : rest.slice(0, next);
}

const STAMP = "stampSnapshotDirtyForTxIds(";

describe("transfer writers mark balance history stale", () => {
  const transfer = read("src/lib/transfer.ts");

  it.each(["createTransferPair", "createTransferPairViaSql"])(
    "%s stamps both legs after the write",
    (name) => {
      const body = fnBody(transfer, name);
      expect(body).toContain(`${STAMP}userId, [fromTransactionId, toTransactionId])`);
    },
  );

  it.each(["updateTransferPair", "updateTransferPairViaSql"])(
    "%s stamps the pre-edit AND the post-edit position",
    (name) => {
      const body = fnBody(transfer, name);
      const stamps = body.split(STAMP).length - 1;
      expect(stamps).toBe(2);
      // One before the write block, one after it.
      const write = body.search(/await (db\.transaction|withTx)\(/);
      expect(body.indexOf(STAMP)).toBeLessThan(write);
      expect(body.lastIndexOf(STAMP)).toBeGreaterThan(write);
    },
  );

  it.each([
    ["deleteTransferPair", ".delete(schema.transactions)"],
    ["deleteTransferPairViaSql", "DELETE FROM transactions"],
  ])("%s stamps before the rows are deleted", (name, deleteMarker) => {
    const body = fnBody(transfer, name);
    const stamp = body.indexOf(STAMP);
    expect(stamp).toBeGreaterThan(-1);
    expect(stamp).toBeLessThan(body.indexOf(deleteMarker));
  });
});

describe("other transaction deletes mark balance history stale", () => {
  it("undoing an upload batch stamps the linked transactions before deleting them", () => {
    const src = read("src/app/api/import/uploads/[batchId]/route.ts");
    const stamp = src.indexOf(`${STAMP}userId, linkedTransactionIds)`);
    expect(stamp).toBeGreaterThan(-1);
    expect(stamp).toBeLessThan(src.indexOf(".delete(schema.transactions)"));
  });

  it("the stdio bulk delete stamps before deleting", () => {
    const src = read("mcp-server/register-core-tools.ts");
    const del = src.indexOf("DELETE FROM transactions WHERE id IN (${placeholders})");
    expect(del).toBeGreaterThan(-1);
    const stamp = src.lastIndexOf(`${STAMP}userId, ids)`, del);
    expect(stamp).toBeGreaterThan(-1);
    expect(del - stamp).toBeLessThan(200);
  });

  it.each(["update_account", "update_date"])(
    "bulk %s stamps before and after the update",
    (action) => {
      const src = read("src/app/api/transactions/bulk/route.ts");
      const start = src.indexOf(`case "${action}":`);
      const block = src.slice(start, src.indexOf("break;", start));
      expect(block.split(STAMP).length - 1).toBe(2);
      const update = block.indexOf(".update(transactions)");
      expect(block.indexOf(STAMP)).toBeLessThan(update);
      expect(block.lastIndexOf(STAMP)).toBeGreaterThan(update);
    },
  );

  it("a backup restore invalidates all stored history", () => {
    const src = read("src/app/api/data/import/route.ts");
    expect(src).toContain("await markAllSnapshotsStale(userId)");
  });
});
