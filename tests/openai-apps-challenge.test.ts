/**
 * /.well-known/openai-apps-challenge — domain verification for the ChatGPT
 * app directory. Answers the OPENAI_APPS_CHALLENGE token as plain text, and
 * nothing (404) when it is unset.
 */
import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/.well-known/openai-apps-challenge/route";

const ORIGINAL = process.env.OPENAI_APPS_CHALLENGE;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.OPENAI_APPS_CHALLENGE;
  else process.env.OPENAI_APPS_CHALLENGE = ORIGINAL;
});

describe("openai-apps-challenge", () => {
  it("404s when no token is configured", async () => {
    delete process.env.OPENAI_APPS_CHALLENGE;
    const res = await GET();
    expect(res.status).toBe(404);
  });
  it("returns exactly the token, trimmed, as plain text", async () => {
    process.env.OPENAI_APPS_CHALLENGE = "  tok_abc123\n";
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await res.text()).toBe("tok_abc123");
  });
});
