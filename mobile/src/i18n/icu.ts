/**
 * A small ICU MessageFormat renderer: the subset the catalogs use.
 *
 *   {name}                                   a value
 *   {count, plural, =0 {…} one {# item} other {# items}}
 *   {kind, select, expense {…} income {…} other {…}}
 *   '' for an apostrophe, '{…}' for literal braces (ICU quoting)
 *
 * The web uses next-intl for the same syntax; the catalog test (web's
 * `catalog-check.ts`) parses every phone message with the web's parser, so a
 * message that works here is valid ICU there too. Numbers placed by `{n}` or
 * `#` go through the caller's `formatNumber` (Western digits, the language's
 * grouping; English prints them as before: `String(n)`).
 */

import { pluralCategory } from "./plural";

type Node =
  | { t: "text"; v: string }
  | { t: "arg"; name: string }
  | { t: "hash" }
  | { t: "plural"; name: string; branches: Record<string, Node[]> }
  | { t: "select"; name: string; branches: Record<string, Node[]> };

const cache = new Map<string, Node[]>();

function parse(message: string): Node[] {
  const hit = cache.get(message);
  if (hit) return hit;
  let pos = 0;

  function parseNodes(inPlural: boolean, untilBrace: boolean): Node[] {
    const out: Node[] = [];
    let text = "";
    const flush = () => {
      if (text) out.push({ t: "text", v: text });
      text = "";
    };
    while (pos < message.length) {
      const ch = message[pos];
      if (ch === "'") {
        // '' → ', '{…}' → literal text (ICU quoting); a lone ' is literal.
        if (message[pos + 1] === "'") {
          text += "'";
          pos += 2;
          continue;
        }
        const next = message[pos + 1];
        if (next === "{" || next === "}" || (inPlural && next === "#")) {
          const end = message.indexOf("'", pos + 1);
          text += message.slice(pos + 1, end === -1 ? undefined : end);
          pos = end === -1 ? message.length : end + 1;
          continue;
        }
        text += ch;
        pos++;
        continue;
      }
      if (ch === "}" && untilBrace) break;
      if (ch === "#" && inPlural) {
        flush();
        out.push({ t: "hash" });
        pos++;
        continue;
      }
      if (ch === "{") {
        flush();
        out.push(parseArg());
        continue;
      }
      text += ch;
      pos++;
    }
    flush();
    return out;
  }

  function readUntil(stops: string): string {
    const start = pos;
    while (pos < message.length && !stops.includes(message[pos])) pos++;
    return message.slice(start, pos).trim();
  }

  function parseArg(): Node {
    pos++; // {
    const name = readUntil(",}");
    if (message[pos] === "}") {
      pos++;
      return { t: "arg", name };
    }
    pos++; // ,
    const kind = readUntil(",}");
    if (message[pos] === "}") {
      // {n, number} and similar: render as the value.
      pos++;
      return { t: "arg", name };
    }
    pos++; // ,
    const branches: Record<string, Node[]> = {};
    for (;;) {
      while (pos < message.length && /\s/.test(message[pos])) pos++;
      if (message[pos] === "}" || pos >= message.length) break;
      const key = readUntil("{");
      pos++; // {
      branches[key] = parseNodes(kind === "plural", true);
      pos++; // }
    }
    pos++; // closing }
    return kind === "plural" ? { t: "plural", name, branches } : { t: "select", name, branches };
  }

  const nodes = parseNodes(false, false);
  cache.set(message, nodes);
  return nodes;
}

export type MessageValues = Record<string, string | number | null | undefined>;

export function renderMessage(
  message: string,
  values: MessageValues | undefined,
  locale: string,
  formatNumber: (n: number) => string,
): string {
  function render(nodes: Node[], hash: number | null): string {
    let out = "";
    for (const node of nodes) {
      switch (node.t) {
        case "text":
          out += node.v;
          break;
        case "hash":
          out += hash == null ? "#" : formatNumber(hash);
          break;
        case "arg": {
          const v = values?.[node.name];
          out += typeof v === "number" ? formatNumber(v) : v == null ? `{${node.name}}` : v;
          break;
        }
        case "plural": {
          const n = Number(values?.[node.name] ?? 0);
          const exact = node.branches[`=${n}`];
          const branch = exact ?? node.branches[pluralCategory(locale, n)] ?? node.branches.other ?? [];
          out += render(branch, n);
          break;
        }
        case "select": {
          const key = String(values?.[node.name] ?? "other");
          out += render(node.branches[key] ?? node.branches.other ?? [], hash);
          break;
        }
      }
    }
    return out;
  }
  return render(parse(message), null);
}
