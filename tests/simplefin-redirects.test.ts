/**
 * GH #549 — SimpleFIN Bridge redirects, often to the same URL, while it gathers
 * the data. Node's fetch stops at 20 redirects, so the client follows them
 * itself. Runs against real local servers: the point is how Node's fetch
 * behaves, which a fake fetch would not show.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  SimpleFINClient,
  SimpleFinApiError,
  SimpleFinSetupTokenError,
  exchangeSetupToken,
} from "../packages/import-connectors/src/simplefin/client";

type Handler = (req: IncomingMessage, res: ServerResponse, n: number) => void;
const servers: Server[] = [];

async function serve(handler: Handler) {
  const seen: { method: string; url: string; auth: string | undefined }[] = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization });
    handler(req, res, seen.length);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { host: `127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((s) => {
      s.closeAllConnections();
      return new Promise((r) => s.close(r));
    }),
  );
});

const redirect = (res: ServerResponse, location: string, status = 307) =>
  res.writeHead(status, { Location: location }).end("wait");
const accounts = (res: ServerResponse) =>
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ errors: [], accounts: [] }));
const client = (host: string, opts = {}) =>
  new SimpleFINClient(`http://user:secret@${host}/simplefin`, { redirectPauseMs: 0, ...opts });
const AUTH = `Basic ${Buffer.from("user:secret").toString("base64")}`;
const token = (host: string) => Buffer.from(`http://${host}/claim/abc`).toString("base64");

describe("SimpleFIN redirects (GH #549)", () => {
  it("control: Node's own fetch gives up on the same chain", async () => {
    const s = await serve((req, res, n) => (n <= 30 ? redirect(res, req.url!) : accounts(res)));
    await expect(fetch(`http://${s.host}/accounts`)).rejects.toThrow("fetch failed");
  });

  it("follows 30 redirects to the same URL, keeping the query and the credentials", async () => {
    const s = await serve((req, res, n) => (n <= 30 ? redirect(res, `http://${req.headers.host}${req.url}`) : accounts(res)));
    const body = await client(s.host).fetchAccounts({ startDate: 1700000000, pending: true });
    expect(body.accounts).toEqual([]);
    expect(s.seen).toHaveLength(31);
    expect(new Set(s.seen.map((r) => r.url))).toEqual(
      new Set(["/simplefin/accounts?start-date=1700000000&pending=1"]),
    );
    expect(s.seen.every((r) => r.auth === AUTH)).toBe(true);
  });

  it("resolves a relative Location", async () => {
    const s = await serve((_req, res, n) => (n === 1 ? redirect(res, "ready?id=1", 302) : accounts(res)));
    await client(s.host).fetchAccounts();
    expect(s.seen.map((r) => r.url)).toEqual(["/simplefin/accounts", "/simplefin/ready?id=1"]);
  });

  it("never sends the credentials to another host", async () => {
    const other = await serve((_req, res) => accounts(res));
    const s = await serve((_req, res) => redirect(res, `http://${other.host}/data`));
    await client(s.host).fetchAccounts();
    expect(s.seen[0].auth).toBe(AUTH);
    expect(other.seen).toEqual([{ method: "GET", url: "/data", auth: undefined }]);
  });

  it("stops after 100 redirects with the retryable timeout status", async () => {
    const s = await serve((req, res) => redirect(res, req.url!));
    await expect(client(s.host).fetchAccounts()).rejects.toMatchObject({
      name: "SimpleFinApiError",
      httpStatus: 504,
    });
    expect(s.seen).toHaveLength(101);
  });

  it("the overall timeout also ends the pause between tries", async () => {
    const s = await serve((req, res) => redirect(res, req.url!));
    const started = Date.now();
    await expect(
      client(s.host, { redirectPauseMs: 60_000, timeoutMs: 200 }).fetchAccounts(),
    ).rejects.toMatchObject({ httpStatus: 504 });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(s.seen).toHaveLength(1);
  });

  it("refuses to leave https", async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      return new Response(null, { status: 307, headers: { Location: "http://bridge.example/accounts" } });
    };
    await expect(
      new SimpleFINClient("https://u:p@bridge.example/simplefin", { fetchImpl }).fetchAccounts(),
    ).rejects.toBeInstanceOf(SimpleFinApiError);
    expect(calls).toHaveLength(1);
  });

  it("reports 403 and 402 after a redirect as before", async () => {
    for (const status of [403, 402]) {
      const s = await serve((req, res, n) => (n === 1 ? redirect(res, req.url!) : res.writeHead(status).end("no")));
      await expect(client(s.host).fetchAccounts()).rejects.toMatchObject({ httpStatus: status });
    }
  });

  it("the setup-token claim follows them too, still as a POST", async () => {
    const access = "https://u:p@bridge.example/simplefin";
    const s = await serve((req, res, n) => (n <= 30 ? redirect(res, req.url!) : res.writeHead(200).end(access)));
    expect(await exchangeSetupToken(token(s.host), { redirectPauseMs: 0 })).toBe(access);
    expect(s.seen).toHaveLength(31);
    expect(s.seen.every((r) => r.method === "POST")).toBe(true);
  });

  it("a claim that never finishes is a setup error the user can read", async () => {
    const s = await serve((req, res) => redirect(res, req.url!));
    await expect(exchangeSetupToken(token(s.host), { redirectPauseMs: 0 })).rejects.toBeInstanceOf(
      SimpleFinSetupTokenError,
    );
  });
});
