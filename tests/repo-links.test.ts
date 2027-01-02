/**
 * Every link from the site, the docs or the MCP server to a file in our own
 * repository must point at a file that exists. The repository root is the app
 * itself, so a path that starts with `pf-app/` is always dead.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..");
const SOURCES = ["src", "messages", "docs", "mcp-server", "README.md"];
const LINK = /github\.com\/finlynq\/finlynq\/(?:blob|tree)\/main\/([A-Za-z0-9_./()[\]-]+)/g;

function textFiles(path: string): string[] {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const full = join(path, entry.name);
    if (entry.isDirectory()) return textFiles(full);
    return /\.(tsx?|json|md)$/.test(entry.name) ? [full] : [];
  });
}

describe("links to our own repository", () => {
  const links = SOURCES.flatMap((source) => textFiles(join(ROOT, source))).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(LINK)].map((match) => ({
      file: file.slice(ROOT.length + 1),
      // Drop punctuation that ends the sentence or the markdown link.
      target: match[1].replace(/[).,/]+$/, ""),
    })),
  );

  it("finds the links", () => {
    expect(links.length).toBeGreaterThan(3);
  });

  it("all point at a file that exists", () => {
    expect(links.filter((link) => !existsSync(join(ROOT, link.target)))).toEqual([]);
  });
});
