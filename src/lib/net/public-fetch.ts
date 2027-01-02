/**
 * Requests to an address a user gave us. SERVER ONLY.
 *
 * Shared by the logo fetch and the SimpleFIN connection:
 *   - https only, and a literal IP in the URL must itself be public (Node never
 *     calls `lookup` for a literal, so it is checked up front);
 *   - every DNS answer must be a public address, checked INSIDE the socket's
 *     own lookup so the address connected to is the one checked;
 *   - redirects are NOT followed: the caller follows them, and each hop comes
 *     back through here.
 */

import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

const MAX_RESPONSE_BYTES = 50 * 1024 * 1024;

function blockList(subnets: Array<[string, number]>, family: "ipv4" | "ipv6"): net.BlockList {
  const list = new net.BlockList();
  for (const [base, bits] of subnets) list.addSubnet(base, bits, family);
  return list;
}

const BLOCKED_V4 = blockList(
  [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
    ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
    ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
    ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
  ],
  "ipv4",
);
const V4_MAPPED = blockList([["::ffff:0:0", 96]], "ipv6");
/** The only range handed out for global unicast; everything else is refused. */
const GLOBAL_V6 = blockList([["2000::", 3]], "ipv6");
/** Inside 2000::/3 but not ordinary hosts: Teredo, documentation, 6to4. */
const BLOCKED_V6 = blockList([["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]], "ipv6");

/** True only for a globally routable unicast address. Pure. */
export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return !BLOCKED_V4.check(ip, "ipv4");
  if (family !== 6 || ip.includes("%")) return false;
  // BlockList compares an IPv4-mapped address against the IPv4 rules.
  if (V4_MAPPED.check(ip, "ipv6")) return !BLOCKED_V4.check(ip, "ipv6");
  return GLOBAL_V6.check(ip, "ipv6") && !BLOCKED_V6.check(ip, "ipv6");
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** A dns lookup that refuses any non-public answer; used as the socket's own lookup. */
export function guardedLookup(hostname: string, options: dns.LookupOptions | number | undefined, cb: LookupCb): void {
  const opts = typeof options === "object" && options ? options : {};
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return cb(err, "");
    const list = addresses as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
      const e = new Error("That address is not a public website.") as NodeJS.ErrnoException;
      e.code = "EPRIVATE";
      return cb(e, "");
    }
    if (opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

/** True when the URL itself can be asked: https, and not a private literal IP. Pure. */
export function isPublicHttpsUrl(input: string): boolean {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return net.isIP(host) === 0 || isPublicAddress(host);
}

/**
 * One request over node:http(s), answered as a fetch `Response`. The body is
 * read in full (up to `maxBytes`) before this resolves, so the caller's signal
 * covers it too. Exported for tests; app code uses `publicFetch`.
 */
export async function requestOnce(
  url: string,
  init: RequestInit = {},
  opts: { lookup?: typeof guardedLookup; maxBytes?: number } = {},
): Promise<Response> {
  const maxBytes = opts.maxBytes ?? MAX_RESPONSE_BYTES;
  const signal = init.signal ?? undefined;
  const target = new URL(url);
  const request = target.protocol === "https:" ? https.request : http.request;
  try {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = request(
        target,
        {
          method: init.method ?? "GET",
          headers: {
            "User-Agent": "Finlynq",
            Accept: "*/*",
            // Nothing here decompresses.
            "Accept-Encoding": "identity",
            ...(init.headers as Record<string, string> | undefined),
          },
          signal,
          // No pooled socket: every connection goes through the lookup above.
          agent: false,
          ...(opts.lookup ? { lookup: opts.lookup as unknown as net.LookupFunction } : {}),
        },
        resolve,
      );
      req.on("error", reject);
      req.end();
    });
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of res as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > maxBytes) throw new Error("The response is too large.");
      chunks.push(chunk);
    }
    const headers = new Headers();
    for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
    const status = res.statusCode ?? 0;
    const bodyAllowed = status !== 204 && status !== 205 && status !== 304;
    return new Response(bodyAllowed ? Buffer.concat(chunks) : null, { status, headers });
  } catch (err) {
    // Aborting mid-body surfaces as a socket error; report the abort, as fetch does.
    if (signal?.aborted) throw signal.reason;
    throw err;
  }
}

/** One https request to a public address. Does not follow redirects. */
export async function publicFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!isPublicHttpsUrl(url)) {
    const e = new Error("Only public https addresses are supported.") as NodeJS.ErrnoException;
    e.code = "EPRIVATE";
    throw e;
  }
  return requestOnce(url, init, { lookup: guardedLookup });
}
