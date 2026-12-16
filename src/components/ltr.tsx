/**
 * `<Ltr>`: a left-to-right isolate for money, dates, tickers, FX rates and
 * account numbers shown inside right-to-left text (docs/localization.md).
 *
 * Without it the bidi algorithm reorders "-$1,234.50" in Arabic so the sign
 * or symbol lands on the wrong side. Renders `<bdi dir="ltr">`, which is a
 * plain inline span to layout and changes nothing in English.
 */

import type { ComponentProps } from "react";

export function Ltr({ children, ...props }: ComponentProps<"bdi">) {
  return (
    <bdi dir="ltr" {...props}>
      {children}
    </bdi>
  );
}
