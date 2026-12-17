// Fills phone catalog keys that are still missing with the web's translation,
// wherever the phone's English is word for word a web English string (and the
// placeholders match). Never overwrites a phone translation.
//   node scripts/i18n/web-reuse.js <path to a pf-app checkout on dev> [--write]
const fs = require("fs");
const path = require("path");

const webRoot = process.argv[2];
if (!webRoot || !fs.existsSync(path.join(webRoot, "messages", "en.json"))) {
  console.error("usage: node scripts/i18n/web-reuse.js <pf-app checkout> [--write]");
  process.exit(2);
}
const write = process.argv.includes("--write");
const MESSAGES = path.join(__dirname, "..", "..", "src", "i18n", "messages");
const flat = (t, p = "", out = {}) => {
  for (const [k, v] of Object.entries(t)) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === "object") flat(v, key, out); else out[key] = v;
  }
  return out;
};
const setPath = (o, key, v) => {
  const parts = key.split(".");
  let cur = o;
  for (const p of parts.slice(0, -1)) cur = cur[p] = cur[p] || {};
  cur[parts.at(-1)] = v;
};
const args = (s) => [...s.matchAll(/\{\s*([\w-]+)\s*[,}]/g)].map((m) => m[1]).sort().join(",");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

const phoneEn = flat(read(path.join(MESSAGES, "en.json")));
const webEn = flat(read(path.join(webRoot, "messages", "en.json")));
const byText = new Map();
for (const [k, v] of Object.entries(webEn)) if (typeof v === "string") (byText.get(v) || byText.set(v, []).get(v)).push(k);

for (const file of fs.readdirSync(MESSAGES).filter((f) => f.endsWith(".json") && f !== "en.json")) {
  const code = file.slice(0, -5);
  const webFile = path.join(webRoot, "messages", file);
  if (!fs.existsSync(webFile)) continue;
  const web = flat(read(webFile));
  const tree = read(path.join(MESSAGES, file));
  const have = flat(tree);
  let added = 0;
  for (const [key, en] of Object.entries(phoneEn)) {
    if (typeof en !== "string" || key in have) continue;
    const counts = new Map();
    for (const k of byText.get(en) || []) if (typeof web[k] === "string" && web[k] !== en) counts.set(web[k], (counts.get(web[k]) || 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!best || args(best) !== args(en)) continue;
    setPath(tree, key, best);
    added++;
  }
  if (write && added) fs.writeFileSync(path.join(MESSAGES, file), JSON.stringify(tree, null, 2) + "\n");
  console.log(`${code}: ${added} key(s) ${write ? "added" : "available"}`);
}
