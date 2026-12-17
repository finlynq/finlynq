// OKLCH -> sRGB hex (CSS Color 4 math), used to port the web's dark-style
// tokens (pf-app src/app/globals.css) to the phone, and by
// __tests__/darkStyles.test.ts to check the phone values still match.
function oklchToHex(L, C, H) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const enc = (x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  };
  return "#" + lin.map((x) => enc(x).toString(16).padStart(2, "0")).join("");
}

/** The `--token: oklch(L C H)` pairs inside the CSS block for `selector`. */
function tokensFromCss(css, selector) {
  const start = css.indexOf(selector + " {");
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = css.slice(start, css.indexOf("}", start));
  const out = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/g)) {
    out[m[1]] = oklchToHex(Number(m[2]), Number(m[3]), Number(m[4]));
  }
  return out;
}

module.exports = { oklchToHex, tokensFromCss };
if (require.main === module) {
  const css = require("fs").readFileSync(process.argv[2], "utf8");
  for (const sel of ['.dark', '.dark[data-dark-style="dim"]', '.dark[data-dark-style="midnight"]']) console.log(sel, tokensFromCss(css, sel));
}
