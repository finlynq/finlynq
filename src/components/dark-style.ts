"use client";

/**
 * Dark style: which dark palette to use when the theme is dark (GH #478).
 * Black is today's near-black; Dim is a neutral gray; Midnight a deep navy.
 *
 * Same pattern as the font picker (font-provider.tsx): this browser only,
 * kept in localStorage, applied as `data-dark-style` on <html>. The inline
 * script in src/app/layout.tsx (THEME_FOUC_SCRIPT) sets it before first paint
 * from the same key and list. The colours live in globals.css under
 * `.dark[data-dark-style="..."]`, so it only shows while the theme is dark.
 */

import { useCallback, useEffect, useState } from "react";

export type DarkStyle = "black" | "dim" | "midnight";

export const DARK_STYLE_OPTIONS: Array<{ key: DarkStyle; label: string }> = [
  { key: "black", label: "Black" },
  { key: "dim", label: "Dim gray" },
  { key: "midnight", label: "Midnight blue" },
];

export const DARK_STYLE_STORAGE_KEY = "pf-dark-style";
const DEFAULT_DARK_STYLE: DarkStyle = "black";

export function isDarkStyle(v: unknown): v is DarkStyle {
  return DARK_STYLE_OPTIONS.some((o) => o.key === v);
}

export function applyDarkStyle(style: DarkStyle): void {
  const el = document.documentElement;
  if (style === DEFAULT_DARK_STYLE) el.removeAttribute("data-dark-style");
  else el.setAttribute("data-dark-style", style);
}

export function useDarkStyle(): { darkStyle: DarkStyle; setDarkStyle: (s: DarkStyle) => void } {
  const [darkStyle, setState] = useState<DarkStyle>(DEFAULT_DARK_STYLE);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(DARK_STYLE_STORAGE_KEY);
      if (isDarkStyle(stored)) setState(stored);
    } catch {
      /* storage blocked: Black */
    }
  }, []);

  const setDarkStyle = useCallback((s: DarkStyle) => {
    setState(s);
    applyDarkStyle(s);
    try {
      if (s === DEFAULT_DARK_STYLE) localStorage.removeItem(DARK_STYLE_STORAGE_KEY);
      else localStorage.setItem(DARK_STYLE_STORAGE_KEY, s);
    } catch {
      /* private window: this visit only */
    }
  }, []);

  return { darkStyle, setDarkStyle };
}
