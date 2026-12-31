/**
 * /api/payees/logos — payee icons (GH #539).
 *
 *   GET    → { logos: [{ id, key, version }] }  which payees have an icon
 *            (key = payeeLogoKey of the name). Empty without a key.
 *   PUT    { payee, image: "data:image/png;base64,...", source, domain? }
 *   DELETE { id } → { removed }
 *
 * The image is served by GET /api/payees/logos/[id]. Store:
 * src/lib/payees/logo-store.ts.
 */
import { NextResponse } from "next/server";
import { z } from "zod";

import { apiHandler } from "@/lib/api-handler";
import { AccountLogoError, decodeLogoDataUrl } from "@/lib/accounts/logo-store";
import { normalizeInstitutionDomain } from "@/lib/accounts/logo-fetch";
import { deletePayeeLogo, listPayeeLogos, savePayeeLogo } from "@/lib/payees/logo-store";
import { PAYEE_MAX_LENGTH } from "@/lib/payees/suggest";

export const dynamic = "force-dynamic";

const mapError = (e: unknown) =>
  e instanceof AccountLogoError ? NextResponse.json({ error: e.message }, { status: 400 }) : null;

export const GET = apiHandler({ auth: "auth", fallbackMessage: "Failed to load icons" }, async ({ userId, dek }) => ({
  logos: dek ? await listPayeeLogos(userId, dek) : [],
}));

const putSchema = z.object({
  payee: z.string().min(1).max(PAYEE_MAX_LENGTH),
  image: z.string().max(300_000),
  source: z.enum(["upload", "domain"]),
  domain: z.string().max(300).nullable().optional(),
});

export const PUT = apiHandler(
  { auth: "encryption", body: putSchema, fallbackMessage: "Failed to save the icon", mapError },
  async ({ userId, dek, body }) => {
    const domain = body.source === "domain" && body.domain ? normalizeInstitutionDomain(body.domain) : null;
    return savePayeeLogo(userId, dek!, body.payee, decodeLogoDataUrl(body.image), body.source, domain);
  },
);

export const DELETE = apiHandler(
  { auth: "auth", body: z.object({ id: z.number().int().positive() }), fallbackMessage: "Failed to remove the icon" },
  async ({ userId, body }) => ({ removed: await deletePayeeLogo(userId, body.id) }),
);
