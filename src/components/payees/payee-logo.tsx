"use client";

/**
 * Payee icons in the UI (GH #539).
 *
 *   usePayeeLogos()      which payees have an icon (one small request)
 *   <PayeeAvatar>        the icon, or the payee's first letter
 *   <PayeeLogoDialog>    set, replace or remove one
 *
 * Icons are the user's own choice, set in Settings > Payees & tags. Nothing
 * guesses a shop's website from the payee's name, and no name leaves Finlynq.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LogoAvatar, LogoEditor } from "@/components/accounts/account-logo";
import { payeeLogoKey } from "@/lib/payees/logo-key";

interface PayeeLogo {
  id: number;
  key: string;
  version: number;
}

const URL_BASE = "/api/payees/logos";
const JSON_HEADERS = { "Content-Type": "application/json" };

export function usePayeeLogos(enabled = true) {
  const [logos, setLogos] = useState<PayeeLogo[]>([]);
  const reload = useCallback(async () => {
    try {
      const res = await fetch(URL_BASE);
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { logos?: PayeeLogo[] } };
      setLogos(json.data?.logos ?? []);
    } catch {
      // No icons is a fine fallback.
    }
  }, []);
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);
  const byKey = useMemo(() => new Map(logos.map((l) => [l.key, l])), [logos]);
  const logoFor = useCallback(
    (payee: string | null | undefined): PayeeLogo | undefined => (payee ? byKey.get(payeeLogoKey(payee)) : undefined),
    [byKey],
  );
  return { logoFor, reload };
}

export function PayeeAvatar({
  name,
  logo,
  className,
}: {
  name: string;
  logo: PayeeLogo | undefined;
  className?: string;
}) {
  return (
    <LogoAvatar
      src={logo ? `${URL_BASE}/${logo.id}?v=${logo.version}` : ""}
      name={name}
      className={className}
      letterClassName="bg-muted text-muted-foreground"
    />
  );
}

export function PayeeLogoDialog({
  payee,
  logo,
  onClose,
  onChange,
}: {
  payee: string;
  logo: PayeeLogo | undefined;
  onClose: () => void;
  onChange: () => void;
}) {
  const t = useTranslations("settings.payeesTags");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("iconTitle")}</DialogTitle>
          <DialogDescription>{t("iconDescription")}</DialogDescription>
        </DialogHeader>
        <LogoEditor
          avatar={<PayeeAvatar name={payee} logo={logo} className="h-10 w-10 rounded-xl text-sm" />}
          label={payee}
          help={t("iconHelp")}
          domainPlaceholder={t("iconPlaceholder")}
          hasLogo={!!logo}
          fetchUrl={`${URL_BASE}/fetch`}
          onSave={(l) => fetch(URL_BASE, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ payee, ...l }) })}
          onRemove={() => fetch(URL_BASE, { method: "DELETE", headers: JSON_HEADERS, body: JSON.stringify({ id: logo?.id }) })}
          onChange={onChange}
        />
      </DialogContent>
    </Dialog>
  );
}
