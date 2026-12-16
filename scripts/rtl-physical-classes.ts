/**
 * Direction-specific ("physical") Tailwind classes and their logical
 * replacements (docs/localization.md, right-to-left).
 *
 * `ml-2` is always the LEFT margin; `ms-2` is the START margin (left in
 * English, right in Arabic). The app uses the logical forms so one stylesheet
 * serves both directions. Shared by the one-off codemod
 * (scripts/rtl-codemod.ts) and the gate (tests/rtl-logical-classes.test.ts),
 * which fails when a file gains a physical class beyond
 * scripts/physical-classes-baseline.ts.
 *
 * Deliberately NOT converted (they stay physical and are not counted):
 *   - `left-1/2` / `right-1/2` with `-translate-x-1/2`: centering, which is
 *     the same in both directions (a logical `start-1/2` would mis-center);
 *   - `translate-x-*`, `slide-in-from-left`: movement, handled per component
 *     with `rtl:` where it matters (switch thumb, sheet);
 *   - chart internals positioned by inline style.
 */

/** Characters that may sit right before a class token (quote, space, variant colon, !, `{`, `(`). */
const BEFORE = String.raw`(?<=^|[\s"'\x60{(:!])`;
/** Characters that may sit right after one. */
const AFTER = String.raw`(?=$|[\s"'\x60)}])`;

const SPACING = String.raw`(?:\d+(?:\.\d+)?|px|auto|\[[^\]\s]+\])`;
const INSET = String.raw`(?:\d+(?:\.\d+)?|px|auto|full|1\/3|2\/3|1\/4|3\/4|\[[^\]\s]+\])`;
const BORDER_REST = String.raw`(?:-\d+|-\[[^\]\s]+\]|-[a-z]+(?:-\d+)?(?:\/\d+)?)?`;
const ROUNDED_REST = String.raw`(?:-[a-z0-9]+|-\[[^\]\s]+\])?`;

interface Rule {
  re: RegExp;
  to: (m: RegExpExecArray) => string;
}

function rule(body: string, to: (m: RegExpExecArray) => string): Rule {
  return { re: new RegExp(`${BEFORE}${body}${AFTER}`, "g"), to };
}

const SIDE: Record<string, string> = { l: "s", r: "e" };
const CORNER: Record<string, string> = { tl: "ss", tr: "se", bl: "es", br: "ee", l: "s", r: "e" };

export const RULES: Rule[] = [
  // margin / padding: ml- mr- pl- pr- (and negatives -ml-1)
  rule(String.raw`(-?)([mp])([lr])-(${SPACING})`, (m) => `${m[1]}${m[2]}${SIDE[m[3]]}-${m[4]}`),
  // inset: left- right- (and negatives)
  rule(String.raw`(-?)(left|right)-(${INSET})`, (m) => `${m[1]}${m[2] === "left" ? "start" : "end"}-${m[3]}`),
  // text alignment
  rule(String.raw`text-(left|right)`, (m) => `text-${m[1] === "left" ? "start" : "end"}`),
  // borders: border-l, border-r-2, border-l-primary/40
  rule(String.raw`border-([lr])(${BORDER_REST})`, (m) => `border-${SIDE[m[1]]}${m[2]}`),
  // rounded corners / sides
  rule(String.raw`rounded-(tl|tr|bl|br|l|r)(${ROUNDED_REST})`, (m) => `rounded-${CORNER[m[1]]}${m[2]}`),
  // floats and clears
  rule(String.raw`(float|clear)-(left|right)`, (m) => `${m[1]}-${m[2] === "left" ? "start" : "end"}`),
];

/** Every physical class token in a source text. */
export function findPhysicalClasses(text: string): string[] {
  const found: string[] = [];
  for (const { re } of RULES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) found.push(m[0]);
  }
  return found;
}

/** Replace every physical class token with its logical form. */
export function toLogicalClasses(text: string): string {
  let out = text;
  for (const { re, to } of RULES) {
    re.lastIndex = 0;
    out = out.replace(re, (...args) => {
      const m = args.slice(0, -2) as unknown as RegExpExecArray;
      return to(m);
    });
  }
  return out;
}
