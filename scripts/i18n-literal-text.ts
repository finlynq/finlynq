/**
 * Finds user-visible English left in a .tsx file (docs/localization.md):
 * JSX text with letters, and string literals passed to the props people read
 * (placeholder, title, aria-label, alt, label, description, emptyMessage,
 * searchPlaceholder, tooltip). Used by tests/i18n-literal-text.test.ts on the
 * files listed in scripts/i18n-converted-files.ts, so a translated file can't
 * quietly regain hardcoded English.
 *
 * Not flagged: brand and product names, codes in capitals (CSV, MCP, USD),
 * punctuation and symbols, and anything on a line (or the line after a
 * comment) marked `i18n-ignore`.
 */

import ts from "typescript";

const READ_PROPS = new Set([
  "placeholder",
  "title",
  "aria-label",
  "alt",
  "label",
  "description",
  "emptyMessage",
  "searchPlaceholder",
  "tooltip",
]);

/** Words that stay as they are in every language. */
const KEEP = new Set([
  "Finlynq", "SimpleFIN", "Claude", "ChatGPT", "Cursor", "Gemini", "Grok", "GitHub", "Ko-fi",
  "Yahoo", "CoinGecko", "Google", "OAuth", "Wealthfolio", "IBKR", "Money Pro", "WealthPosition",
  "Geist", "Inter", "IBM Plex Sans", "Atkinson Hyperlegible",
]);

export interface LiteralText {
  line: number;
  text: string;
}

function isKept(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (!/[A-Za-z]{2,}/.test(t)) return true; // symbols, numbers, single letters
  if (KEEP.has(t)) return true;
  // Codes and acronyms: "CSV", "USD", "MCP", "API", "2FA", "OFX/QFX".
  if (/^[A-Z0-9 .,:;/+&_\-()%#·|]+$/.test(t)) return true;
  return false;
}

export function findLiteralText(source: string, fileName = "file.tsx"): LiteralText[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = source.split("\n");
  const ignored = (line: number) =>
    /i18n-ignore/.test(lines[line] ?? "") || /i18n-ignore/.test(lines[line - 1] ?? "");
  const out: LiteralText[] = [];

  const report = (node: ts.Node, text: string) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (ignored(line) || isKept(text)) return;
    out.push({ line: line + 1, text: text.trim().replace(/\s+/g, " ") });
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      report(node, node.text);
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sf);
      if (READ_PROPS.has(name)) {
        const init = node.initializer;
        if (ts.isStringLiteral(init)) report(init, init.text);
        else if (ts.isJsxExpression(init) && init.expression && ts.isStringLiteral(init.expression)) {
          report(init.expression, init.expression.text);
        } else if (ts.isJsxExpression(init) && init.expression && ts.isNoSubstitutionTemplateLiteral(init.expression)) {
          report(init.expression, init.expression.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}
