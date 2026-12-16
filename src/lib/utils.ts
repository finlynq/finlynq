import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// The app uses logical spacing classes (ps-/pe-/ms-/me-/start-/end-) so one
// stylesheet serves left-to-right and right-to-left languages
// (docs/localization.md). tailwind-merge lets `px-2` override `pe-3` but not
// `pe-3`, so a caller's `px-*` / `mx-*` / `inset-x-*` override would silently
// lose to a component's logical side class. These conflicts restore the
// behaviour the physical classes had.
const twMerge = extendTailwindMerge({
  extend: {
    conflictingClassGroups: {
      px: ["ps", "pe"],
      mx: ["ms", "me"],
      "inset-x": ["start", "end"],
      "border-w-x": ["border-w-s", "border-w-e"],
      "border-color-x": ["border-color-s", "border-color-e"],
      "scroll-px": ["scroll-ps", "scroll-pe"],
      "scroll-mx": ["scroll-ms", "scroll-me"],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
