// Counts physical left/right style properties in the phone's source. Right-to-
// left layouts need logical ones (marginStart/End, paddingStart/End, start/end,
// borderStart*, borderTopStartRadius …). Used by
// src/__tests__/i18nRtlStyles.test.ts against physical-styles-baseline.json,
// which may only shrink. A line that must stay physical (an SVG chart margin,
// an absolutely placed badge on an image that never mirrors) carries the
// comment `rtl-ignore: <reason>`.
//   node scripts/i18n/physical-styles.js [--list]
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const { allFiles } = require("./literal-text.js");

const PHYSICAL = new Set([
  "marginLeft", "marginRight", "paddingLeft", "paddingRight", "left", "right",
  "borderLeftWidth", "borderRightWidth", "borderLeftColor", "borderRightColor",
  "borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius",
]);

function scan(file) {
  const src = fs.readFileSync(file, "utf8");
  const lines = src.split("\n");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits = [];
  const visit = (node) => {
    // A style property has a value (number, string, expression); a style NAMED
    // "left" maps to an object, and `{ left }` shorthand is data, not a style.
    if (ts.isPropertyAssignment(node) && !ts.isObjectLiteralExpression(node.initializer)) {
      const name = node.name.getText(sf).replace(/["']/g, "");
      if (PHYSICAL.has(name)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        if (!/rtl-ignore/.test(lines[line] ?? "") && !/rtl-ignore/.test(lines[line - 1] ?? "")) {
          hits.push({ line: line + 1, name });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function countAll() {
  const root = path.join(__dirname, "..", "..");
  const out = {};
  for (const f of allFiles(path.join(root, "src"))) {
    const n = scan(f).length;
    if (n) out[path.relative(root, f).replace(/\\/g, "/")] = n;
  }
  return out;
}

module.exports = { scan, countAll };

if (require.main === module) {
  const counts = countAll();
  if (process.argv.includes("--list")) {
    const root = path.join(__dirname, "..", "..");
    for (const f of Object.keys(counts)) for (const h of scan(path.join(root, f))) console.log(`${f}:${h.line}  ${h.name}`);
  }
  console.log(JSON.stringify(counts, null, 2));
}
