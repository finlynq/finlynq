"use client";

/**
 * Account logos in the UI (GH #420, 2026-11-20).
 *
 *   useAccountLogos()   which accounts have a logo (one small request)
 *   <AccountAvatar>     the logo on a neutral tile, or the letter avatar
 *   <AccountLogoEditor> fetch from the bank's website, upload, or remove
 *   <LogoAvatar>, <LogoEditor>  the same two for any logo (payee icons,
 *                       components/payees/payee-logo.tsx, GH #539)
 *   toLogoPng()         draws any image onto a square canvas -> PNG data URL
 *
 * Every logo is normalized in the browser to a PNG of at most 128x128 before
 * it is saved, so the server stores and serves one small, safe format and
 * needs no image library. How a logo is framed is read from its own pixels
 * (chooseLogoTile, GH #436): a full-bleed logo fills the avatar, a
 * letterboxed one sits on its own edge colour, a light mark on transparency
 * gets a dark tile, and any other mark keeps the white tile so it stays
 * visible in dark mode.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Globe, Loader2, Trash2, Upload } from "lucide-react";
import { parseSaveError } from "@/lib/save-error";
import { cn } from "@/lib/utils";
import { chooseLogoTile, type LogoTile } from "@/lib/accounts/logo-tile";

const LOGO_MAX = 128;

/** Draw an image (data/blob URL) onto a square transparent canvas; return a PNG data URL. */
export function toLogoPng(
  src: string,
  unreadableMessage = "Couldn't read that image. Try a PNG or JPEG.",
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || LOGO_MAX;
        const h = img.naturalHeight || img.height || LOGO_MAX;
        const side = Math.max(32, Math.min(LOGO_MAX, Math.max(w, h)));
        const canvas = document.createElement("canvas");
        canvas.width = side;
        canvas.height = side;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no canvas");
        const scale = Math.min(side / w, side / h);
        const dw = w * scale;
        const dh = h * scale;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, (side - dw) / 2, (side - dh) / 2, dw, dh);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        reject(new Error(unreadableMessage));
      }
    };
    img.onerror = () => reject(new Error(unreadableMessage));
    img.src = src;
  });
}

export function useAccountLogos() {
  const [versions, setVersions] = useState<Record<number, number>>({});
  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/accounts/logos");
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { versions?: Record<number, number> } };
      setVersions(json.data?.versions ?? {});
    } catch {
      // No logos is a fine fallback: letter avatars.
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { versions, reload };
}

/** Frame per logo URL, so each image is read once per page load. */
const tileCache = new Map<string, LogoTile>();

function readTile(img: HTMLImageElement): LogoTile {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return { kind: "light" };
  try {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { kind: "light" };
    ctx.drawImage(img, 0, 0);
    return chooseLogoTile(ctx.getImageData(0, 0, w, h).data, w, h);
  } catch {
    return { kind: "light" };
  }
}

export function AccountAvatar({
  accountId,
  logoVersion,
  ...rest
}: {
  accountId: number;
  name: string | null | undefined;
  logoVersion?: number;
  className?: string;
  letterClassName?: string;
}) {
  return <LogoAvatar src={logoVersion ? `/api/accounts/${accountId}/logo?v=${logoVersion}` : ""} {...rest} />;
}

export function LogoAvatar({
  src,
  name,
  className,
  letterClassName,
}: {
  /** Same-origin URL of the logo; empty = the letter. */
  src: string;
  name: string | null | undefined;
  /** Size + rounding, e.g. "h-7 w-7 rounded-lg". */
  className?: string;
  /** Colours for the letter fallback. */
  letterClassName?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [tile, setTile] = useState<LogoTile | null>(() => (src ? tileCache.get(src) ?? null : null));
  useEffect(() => {
    setFailed(false);
    setTile(src ? tileCache.get(src) ?? null : null);
  }, [src]);
  const letter = (name ?? "?").charAt(0).toUpperCase() || "?";
  if (src && !failed) {
    const kind = tile?.kind ?? "light";
    const fill = tile?.kind === "fill" ? tile.color : null;
    return (
      <div
        className={cn(
          "shrink-0 flex items-center justify-center overflow-hidden",
          kind === "light" && "bg-white ring-1 ring-black/10",
          kind === "dark" && "bg-zinc-900 ring-1 ring-white/10",
          kind === "fill" && "ring-1 ring-black/10 dark:ring-white/10",
          className,
        )}
        // Background via ref, not style=, to keep inline styles off the HTML (CSP).
        ref={(el) => {
          if (el) el.style.backgroundColor = fill ?? "";
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt=""
          // A long payee list can hold thousands of icons: load what is on screen.
          loading="lazy"
          className={cn("h-full w-full", kind === "bleed" ? "object-cover" : "object-contain", (kind === "light" || kind === "dark") && "p-0.5")}
          onLoad={(e) => {
            // Another avatar showing the same logo may have read it already;
            // take its answer rather than skipping (that left this one framed
            // with the white tile).
            const t = tileCache.get(src) ?? readTile(e.currentTarget);
            tileCache.set(src, t);
            setTile(t);
          }}
          onError={() => setFailed(true)}
        />
      </div>
    );
  }
  return (
    <div className={cn("shrink-0 flex items-center justify-center font-bold", className, letterClassName)}>{letter}</div>
  );
}

export function AccountLogoEditor({
  accountId,
  name,
  logoVersion,
  onChange,
}: {
  accountId: number;
  name: string | null | undefined;
  logoVersion?: number;
  onChange: () => void;
}) {
  const t = useTranslations("accounts.logo");
  const url = `/api/accounts/${accountId}/logo`;
  return (
    <LogoEditor
      avatar={
        <AccountAvatar
          accountId={accountId}
          name={name}
          logoVersion={logoVersion}
          className="h-10 w-10 rounded-xl text-sm"
          letterClassName="bg-muted text-muted-foreground"
        />
      }
      label={t("label")}
      help={t("help")}
      domainPlaceholder={t("domainPlaceholder")}
      hasLogo={!!logoVersion}
      fetchUrl={`${url}/fetch`}
      onSave={(logo) =>
        fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(logo) })
      }
      onRemove={() => fetch(url, { method: "DELETE" })}
      onChange={onChange}
    />
  );
}

export function LogoEditor({
  avatar,
  label,
  help,
  domainPlaceholder,
  hasLogo,
  fetchUrl,
  onSave,
  onRemove,
  onChange,
}: {
  avatar: React.ReactNode;
  label: string;
  help: string;
  domainPlaceholder: string;
  hasLogo: boolean;
  /** POST { domain } → { data: { dataUrl, domain } }. */
  fetchUrl: string;
  onSave: (logo: { image: string; source: "upload" | "domain"; domain: string | null }) => Promise<Response>;
  onRemove: () => Promise<Response>;
  onChange: () => void;
}) {
  const t = useTranslations("accounts.logo");
  const [domain, setDomain] = useState("");
  const [busy, setBusy] = useState<"fetch" | "upload" | "remove" | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function save(dataUrl: string, source: "upload" | "domain", fromDomain?: string) {
    const png = await toLogoPng(dataUrl, t("unreadableImage"));
    const res = await onSave({ image: png, source, domain: fromDomain ?? null });
    if (!res.ok) throw new Error(await parseSaveError(res, t("saveFailed")));
    onChange();
  }

  async function fetchFromDomain() {
    setError("");
    setBusy("fetch");
    try {
      const res = await fetch(fetchUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain }),
      });
      if (!res.ok) throw new Error(await parseSaveError(res, t("fetchFailed")));
      const json = (await res.json()) as { data?: { dataUrl?: string; domain?: string } };
      if (!json.data?.dataUrl) throw new Error(t("fetchFailed"));
      await save(json.data.dataUrl, "domain", json.data.domain);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function uploadFile(file: File) {
    setError("");
    if (file.size > 5 * 1024 * 1024) {
      setError(t("fileTooLarge"));
      return;
    }
    setBusy("upload");
    const url = URL.createObjectURL(file);
    try {
      await save(url, "upload");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      URL.revokeObjectURL(url);
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function remove() {
    setError("");
    setBusy("remove");
    try {
      const res = await onRemove();
      if (!res.ok) throw new Error(await parseSaveError(res, t("removeFailed")));
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex items-center gap-3">
        {avatar}
        <div className="min-w-0">
          <Label>{label}</Label>
          <p className="text-xs text-muted-foreground">
            {help}
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <Input
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder={domainPlaceholder}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (domain.trim() && !busy) void fetchFromDomain();
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" className="gap-1.5 shrink-0" disabled={!domain.trim() || !!busy} onClick={() => void fetchFromDomain()}>
          {busy === "fetch" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
          {t("getLogo")}
        </Button>
      </div>
      <div className="flex gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void uploadFile(f);
          }}
        />
        <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={!!busy} onClick={() => fileRef.current?.click()}>
          {busy === "upload" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          {t("upload")}
        </Button>
        {hasLogo ? (
          <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-destructive" disabled={!!busy} onClick={() => void remove()}>
            {busy === "remove" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            {t("remove")}
          </Button>
        ) : null}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
