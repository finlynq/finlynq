// COPY of the web's catalog check (pf-app src/lib/i18n/catalog-check.ts at dev 095ab33),
// compiled to plain JS with esbuild so node scripts and jest can both run it.
// The web's i18n code is not on mobile-dev; keep this in step by recompiling:
//   cd pf-app && npx esbuild src/lib/i18n/catalog-check.ts --format=cjs --target=node18
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var catalog_check_exports = {};
__export(catalog_check_exports, {
  checkCatalog: () => checkCatalog,
  flattenCatalog: () => flattenCatalog,
  parseIcu: () => parseIcu,
  pluralForms: () => pluralForms
});
module.exports = __toCommonJS(catalog_check_exports);
function pluralForms(locale) {
  try {
    return new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  } catch {
    return ["other"];
  }
}
function flattenCatalog(tree, prefix = "") {
  const out = /* @__PURE__ */ new Map();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const [ik, iv] of flattenCatalog(v, key)) out.set(ik, iv);
    } else {
      out.set(key, v);
    }
  }
  return out;
}
function parseIcu(message) {
  const args = /* @__PURE__ */ new Set();
  const plurals = [];
  let i = 0;
  function skipWs() {
    while (i < message.length && /\s/.test(message[i])) i++;
  }
  function readMessage(depth) {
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
  function readIdent() {
    skipWs();
    const start = i;
    while (i < message.length && /[\w-]/.test(message[i])) i++;
    return message.slice(start, i);
  }
  function readArgument() {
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
      const branches = [];
      for (; ; ) {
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
      if (type !== "select") plurals.push({ arg: name, branches, ...type === "selectordinal" ? { ordinal: true } : {} });
      return;
    }
    const end = message.indexOf("}", i);
    if (end === -1) throw new Error(`unclosed {${name}`);
    i = end + 1;
  }
  readMessage(0);
  return { args, plurals };
}
function checkCatalog(locale, catalog, source) {
  const problems = [];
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
    let parsed;
    try {
      parsed = parseIcu(value);
    } catch (err) {
      problems.push({ locale, key, problem: `ICU syntax: ${err.message}`, severity: "error" });
      continue;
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
      let srcArgs;
      try {
        srcArgs = parseIcu(english).args;
      } catch {
        continue;
      }
      const missing = [...srcArgs].filter((a) => !parsed.args.has(a));
      const extra = [...parsed.args].filter((a) => !srcArgs.has(a));
      if (missing.length) problems.push({ locale, key, problem: `drops {${missing.join("}, {")}}`, severity: "error" });
      if (extra.length) problems.push({ locale, key, problem: `adds {${extra.join("}, {")}}`, severity: "error" });
    }
  }
  return problems;
}
