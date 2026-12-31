/**
 * @vitest-environment jsdom
 *
 * Public pages in every language (docs/localization.md, "Public pages"):
 * landing, sign-in, self-hosted and the connection guide each have an address
 * per language. The address decides the language; nothing redirects by cookie
 * or browser language.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
  permanentRedirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
const routes = vi.hoisted(() => ({ rendered: [] as string[] }));
vi.mock("@/components/site/site-pages", () => {
  const page = (name: string) =>
    function Page({ locale }: { locale: string }) {
      routes.rendered.push(`${name}:${locale}`);
      return null;
    };
  return {
    SITE_PAGE_COMPONENTS: {
      landing: page("landing"),
      cloud: page("cloud"),
      selfHosted: page("selfHosted"),
      guide: page("guide"),
    },
  };
});
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl");
  const { loadMessages } = await vi.importActual<typeof import("@/i18n/messages")>("@/i18n/messages");
  return {
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, namespace, messages: await loadMessages(locale as "en") } as never),
  };
});

import sitemap from "@/app/sitemap";
import { SiteLink } from "@/components/site/site-link";
import { SuggestionBar } from "@/components/site/suggestion-bar";
import { suggestedLocale } from "@/components/site/language-suggestion";
import { translatedSiteRoute } from "@/components/site/site-route";
import { LOCALES, LOCALE_CODES } from "@/lib/i18n/locales";
import { effectiveLocale } from "@/lib/i18n/scope";
import {
  LOCALIZED_SITE_PAGES,
  rememberSiteLocale,
  siteAlternates,
  siteLocaleOf,
  sitePathIn,
  siteSlug,
  splitSitePath,
  translatedSitePaths,
} from "@/lib/i18n/site";
import { flattenCatalog, type Catalog } from "@/lib/i18n/catalog-check";
import { allPublicUrls } from "@/lib/seo/indexnow";
import { openGraphLocale, siteMetadata } from "@/lib/seo/site-metadata";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const OTHERS = LOCALE_CODES.filter((c) => c !== "en");

afterEach(cleanup);

describe("addresses", () => {
  it("English keeps its address; other languages get a lower-case prefix", () => {
    expect(sitePathIn("en", "/cloud")).toBe("/cloud");
    expect(sitePathIn("es", "/")).toBe("/es");
    expect(sitePathIn("pt-BR", "/self-hosted")).toBe("/pt-br/self-hosted");
    expect(sitePathIn("ar", "/cloud?tab=register")).toBe("/ar/cloud?tab=register");
    expect(sitePathIn("ja", "/#features")).toBe("/ja#features");
  });

  it("a page without a translation keeps its English address", () => {
    for (const href of ["/blog", "/mcp-guide/tools", "/vs/actual", "/privacy", "/try-demo?next=/dashboard"]) {
      expect(sitePathIn("es", href)).toBe(href);
    }
  });

  it("reads the language back, only from translated addresses", () => {
    for (const { locale, path: p, page } of translatedSitePaths()) {
      expect(splitSitePath(p)).toEqual({ locale, path: LOCALIZED_SITE_PAGES[page] });
    }
    for (const p of ["/", "/cloud", "/en/cloud", "/es/blog", "/es/dashboard", "/xx", "/pt-BR", "/id-card"]) {
      expect(siteLocaleOf(p), p).toBeNull();
    }
  });

  it("the page's language comes from its address, not from the app's language", () => {
    expect(effectiveLocale("/es/cloud", "ar")).toBe("es");
    expect(effectiveLocale("/cloud", "ar")).toBe("en");
    expect(effectiveLocale("/dashboard", "ar")).toBe("ar");
  });

  it("no language prefix hides an existing route", () => {
    for (const code of OTHERS) expect(existsSync(path.join(ROOT, "src/app", siteSlug(code))), code).toBe(false);
  });

  it("every translated page has both routes", () => {
    for (const p of Object.values(LOCALIZED_SITE_PAGES)) {
      const dir = p === "/" ? "" : p;
      expect(read(`src/app${dir}/page.tsx`)).toContain("englishSiteRoute(");
      expect(read(`src/app/[locale]${dir}/page.tsx`)).toContain("translatedSiteRoute(");
    }
  });

  it("English pages link without any language label", () => {
    const { container } = render(<SiteLink href="/blog">Blog</SiteLink>);
    expect(container.innerHTML).toBe('<a href="/blog">Blog</a>');
  });
});

describe("routes", () => {
  const open = async (locale: string) => {
    render(await translatedSiteRoute("cloud").Page({ params: Promise.resolve({ locale }) }));
  };
  beforeEach(() => {
    routes.rendered.length = 0;
  });

  it("renders the page in the address's language", async () => {
    await open("pt-br");
    expect(routes.rendered).toContain("cloud:pt-BR");
  });

  it("sends /en and other capitals to the one real address, and unknown languages to 404", async () => {
    await expect(open("en")).rejects.toThrow("redirect /cloud");
    await expect(open("pt-BR")).rejects.toThrow("redirect /pt-br/cloud");
    await expect(open("wp-admin")).rejects.toThrow("404");
  });

  it("the middleware never sends a visitor to another language", () => {
    expect(read("src/middleware.ts")).not.toMatch(/accept-language|negotiateLocale|pf-locale/i);
  });
});

describe("search engines", () => {
  it("every version names every other one, with English as the default", () => {
    const alt = siteAlternates("cloud");
    expect(Object.keys(alt)).toHaveLength(LOCALES.length + 1);
    expect(alt).toMatchObject({ en: "/cloud", "x-default": "/cloud", "pt-BR": "/pt-br/cloud" });
  });

  it("each language has its own canonical, title and Open Graph locale", async () => {
    const es = await siteMetadata("landing", "es");
    const en = await siteMetadata("landing", "en");
    expect(es.alternates?.canonical).toBe("/es");
    expect(en.alternates?.canonical).toBe("/");
    expect(es.alternates?.languages).toEqual(en.alternates?.languages);
    expect(es.title).not.toBe(en.title);
    expect(openGraphLocale("es")).toBe("es_ES");
    expect(openGraphLocale("pt-BR")).toBe("pt_BR");
    expect(openGraphLocale("zh-Hant")).toBe("zh_TW");
  });

  it("the sitemap and IndexNow list every version", () => {
    const entries = sitemap();
    const listed = new Set(entries.map((e) => new URL(e.url).pathname));
    const pinged = new Set(allPublicUrls().map((u) => new URL(u).pathname));
    for (const { path: p } of translatedSitePaths()) {
      expect(listed.has(p), p).toBe(true);
      expect(pinged.has(p), p).toBe(true);
    }
    const cloud = entries.find((e) => new URL(e.url).pathname === "/cloud");
    expect(Object.keys(cloud?.alternates?.languages ?? {})).toContain("ar");
  });
});

describe("language suggestion", () => {
  it("offers the chosen or browser language when the page is in another one", () => {
    expect(suggestedLocale("en", undefined, "es-MX,es;q=0.9,en;q=0.5")).toBe("es");
    expect(suggestedLocale("en", "fr", "es")).toBe("fr");
    expect(suggestedLocale("es", undefined, "es")).toBeNull();
    expect(suggestedLocale("en", undefined, null)).toBeNull();
    expect(suggestedLocale("en", undefined, "nl")).toBeNull();
  });

  it("is written in the offered language and can be dismissed", () => {
    const { container } = render(
      <SuggestionBar locale="ar" dir="rtl" href="/ar" text="نص" action="عرض" dismiss="إغلاق" />,
    );
    const bar = container.firstElementChild!;
    expect([bar.getAttribute("lang"), bar.getAttribute("dir")]).toEqual(["ar", "rtl"]);
    expect(bar.querySelector("a")?.getAttribute("href")).toBe("/ar");
    fireEvent.click(bar.querySelector("button")!);
    expect(container.firstElementChild).toBeNull();
    expect(document.cookie).toContain("pf-lang-suggestion=off");
  });
});

describe("carrying the language into the app", () => {
  it("keeps a language already chosen, unless the person picks one from the menu", () => {
    document.cookie = "pf-locale=; Max-Age=0; Path=/";
    rememberSiteLocale("es");
    expect(document.cookie).toContain("pf-locale=es");
    rememberSiteLocale("fr");
    expect(document.cookie).toContain("pf-locale=es");
    rememberSiteLocale("fr", true);
    expect(document.cookie).toContain("pf-locale=fr");
  });
});

describe("translations", () => {
  const catalog = (code: string) => flattenCatalog(JSON.parse(read(`messages/${code}.json`)) as Catalog);
  const keys = [...catalog("en").keys()].filter((k) => /^site(Shared)?\./.test(k));

  // Elsewhere a missing key shows in English. A public page in another
  // language is what search engines index, so it must be complete.
  for (const code of OTHERS) {
    it(`${code}: every phrase of the public pages is translated`, () => {
      const own = catalog(code);
      expect(keys.length).toBeGreaterThan(400);
      expect(keys.filter((k) => !own.has(k))).toEqual([]);
    });
  }

  it("the app doesn't carry the public pages' text", () => {
    expect(read("src/app/layout.tsx")).toMatch(/\{ site: _site, \.\.\.messages \} = await getMessages\(\)/);
  });
});
