// Finds English text written straight into the phone's screens instead of the
// catalog (src/i18n/messages/en.json). Used by __tests__/i18nLiteralText.test.ts
// (the gate) and by hand while converting a file:
//
//   node scripts/i18n/literal-text.js src/screens/AccountsScreen.tsx [...]
//   node scripts/i18n/literal-text.js --all
//
// What counts as UI text:
//   - JSX text with a letter in it:            <Text>Accounts</Text>
//   - a string in a text-bearing JSX prop:     placeholder="Search"
//   - a string in Alert.alert(...) / a button: Alert.alert("Error", "…")
//   - a string in a text-bearing object key:   { label: "Light" }
//   - letters inside a template literal shown in JSX: {`${n} items`}
// Not counted: brand names, codes and symbols alone (Finlynq, CSV, USD, "—"),
// and any line carrying the comment `i18n-ignore` (say why next to it).
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

const TEXT_PROPS = new Set([
  "title", "placeholder", "label", "accessibilityLabel", "accessibilityHint", "message",
  "subtitle", "emptyText", "description", "hint", "text", "confirmText", "cancelText",
  "headerTitle", "tabBarLabel", "sublabel", "heading", "caption", "helper", "helperText",
]);
const TEXT_KEYS = new Set([...TEXT_PROPS, "header", "empty", "detail", "note", "body", "tooltip", "short", "long"]);

// Words that stay the same in every language (brands, formats, codes).
const NEUTRAL = /^(Finlynq|SimpleFIN|MCP|CSV|OFX|QFX|PDF|API|URL|ISIN|ETF|IBKR|OK|ID|JSON|USD|CAD|EUR|GBP|AI|FX|DEK|2FA|TOTP|iOS|Android|GitHub|Claude|ChatGPT|Markdown|AM|PM|k|M)$/;

function isUiText(raw) {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!/[A-Za-z]{2,}/.test(text)) return false; // symbols, digits, single letters
  const words = text.split(/[^A-Za-z0-9]+/).filter((w) => /[A-Za-z]/.test(w));
  if (words.every((w) => NEUTRAL.test(w))) return false;
  return true;
}

function scanFile(file) {
  const src = fs.readFileSync(file, "utf8");
  const lines = src.split("\n");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const report = (node, text) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    if (/i18n-ignore/.test(lines[line] ?? "") || /i18n-ignore/.test(lines[line - 1] ?? "")) return;
    found.push({ file, line: line + 1, text: text.replace(/\s+/g, " ").trim().slice(0, 80) });
  };
  const literalText = (node) =>
    ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null;
  const templateText = (node) =>
    ts.isTemplateExpression(node)
      ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" ")
      : null;

  const visit = (node) => {
    if (ts.isJsxText(node)) {
      if (isUiText(node.text)) report(node, node.text);
    } else if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(sf);
      if (TEXT_PROPS.has(name)) {
        const init = node.initializer;
        const expr = ts.isJsxExpression(init) ? init.expression : init;
        const text = expr && (literalText(expr) ?? templateText(expr));
        if (text && isUiText(text)) report(node, text);
      }
    } else if (ts.isJsxExpression(node) && node.expression) {
      const text = templateText(node.expression) ?? literalText(node.expression);
      if (text && isUiText(text)) report(node, text);
      // {cond ? "Yes" : "No"} / {x || "None"}
      const walkExpr = (e) => {
        if (!e) return;
        if (ts.isConditionalExpression(e)) { walkExpr(e.whenTrue); walkExpr(e.whenFalse); }
        else if (ts.isBinaryExpression(e)) { walkExpr(e.left); walkExpr(e.right); }
        else if (ts.isParenthesizedExpression(e)) walkExpr(e.expression);
        else {
          const t2 = literalText(e) ?? templateText(e);
          if (t2 && isUiText(t2) && e !== node.expression) report(e, t2);
        }
      };
      walkExpr(node.expression);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (callee === "Alert.alert" || callee === "Alert.prompt") {
        node.arguments.slice(0, 2).forEach((arg) => {
          const text = literalText(arg) ?? templateText(arg);
          if (text && isUiText(text)) report(arg, text);
        });
      }
    } else if (ts.isPropertyAssignment(node)) {
      const key = node.name.getText(sf).replace(/["']/g, "");
      if (TEXT_KEYS.has(key)) {
        const text = literalText(node.initializer) ?? templateText(node.initializer);
        if (text && isUiText(text)) report(node, text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function allFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (name === "__tests__" || name === "node_modules") continue;
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
    }
  };
  walk(root);
  return out;
}

module.exports = { scanFile, allFiles, isUiText };

if (require.main === module) {
  const args = process.argv.slice(2);
  const files = args[0] === "--all" ? allFiles(path.join(__dirname, "..", "..", "src")) : args;
  let total = 0;
  for (const f of files) {
    const found = scanFile(f);
    total += found.length;
    for (const x of found) console.log(`${path.relative(process.cwd(), x.file)}:${x.line}  ${x.text}`);
  }
  console.log(`${total} literal UI string(s)`);
}
