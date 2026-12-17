// GENERATED LIST, edit with care. See ./README.md.
//
// Self-hosted fonts (2026-11-10). These are the exact woff2 files
// next/font/google used to download from Google at build time; they live in
// the repo now so a build never touches the network for fonts (the Google
// download failed prod deploys under Turbopack).
//
// next/font/local gives one call ONE set of @font-face descriptors, so each
// Google subset (latin, latin-ext, cyrillic, ...) is its own call carrying its
// own unicode-range. ./fonts.css joins each font's subsets back into the one
// CSS variable the app reads (--font-geist-sans, --font-inter, ...), followed
// by a size-adjusted local fallback. A browser only downloads a subset file
// when the page has a character in its range.
//
// Preloaded: the latin files of Geist, Geist Mono and Instrument Serif (the
// default UI, numerics and landing accents). The font picker's alternates
// (Inter, IBM Plex Sans, Atkinson Hyperlegible) are not preloaded.
import localFont from "next/font/local";
import "./fonts.css";

const geistLatin = localFont({
  src: "./geist/geist-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-sans-latin",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const geistLatinExt = localFont({
  src: "./geist/geist-latin-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-sans-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const geistVietnamese = localFont({
  src: "./geist/geist-vietnamese.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-sans-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB" },
  ],
});

const geistCyrillic = localFont({
  src: "./geist/geist-cyrillic.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-sans-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
  ],
});

const geistCyrillicExt = localFont({
  src: "./geist/geist-cyrillic-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-sans-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const geistMonoLatin = localFont({
  src: "./geist-mono/geist-mono-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-mono-latin",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const geistMonoLatinExt = localFont({
  src: "./geist-mono/geist-mono-latin-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-mono-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const geistMonoVietnamese = localFont({
  src: "./geist-mono/geist-mono-vietnamese.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-mono-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB" },
  ],
});

const geistMonoSymbols2 = localFont({
  src: "./geist-mono/geist-mono-symbols2.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-mono-symbols2",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+2000-2001, U+2004-2008, U+200A, U+23B8-23BD, U+2500-259F" },
  ],
});

const geistMonoCyrillic = localFont({
  src: "./geist-mono/geist-mono-cyrillic.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-mono-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
  ],
});

const geistMonoCyrillicExt = localFont({
  src: "./geist-mono/geist-mono-cyrillic-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-geist-mono-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const instrumentSerifLatin = localFont({
  src: [
    { path: "./instrument-serif/instrument-serif-latin-italic.woff2", weight: "400", style: "italic" },
    { path: "./instrument-serif/instrument-serif-latin.woff2", weight: "400", style: "normal" },
  ],
  variable: "--font-instrument-serif-latin",
  display: "swap",
  preload: true,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const instrumentSerifLatinExt = localFont({
  src: [
    { path: "./instrument-serif/instrument-serif-latin-ext-italic.woff2", weight: "400", style: "italic" },
    { path: "./instrument-serif/instrument-serif-latin-ext.woff2", weight: "400", style: "normal" },
  ],
  variable: "--font-instrument-serif-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const interLatin = localFont({
  src: "./inter/inter-latin.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const interLatinExt = localFont({
  src: "./inter/inter-latin-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const interVietnamese = localFont({
  src: "./inter/inter-vietnamese.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB" },
  ],
});

const interGreek = localFont({
  src: "./inter/inter-greek.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-greek",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF" },
  ],
});

const interGreekExt = localFont({
  src: "./inter/inter-greek-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-greek-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+1F00-1FFF" },
  ],
});

const interCyrillic = localFont({
  src: "./inter/inter-cyrillic.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
  ],
});

const interCyrillicExt = localFont({
  src: "./inter/inter-cyrillic-ext.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const ibmPlexSansLatin = localFont({
  src: "./ibm-plex-sans/ibm-plex-sans-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-ibm-plex-sans-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
    { prop: "font-stretch", value: "100%" },
  ],
});

const ibmPlexSansLatinExt = localFont({
  src: "./ibm-plex-sans/ibm-plex-sans-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-ibm-plex-sans-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
    { prop: "font-stretch", value: "100%" },
  ],
});

const ibmPlexSansVietnamese = localFont({
  src: "./ibm-plex-sans/ibm-plex-sans-vietnamese.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-ibm-plex-sans-vietnamese",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB" },
    { prop: "font-stretch", value: "100%" },
  ],
});

const ibmPlexSansGreek = localFont({
  src: "./ibm-plex-sans/ibm-plex-sans-greek.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-ibm-plex-sans-greek",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF" },
    { prop: "font-stretch", value: "100%" },
  ],
});

const ibmPlexSansCyrillic = localFont({
  src: "./ibm-plex-sans/ibm-plex-sans-cyrillic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-ibm-plex-sans-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
    { prop: "font-stretch", value: "100%" },
  ],
});

const ibmPlexSansCyrillicExt = localFont({
  src: "./ibm-plex-sans/ibm-plex-sans-cyrillic-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-ibm-plex-sans-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
    { prop: "font-stretch", value: "100%" },
  ],
});

const atkinsonHyperlegibleLatin = localFont({
  src: [
    { path: "./atkinson-hyperlegible/atkinson-hyperlegible-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./atkinson-hyperlegible/atkinson-hyperlegible-latin-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-atkinson-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const atkinsonHyperlegibleLatinExt = localFont({
  src: [
    { path: "./atkinson-hyperlegible/atkinson-hyperlegible-latin-ext-400.woff2", weight: "400", style: "normal" },
    { path: "./atkinson-hyperlegible/atkinson-hyperlegible-latin-ext-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-atkinson-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

// IBM Plex Sans Arabic (2026-12-16): the font for Arabic (src/lib/i18n/locales.ts),
// static 400/500/600/700, Google's four subsets. Not preloaded: it loads when
// the app renders in Arabic.
const ibmPlexSansArabicLatin = localFont({
  src: [
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-500.woff2", weight: "500", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-600.woff2", weight: "600", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-ibm-plex-sans-arabic-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const ibmPlexSansArabicLatinExt = localFont({
  src: [
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-ext-400.woff2", weight: "400", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-ext-500.woff2", weight: "500", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-ext-600.woff2", weight: "600", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-latin-ext-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-ibm-plex-sans-arabic-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const ibmPlexSansArabicCyrillicExt = localFont({
  src: [
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-cyrillic-ext-400.woff2", weight: "400", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-cyrillic-ext-500.woff2", weight: "500", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-cyrillic-ext-600.woff2", weight: "600", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-cyrillic-ext-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-ibm-plex-sans-arabic-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const ibmPlexSansArabicArabic = localFont({
  src: [
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-400.woff2", weight: "400", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-500.woff2", weight: "500", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-600.woff2", weight: "600", style: "normal" },
    { path: "./ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-ibm-plex-sans-arabic-arabic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC, U+102E0-102FB, U+10E60-10E7E, U+10EC2-10EC7, U+10EC9-10EEE, U+10EF0-10EFF, U+1EE00-1EE03, U+1EE05-1EE1F, U+1EE21-1EE22, U+1EE24, U+1EE27, U+1EE29-1EE32, U+1EE34-1EE37, U+1EE39, U+1EE3B, U+1EE42, U+1EE47, U+1EE49, U+1EE4B, U+1EE4D-1EE4F, U+1EE51-1EE52, U+1EE54, U+1EE57, U+1EE59, U+1EE5B, U+1EE5D, U+1EE5F, U+1EE61-1EE62, U+1EE64, U+1EE67-1EE6A, U+1EE6C-1EE72, U+1EE74-1EE77, U+1EE79-1EE7C, U+1EE7E, U+1EE80-1EE89, U+1EE8B-1EE9B, U+1EEA1-1EEA3, U+1EEA5-1EEA9, U+1EEAB-1EEBB, U+1EEF0-1EEF1" },
  ],
});

// Font picker options added 2026-12-16 (docs/localization.md "Fonts"): Latin and
// Cyrillic alternates (Noto Sans, Source Sans 3, Roboto), Arabic-script fonts
// (Noto Sans Arabic, Cairo, Noto Naskh Arabic, Noto Nastaliq Urdu), Devanagari
// (Noto Sans Devanagari, Mukta) and Bengali (Noto Sans Bengali, Anek Bangla).
// Variable fonts cover weights 400-700. None is preloaded: a file downloads only
// when its font is the active one (or is shown in the picker) and the page has a
// character in its range.

const notoSansLatin = localFont({
  src: "./noto-sans/noto-sans-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const notoSansLatinExt = localFont({
  src: "./noto-sans/noto-sans-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const notoSansCyrillic = localFont({
  src: "./noto-sans/noto-sans-cyrillic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
  ],
});

const notoSansCyrillicExt = localFont({
  src: "./noto-sans/noto-sans-cyrillic-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const sourceSans3Latin = localFont({
  src: "./source-sans-3/source-sans-3-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-source-sans-3-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const sourceSans3LatinExt = localFont({
  src: "./source-sans-3/source-sans-3-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-source-sans-3-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const sourceSans3Cyrillic = localFont({
  src: "./source-sans-3/source-sans-3-cyrillic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-source-sans-3-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
  ],
});

const sourceSans3CyrillicExt = localFont({
  src: "./source-sans-3/source-sans-3-cyrillic-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-source-sans-3-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const robotoLatin = localFont({
  src: "./roboto/roboto-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-roboto-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const robotoLatinExt = localFont({
  src: "./roboto/roboto-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-roboto-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const robotoCyrillic = localFont({
  src: "./roboto/roboto-cyrillic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-roboto-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" },
  ],
});

const robotoCyrillicExt = localFont({
  src: "./roboto/roboto-cyrillic-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-roboto-cyrillic-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0460-052F, U+1C80-1C8A, U+20B4, U+2DE0-2DFF, U+A640-A69F, U+FE2E-FE2F" },
  ],
});

const notoSansArabicLatin = localFont({
  src: "./noto-sans-arabic/noto-sans-arabic-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-arabic-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const notoSansArabicLatinExt = localFont({
  src: "./noto-sans-arabic/noto-sans-arabic-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-arabic-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const notoSansArabicArabic = localFont({
  src: "./noto-sans-arabic/noto-sans-arabic-arabic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-arabic-arabic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC, U+102E0-102FB, U+10E60-10E7E, U+10EC2-10EC7, U+10EC9-10EEE, U+10EF0-10EFF, U+1EE00-1EE03, U+1EE05-1EE1F, U+1EE21-1EE22, U+1EE24, U+1EE27, U+1EE29-1EE32, U+1EE34-1EE37, U+1EE39, U+1EE3B, U+1EE42, U+1EE47, U+1EE49, U+1EE4B, U+1EE4D-1EE4F, U+1EE51-1EE52, U+1EE54, U+1EE57, U+1EE59, U+1EE5B, U+1EE5D, U+1EE5F, U+1EE61-1EE62, U+1EE64, U+1EE67-1EE6A, U+1EE6C-1EE72, U+1EE74-1EE77, U+1EE79-1EE7C, U+1EE7E, U+1EE80-1EE89, U+1EE8B-1EE9B, U+1EEA1-1EEA3, U+1EEA5-1EEA9, U+1EEAB-1EEBB, U+1EEF0-1EEF1" },
  ],
});

const cairoLatin = localFont({
  src: "./cairo/cairo-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-cairo-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const cairoLatinExt = localFont({
  src: "./cairo/cairo-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-cairo-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const cairoArabic = localFont({
  src: "./cairo/cairo-arabic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-cairo-arabic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC, U+102E0-102FB, U+10E60-10E7E, U+10EC2-10EC7, U+10EC9-10EEE, U+10EF0-10EFF, U+1EE00-1EE03, U+1EE05-1EE1F, U+1EE21-1EE22, U+1EE24, U+1EE27, U+1EE29-1EE32, U+1EE34-1EE37, U+1EE39, U+1EE3B, U+1EE42, U+1EE47, U+1EE49, U+1EE4B, U+1EE4D-1EE4F, U+1EE51-1EE52, U+1EE54, U+1EE57, U+1EE59, U+1EE5B, U+1EE5D, U+1EE5F, U+1EE61-1EE62, U+1EE64, U+1EE67-1EE6A, U+1EE6C-1EE72, U+1EE74-1EE77, U+1EE79-1EE7C, U+1EE7E, U+1EE80-1EE89, U+1EE8B-1EE9B, U+1EEA1-1EEA3, U+1EEA5-1EEA9, U+1EEAB-1EEBB, U+1EEF0-1EEF1" },
  ],
});

const notoNaskhArabicLatin = localFont({
  src: "./noto-naskh-arabic/noto-naskh-arabic-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-naskh-arabic-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const notoNaskhArabicLatinExt = localFont({
  src: "./noto-naskh-arabic/noto-naskh-arabic-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-naskh-arabic-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const notoNaskhArabicArabic = localFont({
  src: "./noto-naskh-arabic/noto-naskh-arabic-arabic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-naskh-arabic-arabic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC, U+102E0-102FB, U+10E60-10E7E, U+10EC2-10EC7, U+10EC9-10EEE, U+10EF0-10EFF, U+1EE00-1EE03, U+1EE05-1EE1F, U+1EE21-1EE22, U+1EE24, U+1EE27, U+1EE29-1EE32, U+1EE34-1EE37, U+1EE39, U+1EE3B, U+1EE42, U+1EE47, U+1EE49, U+1EE4B, U+1EE4D-1EE4F, U+1EE51-1EE52, U+1EE54, U+1EE57, U+1EE59, U+1EE5B, U+1EE5D, U+1EE5F, U+1EE61-1EE62, U+1EE64, U+1EE67-1EE6A, U+1EE6C-1EE72, U+1EE74-1EE77, U+1EE79-1EE7C, U+1EE7E, U+1EE80-1EE89, U+1EE8B-1EE9B, U+1EEA1-1EEA3, U+1EEA5-1EEA9, U+1EEAB-1EEBB, U+1EEF0-1EEF1" },
  ],
});

const notoNastaliqUrduLatin = localFont({
  src: "./noto-nastaliq-urdu/noto-nastaliq-urdu-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-nastaliq-urdu-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const notoNastaliqUrduLatinExt = localFont({
  src: "./noto-nastaliq-urdu/noto-nastaliq-urdu-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-nastaliq-urdu-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const notoNastaliqUrduArabic = localFont({
  src: "./noto-nastaliq-urdu/noto-nastaliq-urdu-arabic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-nastaliq-urdu-arabic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0600-06FF, U+0750-077F, U+0870-0891, U+0897-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC, U+102E0-102FB, U+10E60-10E7E, U+10EC2-10EC7, U+10EC9-10EEE, U+10EF0-10EFF, U+1EE00-1EE03, U+1EE05-1EE1F, U+1EE21-1EE22, U+1EE24, U+1EE27, U+1EE29-1EE32, U+1EE34-1EE37, U+1EE39, U+1EE3B, U+1EE42, U+1EE47, U+1EE49, U+1EE4B, U+1EE4D-1EE4F, U+1EE51-1EE52, U+1EE54, U+1EE57, U+1EE59, U+1EE5B, U+1EE5D, U+1EE5F, U+1EE61-1EE62, U+1EE64, U+1EE67-1EE6A, U+1EE6C-1EE72, U+1EE74-1EE77, U+1EE79-1EE7C, U+1EE7E, U+1EE80-1EE89, U+1EE8B-1EE9B, U+1EEA1-1EEA3, U+1EEA5-1EEA9, U+1EEAB-1EEBB, U+1EEF0-1EEF1" },
  ],
});

const notoSansDevanagariLatin = localFont({
  src: "./noto-sans-devanagari/noto-sans-devanagari-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-devanagari-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const notoSansDevanagariLatinExt = localFont({
  src: "./noto-sans-devanagari/noto-sans-devanagari-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-devanagari-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const notoSansDevanagariDevanagari = localFont({
  src: "./noto-sans-devanagari/noto-sans-devanagari-devanagari.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-devanagari-devanagari",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0900-097F, U+1CD0-1CF4, U+1CF7-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B0A" },
  ],
});

const muktaLatin = localFont({
  src: [
    { path: "./mukta/mukta-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./mukta/mukta-latin-500.woff2", weight: "500", style: "normal" },
    { path: "./mukta/mukta-latin-600.woff2", weight: "600", style: "normal" },
    { path: "./mukta/mukta-latin-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-mukta-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const muktaLatinExt = localFont({
  src: [
    { path: "./mukta/mukta-latin-ext-400.woff2", weight: "400", style: "normal" },
    { path: "./mukta/mukta-latin-ext-500.woff2", weight: "500", style: "normal" },
    { path: "./mukta/mukta-latin-ext-600.woff2", weight: "600", style: "normal" },
    { path: "./mukta/mukta-latin-ext-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-mukta-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const muktaDevanagari = localFont({
  src: [
    { path: "./mukta/mukta-devanagari-400.woff2", weight: "400", style: "normal" },
    { path: "./mukta/mukta-devanagari-500.woff2", weight: "500", style: "normal" },
    { path: "./mukta/mukta-devanagari-600.woff2", weight: "600", style: "normal" },
    { path: "./mukta/mukta-devanagari-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-mukta-devanagari",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0900-097F, U+1CD0-1CF4, U+1CF7-1CF9, U+200C-200D, U+20A8, U+20B9, U+20F0, U+25CC, U+A830-A839, U+A8E0-A8FF, U+11B00-11B0A" },
  ],
});

const notoSansBengaliLatin = localFont({
  src: "./noto-sans-bengali/noto-sans-bengali-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-bengali-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const notoSansBengaliLatinExt = localFont({
  src: "./noto-sans-bengali/noto-sans-bengali-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-bengali-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const notoSansBengaliBengali = localFont({
  src: "./noto-sans-bengali/noto-sans-bengali-bengali.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-noto-sans-bengali-bengali",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0951-0952, U+0964-0965, U+0980-09FE, U+1CD0, U+1CD2, U+1CD5-1CD6, U+1CD8, U+1CE1, U+1CEA, U+1CED, U+1CF2, U+1CF5-1CF7, U+200C-200D, U+20B9, U+25CC, U+A8F1, U+11DF0-11DF1" },
  ],
});

const anekBanglaLatin = localFont({
  src: "./anek-bangla/anek-bangla-latin.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-anek-bangla-latin",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" },
  ],
});

const anekBanglaLatinExt = localFont({
  src: "./anek-bangla/anek-bangla-latin-ext.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-anek-bangla-latin-ext",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" },
  ],
});

const anekBanglaBengali = localFont({
  src: "./anek-bangla/anek-bangla-bengali.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-anek-bangla-bengali",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: "unicode-range", value: "U+0951-0952, U+0964-0965, U+0980-09FE, U+1CD0, U+1CD2, U+1CD5-1CD6, U+1CD8, U+1CE1, U+1CEA, U+1CED, U+1CF2, U+1CF5-1CF7, U+200C-200D, U+20B9, U+25CC, U+A8F1, U+11DF0-11DF1" },
  ],
});

/** Every font's CSS variable classes; put on <html> (see layout.tsx). */
export const fontVariables = [
  geistLatin.variable,
  geistLatinExt.variable,
  geistVietnamese.variable,
  geistCyrillic.variable,
  geistCyrillicExt.variable,
  geistMonoLatin.variable,
  geistMonoLatinExt.variable,
  geistMonoVietnamese.variable,
  geistMonoSymbols2.variable,
  geistMonoCyrillic.variable,
  geistMonoCyrillicExt.variable,
  instrumentSerifLatin.variable,
  instrumentSerifLatinExt.variable,
  interLatin.variable,
  interLatinExt.variable,
  interVietnamese.variable,
  interGreek.variable,
  interGreekExt.variable,
  interCyrillic.variable,
  interCyrillicExt.variable,
  ibmPlexSansLatin.variable,
  ibmPlexSansLatinExt.variable,
  ibmPlexSansVietnamese.variable,
  ibmPlexSansGreek.variable,
  ibmPlexSansCyrillic.variable,
  ibmPlexSansCyrillicExt.variable,
  atkinsonHyperlegibleLatin.variable,
  atkinsonHyperlegibleLatinExt.variable,
  ibmPlexSansArabicLatin.variable,
  ibmPlexSansArabicLatinExt.variable,
  ibmPlexSansArabicCyrillicExt.variable,
  ibmPlexSansArabicArabic.variable,
  notoSansLatin.variable,
  notoSansLatinExt.variable,
  notoSansCyrillic.variable,
  notoSansCyrillicExt.variable,
  sourceSans3Latin.variable,
  sourceSans3LatinExt.variable,
  sourceSans3Cyrillic.variable,
  sourceSans3CyrillicExt.variable,
  robotoLatin.variable,
  robotoLatinExt.variable,
  robotoCyrillic.variable,
  robotoCyrillicExt.variable,
  notoSansArabicLatin.variable,
  notoSansArabicLatinExt.variable,
  notoSansArabicArabic.variable,
  cairoLatin.variable,
  cairoLatinExt.variable,
  cairoArabic.variable,
  notoNaskhArabicLatin.variable,
  notoNaskhArabicLatinExt.variable,
  notoNaskhArabicArabic.variable,
  notoNastaliqUrduLatin.variable,
  notoNastaliqUrduLatinExt.variable,
  notoNastaliqUrduArabic.variable,
  notoSansDevanagariLatin.variable,
  notoSansDevanagariLatinExt.variable,
  notoSansDevanagariDevanagari.variable,
  muktaLatin.variable,
  muktaLatinExt.variable,
  muktaDevanagari.variable,
  notoSansBengaliLatin.variable,
  notoSansBengaliLatinExt.variable,
  notoSansBengaliBengali.variable,
  anekBanglaLatin.variable,
  anekBanglaLatinExt.variable,
  anekBanglaBengali.variable,
].join(" ");
