/**
 * The SimpleFIN connection only reaches public https addresses: the claim, the
 * access URL and every redirect. Local servers count connections, so "refused"
 * means nothing arrived, not just that an error came back.
 */
import { readFileSync } from "node:fs";
import dns from "node:dns";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTcpServer, type Server as TcpServer } from "node:net";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { simplefin } from "@finlynq/import-connectors";
import { assertSimplefinUrl, simplefinFetch, simplefinPrivateAllowed } from "../src/lib/external-import/simplefin-fetch";
import { isPublicAddress, isPublicHttpsUrl, publicFetch, requestOnce } from "../src/lib/net/public-fetch";

const servers: (Server | TcpServer)[] = [];
const listen = async (s: Server | TcpServer) => {
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
};
const serve = async (h: (req: IncomingMessage, res: ServerResponse) => void) => `http://127.0.0.1:${await listen(createServer(h))}`;
/** Counts raw connections, before any TLS or HTTP. */
async function tcpTarget() {
  const t = { port: 0, hits: 0 };
  t.port = await listen(createTcpServer((c) => { t.hits++; c.destroy(); }));
  return t;
}
/** Every name resolves to these addresses. */
const resolveTo = (...ips: string[]) =>
  vi.spyOn(dns, "lookup").mockImplementation(((_h: string, _o: unknown, cb: (e: null, a: dns.LookupAddress[]) => void) =>
    cb(null, ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })))) as never);
const token = (url: string) => Buffer.from(url).toString("base64");

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map((s) => {
    if ("closeAllConnections" in s) s.closeAllConnections();
    return new Promise((r) => s.close(r));
  }));
});

describe("which addresses are allowed", () => {
  it("refuses non-global IPv6 in any spelling", () => {
    for (const bad of ["::", "::1", "0:0:0:0:0:0:0:1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::127.0.0.1", "fd00:ec2::254", "fe80::1", "fe80::1%eth0", "ff02::1", "64:ff9b::a00:1", "64:ff9b:1::1", "2001::1", "2001:db8::1", "2002:7f00:1::1", "fec0::1"])
      expect(isPublicAddress(bad), bad).toBe(false);
    for (const ok of ["2606:4700:4700::1111", "2a01:4f8::1", "::ffff:8.8.8.8", "::ffff:808:808"]) expect(isPublicAddress(ok), ok).toBe(true);
  });
  it("wants https and no private literal, however it is written", () => {
    for (const bad of ["http://bridge.example/x", "ftp://bridge.example", "https://127.0.0.1/", "https://127.1/", "https://2130706433/", "https://0x7f.0.0.1/", "https://0177.0.0.1/", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://169.254.169.254/latest", "https://10.0.0.5:8443/", "https://192.168.1.10/", "nonsense", ""])
      expect(isPublicHttpsUrl(bad), bad).toBe(false);
    expect(isPublicHttpsUrl("https://bridge.simplefin.org/simplefin/claim/x")).toBe(true);
  });
});

describe("refused at connection time", () => {
  it.each([["127.0.0.1"], ["::1"], ["10.0.0.5"], ["169.254.169.254"], ["fd00:ec2::254"]])("a name that resolves to %s", async (ip) => {
    const t = await tcpTarget();
    resolveTo(ip);
    await expect(publicFetch(`https://bridge.example:${t.port}/`)).rejects.toMatchObject({ code: "EPRIVATE" });
    expect(t.hits).toBe(0);
  });
  it("a name with one public and one private answer", async () => {
    const t = await tcpTarget();
    resolveTo("8.8.8.8", "127.0.0.1");
    await expect(publicFetch(`https://bridge.example:${t.port}/`)).rejects.toMatchObject({ code: "EPRIVATE" });
    expect(t.hits).toBe(0);
  });
  it("control: the same target is reachable without the guard", async () => {
    const t = await tcpTarget();
    resolveTo("127.0.0.1");
    await expect(requestOnce(`https://bridge.example:${t.port}/`, {}, {
      lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) => (o.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4))) as never,
    })).rejects.toThrow();
    expect(t.hits).toBe(1);
  });
});

describe("SimpleFIN through the guard", () => {
  const opts = { fetchImpl: simplefinFetch, redirectPauseMs: 0 };

  it("the claim never reaches a private address, and says the same whatever the reason", async () => {
    const t = await tcpTarget();
    await expect(simplefin.exchangeSetupToken(token(`https://127.0.0.1:${t.port}/claim`), opts)).rejects.toBeInstanceOf(simplefin.SimpleFinSetupTokenError);
    await expect(simplefin.exchangeSetupToken(token(`http://127.0.0.1:${t.port}/claim`), opts)).rejects.toThrow(/public https/);
    resolveTo("127.0.0.1");
    const resolved = await simplefin.exchangeSetupToken(token(`https://bridge.example:${t.port}/claim`), opts).catch((e) => e);
    vi.restoreAllMocks();
    vi.spyOn(dns, "lookup").mockImplementation(((_h: string, _o: unknown, cb: (e: Error) => void) => cb(Object.assign(new Error("getaddrinfo ENOTFOUND bridge.example"), { code: "ENOTFOUND" }))) as never);
    const missing = await simplefin.exchangeSetupToken(token("https://bridge.example/claim"), opts).catch((e) => e);
    expect(resolved).toBeInstanceOf(simplefin.SimpleFinSetupTokenError);
    expect(resolved.message).toBe(missing.message);
    expect(t.hits).toBe(0);
  });

  it("a stored access URL with a private address is an invalid connection", async () => {
    const t = await tcpTarget();
    for (const u of [`https://u:p@127.0.0.1:${t.port}/sf`, `http://u:p@127.0.0.1:${t.port}/sf`])
      await expect(new simplefin.SimpleFINClient(u, opts).fetchAccounts()).rejects.toMatchObject({ name: "SimpleFinApiError", httpStatus: 0 });
    expect(t.hits).toBe(0);
    expect(() => assertSimplefinUrl("http://u:p@bridge.example/sf")).toThrow(simplefin.SimpleFinApiError);
    expect(() => assertSimplefinUrl("https://u:p@bridge.example/sf")).not.toThrow();
  });

  it("every redirect is checked, for the claim and the sync", async () => {
    const t = await tcpTarget();
    // The first address answers; where it points goes through the real guard.
    const redirecting = (to: string) => async (url: string, init?: RequestInit) =>
      url.startsWith("https://bridge.example") ? new Response(null, { status: 307, headers: { Location: to } }) : simplefinFetch(url, init);
    for (const to of [`https://127.0.0.1:${t.port}/x`, `https://[::ffff:127.0.0.1]:${t.port}/x`, `https://inner.example:${t.port}/x`]) {
      resolveTo("127.0.0.1");
      const o = { fetchImpl: redirecting(to), redirectPauseMs: 0 };
      await expect(simplefin.exchangeSetupToken(token("https://bridge.example/claim"), o), to).rejects.toBeInstanceOf(simplefin.SimpleFinSetupTokenError);
      await expect(new simplefin.SimpleFINClient("https://u:p@bridge.example/sf", o).fetchAccounts(), to).rejects.toThrow();
    }
    expect(t.hits).toBe(0);
  });

  it("never repeats what the server answered", async () => {
    const base = await serve((_q, r) => r.writeHead(500).end("REMOTE-TEXT"));
    const o = { fetchImpl: requestOnce, redirectPauseMs: 0 };
    const claim = await simplefin.exchangeSetupToken(token(`${base}/claim`), o).catch((e) => e);
    const sync = await new simplefin.SimpleFINClient(`${base}/sf`, o).fetchAccounts().catch((e) => e);
    for (const e of [claim, sync]) {
      expect(e.message).toContain("HTTP 500");
      expect(e.message).not.toContain("REMOTE-TEXT");
    }
  });

  it("the app passes the guarded fetch to both calls", () => {
    const src = readFileSync(join(__dirname, "../src/lib/external-import/simplefin-orchestrator.ts"), "utf8");
    expect(src).toContain("exchangeSetupToken(setupToken, { fetchImpl: simplefinFetch })");
    expect(src).toContain("new simplefin.SimpleFINClient(creds.accessUrl, { fetchImpl: simplefinFetch })");
    expect(src.match(/exchangeSetupToken\(|SimpleFINClient\(/g)).toHaveLength(2);
  });
});

describe("PF_SIMPLEFIN_ALLOW_PRIVATE", () => {
  it("is off by default and ignored on the hosted service", () => {
    expect(simplefinPrivateAllowed({})).toBe(false);
    expect(simplefinPrivateAllowed({ PF_SIMPLEFIN_ALLOW_PRIVATE: "false" })).toBe(false);
    expect(simplefinPrivateAllowed({ PF_SIMPLEFIN_ALLOW_PRIVATE: "true" })).toBe(true);
    expect(simplefinPrivateAllowed({ PF_SIMPLEFIN_ALLOW_PRIVATE: "true", APP_URL: "https://dev.finlynq.com" })).toBe(false);
  });
  it("lets a self-hosted server use one on its own network", async () => {
    vi.stubEnv("PF_SIMPLEFIN_ALLOW_PRIVATE", "true");
    vi.stubEnv("PF_CLOUD", "0");
    const base = await serve((_q, r) => r.end("http://u:p@127.0.0.1/sf"));
    expect(await simplefin.exchangeSetupToken(token(`${base}/claim`), { fetchImpl: simplefinFetch })).toBe("http://u:p@127.0.0.1/sf");
  });
});

describe("requestOnce behaves like fetch", () => {
  it("follows a long redirect chain with the client, keeping method, query and credentials", async () => {
    const seen: string[] = [];
    const base = await serve((q, r) => {
      seen.push(`${q.method} ${q.url} ${q.headers.authorization}`);
      if (seen.length <= 30) r.writeHead(307, { Location: q.url! }).end("wait");
      else r.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ errors: [], accounts: [] }));
    });
    const c = new simplefin.SimpleFINClient(`${base.replace("//", "//user:secret@")}/sf`, { fetchImpl: requestOnce, redirectPauseMs: 0 });
    expect((await c.fetchAccounts({ startDate: 1700000000 })).accounts).toEqual([]);
    expect(seen).toHaveLength(31);
    expect(new Set(seen)).toEqual(new Set([`GET /sf/accounts?start-date=1700000000 Basic ${Buffer.from("user:secret").toString("base64")}`]));
  });
  it("stops an answer that is too large", async () => {
    const base = await serve((_q, r) => r.end("x".repeat(5000)));
    await expect(requestOnce(base, {}, { maxBytes: 1000 })).rejects.toThrow(/too large/);
  });
  it("the timeout covers a stalled body and reads as an abort", async () => {
    const base = await serve((_q, r) => { r.writeHead(200); r.write("{"); });
    await expect(new simplefin.SimpleFINClient(`${base}/sf`, { fetchImpl: requestOnce, timeoutMs: 200 }).fetchAccounts()).rejects.toMatchObject({ httpStatus: 504 });
  });
  it("handles an empty 204", async () => {
    const base = await serve((_q, r) => r.writeHead(204).end());
    expect((await requestOnce(base)).status).toBe(204);
  });
});
