/**
 * Catalog consistency checks for `messages/*.json` (docs/localization.md).
 * Shared by `npm run i18n:check` (scripts/i18n-check.ts) and
 * tests/i18n-catalogs.test.ts, so CI and a local run agree.
 *
 * For every locale file against `messages/en.json`:
 *   - no extra key, every leaf a string;
 *   - each message parses as ICU MessageFormat;
 *   - each message uses the same arguments ({count}, {name}, ...) as English,
 *     and the same rich-text tags (<b>, <a>, ...; a line break may be dropped);
 *   - no apostrophe right before a tag (ICU reads '< as a quote and prints the
 *     tag as text: write l’<b> with a typographic apostrophe);
 *   - a plural keeps an `other` branch (every language needs it), and in a
 *     translation carries every plural form the language has (CLDR, read
 *     from `Intl.PluralRules`: Russian one/few/many/other, Arabic six).
 *
 * A key missing from a translation is a WARNING, not an error: the app shows
 * the English text for it (src/i18n/messages.ts merges every catalog over
 * English), so adding a phrase to en.json never needs every language at once.
 * Everything else is an error.
 */

export type Catalog = { [key: string]: string | Catalog };

export interface CatalogProblem {
  locale: string;
  key: string;
  problem: string;
  /** "warning" = a missing translation (shown in English); "error" fails the gate. */
  severity: "error" | "warning";
}

/** The CLDR cardinal plural forms of a language ("ru" → one, few, many, other). */
export function pluralForms(locale: string): string[] {
  try {
    return new Intl.PluralRules(locale).resolvedOptions().pluralCategories as string[];
  } catch {
    return ["other"];
  }
}

/** Flatten nested keys: { a: { b: "x" } } → { "a.b": "x" }. */
export function flattenCatalog(tree: Catalog, prefix = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const [ik, iv] of flattenCatalog(v as Catalog, key)) out.set(ik, iv);
    } else {
      out.set(key, v);
    }
  }
  return out;
}

interface ParsedMessage {
  args: Set<string>;
  plurals: { arg: string; branches: string[]; ordinal?: boolean }[];
}

/**
 * A small ICU MessageFormat reader: enough to list argument names and plural
 * branches, and to fail on unbalanced braces. Apostrophe quoting ('{') is
 * honoured the way ICU does it.
 */
export function parseIcu(message: string): ParsedMessage {
  const args = new Set<string>();
  const plurals: ParsedMessage["plurals"] = [];
  let i = 0;

  function skipWs() {
    while (i < message.length && /\s/.test(message[i])) i++;
  }

  // Reads literal text until the closing "}" of the enclosing sub-message.
  function readMessage(depth: number): void {
    while (i < message.length) {
      const c = message[i];
      if (c === "'" && message[i + 1] === "'") {
        i += 2;
      } else if (c === "'" && (message[i + 1] === "{" || message[i + 1] === "}")) {
        const end = message.indexOf("'", i + 1);
        if (end === -1) throw new Error("unterminated quote");
        i = end + 1;
      } else if (c === "{") {
        i++;
        readArgument();
      } else if (c === "}") {
        if (depth === 0) throw new Error("unbalanced }");
        return;
      } else {
        i++;
      }
    }
    if (depth > 0) throw new Error("unbalanced {");
  }

  function readIdent(): string {
    skipWs();
    const start = i;
    while (i < message.length && /[\w-]/.test(message[i])) i++;
    return message.slice(start, i);
  }

  function readArgument(): void {
    const name = readIdent();
    if (!name) throw new Error("empty argument");
    args.add(name);
    skipWs();
    if (message[i] === "}") {
      i++;
      return;
    }
    if (message[i] !== ",") throw new Error(`bad argument {${name}`);
    i++;
    const type = readIdent();
    skipWs();
    if (type === "plural" || type === "select" || type === "selectordinal") {
      if (message[i] !== ",") throw new Error(`${type} without branches`);
      i++;
      const branches: string[] = [];
      for (;;) {
        skipWs();
        if (message[i] === "}") {
          i++;
          break;
        }
        const start = i;
        while (i < message.length && !/[\s{]/.test(message[i])) i++;
        const key = message.slice(start, i);
        if (!key) throw new Error("empty branch key");
        if (key.startsWith("offset:")) continue;
        skipWs();
        if (message[i] !== "{") throw new Error(`branch ${key} has no message`);
        i++;
        readMessage(1);
        if (message[i] !== "}") throw new Error("unbalanced {");
        i++;
        branches.push(key);
      }
      if (type !== "select") plurals.push({ arg: name, branches, ...(type === "selectordinal" ? { ordinal: true } : {}) });
      return;
    }
    // number / date / time with an optional style: skip to the closing brace.
    const end = message.indexOf("}", i);
    if (end === -1) throw new Error(`unclosed {${name}`);
    i = end + 1;
  }

  readMessage(0);
  return { args, plurals };
}

/** Rich-text tags of a message, sorted; a line break is optional. Throws on an unclosed tag. */
export function richTags(message: string): string[] {
  const open: string[] = [];
  const seen: string[] = [];
  for (const [, close, name] of message.matchAll(/<(\/?)([a-zA-Z][\w-]*)>/g)) {
    if (!close) {
      open.push(name);
      if (name !== "br") seen.push(name);
    } else if (open.pop() !== name) {
      throw new Error(`</${name}> closes nothing`);
    }
  }
  if (open.length) throw new Error(`<${open[0]}> is not closed`);
  return seen.sort();
}

export function checkCatalog(locale: string, catalog: Catalog, source: Catalog): CatalogProblem[] {
  const problems: CatalogProblem[] = [];
  const src = flattenCatalog(source);
  const cur = flattenCatalog(catalog);
  const forms = pluralForms(locale);

  for (const key of src.keys()) {
    if (!cur.has(key)) problems.push({ locale, key, problem: "missing", severity: "warning" });
  }
  for (const [key, value] of cur) {
    if (!src.has(key)) {
      problems.push({ locale, key, problem: "extra key (not in en.json)", severity: "error" });
      continue;
    }
    if (typeof value !== "string") {
      problems.push({ locale, key, problem: "not a string", severity: "error" });
      continue;
    }
    let parsed: ParsedMessage;
    try {
      parsed = parseIcu(value);
    } catch (err) {
      problems.push({ locale, key, problem: `ICU syntax: ${(err as Error).message}`, severity: "error" });
      continue;
    }
    let tags: string[] = [];
    try {
      tags = richTags(value);
      if (/(^|[^'])'<\/?[a-zA-Z]/.test(value)) throw new Error("apostrophe right before a tag (use ’)");
    } catch (err) {
      problems.push({ locale, key, problem: `tags: ${(err as Error).message}`, severity: "error" });
    }
    for (const p of parsed.plurals) {
      if (!p.branches.includes("other")) {
        problems.push({ locale, key, problem: `plural {${p.arg}} has no "other" branch`, severity: "error" });
      } else if (locale !== "en" && !p.ordinal) {
        const lacking = forms.filter((f) => !p.branches.includes(f));
        if (lacking.length) {
          problems.push({ locale, key, problem: `plural {${p.arg}} lacks ${lacking.join(", ")}`, severity: "error" });
        }
      }
    }
    const english = src.get(key);
    if (locale !== "en" && typeof english === "string") {
      let srcArgs: Set<string>;
      try {
        srcArgs = parseIcu(english).args;
      } catch {
        continue; // reported on en.json itself
      }
      const missing = [...srcArgs].filter((a) => !parsed.args.has(a));
      const extra = [...parsed.args].filter((a) => !srcArgs.has(a));
      if (missing.length) problems.push({ locale, key, problem: `drops {${missing.join("}, {")}}`, severity: "error" });
      if (extra.length) problems.push({ locale, key, problem: `adds {${extra.join("}, {")}}`, severity: "error" });
      const want = richTags(english).join(" ");
      if (tags.join(" ") !== want && !parsed.plurals.length) {
        problems.push({ locale, key, problem: `tags are [${tags.join(" ")}], English has [${want}]`, severity: "error" });
      }
    }
  }
  return problems;
}
