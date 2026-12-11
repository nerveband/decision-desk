import crypto from "node:crypto";
import http from "node:http";
import { URL } from "node:url";
import {
  DeskRelayDecisionInputSchema,
  type DeskSnapshot,
} from "../../shared/contracts";
import {
  buildPwaAppHtml,
  buildPwaAppScript,
  buildPwaLoginHtml,
  buildPwaManifest,
  buildServiceWorkerScript,
} from "./pwa-html";
import { generateDeskIconPng } from "./pwa-icons";

export interface PwaServerConfig {
  enabled: boolean;
  host: string;
  port: number;
  authToken: string;
  publicOrigin?: string;
  paseoUrl: string;
}

export interface PwaServerStatus {
  enabled: boolean;
  running: boolean;
  boundHost: string | null;
  port: number;
  url: string | null;
  authRequired: boolean;
  warning: string | null;
  error: string | null;
  paseoUrl: string;
}

export interface PwaServerDeps {
  getSnapshot: (includeDone: boolean) => Promise<DeskSnapshot>;
  relayDecision: (input: ReturnType<typeof DeskRelayDecisionInputSchema.parse>) => Promise<Record<string, unknown>>;
  syncNow: (force: boolean) => Promise<Record<string, unknown>>;
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function timingSafeEqualsStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super("Request body too large.");
    this.name = "PayloadTooLargeError";
  }
}

async function readBodyLimited(req: http.IncomingMessage, maxBytes = 128 * 1024): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        req.resume();
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function parsePublicOrigin(raw: string | undefined): { host: string; isHttps: boolean } | null {
  const clean = (raw ?? "").trim();
  if (!clean) return null;
  try {
    const u = new URL(clean);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return { host: u.host.toLowerCase(), isHttps: u.protocol === "https:" };
  } catch {
    return null;
  }
}

function isAllowedHostHeader(
  hostHeader: string | undefined,
  port: number,
  publicOriginHost: string | null,
): boolean {
  if (!hostHeader) return false;
  const normalized = hostHeader.trim().toLowerCase();
  const allowed = new Set<string>([
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    `[::1]:${port}`,
    "127.0.0.1",
    "localhost",
    "[::1]",
  ]);
  if (publicOriginHost) {
    allowed.add(publicOriginHost);
  }
  return allowed.has(normalized);
}

interface ListenerRuntimeState {
  token: string;
  paseoUrl: string;
  publicOriginHost: string | null;
  port: number;
  secureCookie: boolean;
}

export function createPwaCompanionServer(deps: PwaServerDeps) {
  let server: http.Server | null = null;
  let currentKey = "";
  let listenerState: ListenerRuntimeState | null = null;
  let lifecycleChain: Promise<void> = Promise.resolve();

  let status: PwaServerStatus = {
    enabled: false,
    running: false,
    boundHost: null,
    port: 6777,
    url: null,
    authRequired: false,
    warning: null,
    error: null,
    paseoUrl: "",
  };

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = lifecycleChain.then(fn, fn);
    lifecycleChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function sessionDigest(token: string): string {
    return crypto.createHash("sha256").update(`decision-desk-pwa:${token}`).digest("hex");
  }

  function hasValidBearer(req: http.IncomingMessage, token: string): boolean {
    if (!token) return false;
    const authHeader = req.headers.authorization ?? "";
    if (!authHeader.startsWith("Bearer ")) return false;
    const provided = authHeader.slice(7).trim();
    return timingSafeEqualsStr(provided, token);
  }

  function isAuthorized(req: http.IncomingMessage, runtime: ListenerRuntimeState): boolean {
    if (!runtime.token) return true;
    if (hasValidBearer(req, runtime.token)) return true;
    const cookies = parseCookies(req.headers.cookie);
    const expectedDigest = sessionDigest(runtime.token);
    if (cookies.dd_pwa_session && timingSafeEqualsStr(cookies.dd_pwa_session, expectedDigest)) {
      return true;
    }
    return false;
  }

  function isTrustedMutationOrigin(req: http.IncomingMessage, runtime: ListenerRuntimeState): boolean {
    // Explicit Bearer-authenticated API callers do not need a browser Origin header
    if (runtime.token && hasValidBearer(req, runtime.token)) {
      return true;
    }
    const origin = req.headers.origin;
    const host = req.headers.host;
    if (!origin || !host) return false;
    if (!isAllowedHostHeader(host, runtime.port, runtime.publicOriginHost)) return false;
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
      return parsed.host.toLowerCase() === host.trim().toLowerCase();
    } catch {
      return false;
    }
  }

  function setSecurityHeaders(res: http.ServerResponse, isHtml = false) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (isHtml) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
  }

  async function handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    runtime: ListenerRuntimeState,
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const hostHeader = req.headers.host;
    if (!isAllowedHostHeader(hostHeader, runtime.port, runtime.publicOriginHost)) {
      setSecurityHeaders(res);
      res.writeHead(421, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Untrusted Host header" }));
      return;
    }

    const parsedUrl = new URL(req.url ?? "/", `http://${hostHeader ?? "127.0.0.1"}`);
    const pathname = parsedUrl.pathname;

    // Public static PWA assets needed by browser install flow before auth cookie exists
    if (method === "GET" && pathname === "/manifest.webmanifest") {
      setSecurityHeaders(res);
      res.writeHead(200, {
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      });
      res.end(JSON.stringify(buildPwaManifest(), null, 2));
      return;
    }

    if (method === "GET" && pathname === "/sw.js") {
      setSecurityHeaders(res);
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
        "Service-Worker-Allowed": "/",
      });
      res.end(buildServiceWorkerScript());
      return;
    }

    if (method === "GET" && pathname === "/app.js") {
      setSecurityHeaders(res);
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(buildPwaAppScript());
      return;
    }

    if (
      method === "GET" &&
      (pathname === "/icon-192.png" ||
        pathname === "/icon-512.png" ||
        pathname === "/apple-touch-icon.png")
    ) {
      const size =
        pathname === "/icon-512.png" ? 512 : pathname === "/apple-touch-icon.png" ? 180 : 192;
      const png = generateDeskIconPng(size);
      setSecurityHeaders(res);
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Length": String(png.length),
        "Cache-Control": "public, max-age=86400",
      });
      res.end(png);
      return;
    }

    if (method === "GET" && pathname === "/api/health") {
      setSecurityHeaders(res);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ ok: true, authRequired: Boolean(runtime.token) }));
      return;
    }

    // Auth endpoints
    if (method === "POST" && pathname === "/api/auth/login") {
      if (!isTrustedMutationOrigin(req, runtime)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Cross-origin login blocked");
        return;
      }
      const raw = await readBodyLimited(req, 8 * 1024);
      const form = new URLSearchParams(raw);
      const provided = (form.get("token") ?? "").trim();
      if (runtime.token && timingSafeEqualsStr(provided, runtime.token)) {
        const secureFlag = runtime.secureCookie ? "; Secure" : "";
        setSecurityHeaders(res);
        res.writeHead(303, {
          Location: "/",
          "Set-Cookie": `dd_pwa_session=${encodeURIComponent(sessionDigest(runtime.token))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secureFlag}`,
        });
        res.end();
        return;
      }
      setSecurityHeaders(res, true);
      res.writeHead(401, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(buildPwaLoginHtml("Invalid token. Check your PWA token in Paseo Settings."));
      return;
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      if (!isTrustedMutationOrigin(req, runtime)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Forbidden origin" }));
        return;
      }
      const secureFlag = runtime.secureCookie ? "; Secure" : "";
      setSecurityHeaders(res);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Set-Cookie": `dd_pwa_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureFlag}`,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // Auth gate for app shell and API
    if (!isAuthorized(req, runtime)) {
      if (pathname.startsWith("/api/")) {
        setSecurityHeaders(res);
        res.writeHead(401, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
        return;
      }
      setSecurityHeaders(res, true);
      res.writeHead(401, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(buildPwaLoginHtml());
      return;
    }

    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      setSecurityHeaders(res, true);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": runtime.token ? "no-store" : "no-cache",
      });
      res.end(buildPwaAppHtml({ paseoUrl: runtime.paseoUrl, authEnabled: Boolean(runtime.token) }));
      return;
    }

    if (method === "GET" && pathname === "/api/snapshot") {
      try {
        const includeDone = parsedUrl.searchParams.get("includeDone") === "1";
        const snap = await deps.getSnapshot(includeDone);
        setSecurityHeaders(res);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": runtime.token ? "private, no-store" : "private, no-cache",
        });
        res.end(JSON.stringify(snap));
      } catch (err) {
        setSecurityHeaders(res);
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : "Snapshot failed",
          }),
        );
      }
      return;
    }

    if (method === "POST" && pathname === "/api/relay") {
      if (!isTrustedMutationOrigin(req, runtime)) {
        setSecurityHeaders(res);
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Untrusted or missing Origin" }));
        return;
      }
      const ct = (req.headers["content-type"] ?? "").toLowerCase();
      if (!ct.includes("application/json")) {
        setSecurityHeaders(res);
        res.writeHead(415, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Content-Type must be application/json" }));
        return;
      }
      try {
        const raw = await readBodyLimited(req);
        const parsedJson: unknown = JSON.parse(raw);
        const validated = DeskRelayDecisionInputSchema.safeParse(parsedJson);
        if (!validated.success) {
          setSecurityHeaders(res);
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              ok: false,
              error: "Invalid relay payload",
              issues: validated.error.issues.map((i) => i.message),
            }),
          );
          return;
        }
        const out = await deps.relayDecision(validated.data);
        setSecurityHeaders(res);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(out));
      } catch (err) {
        setSecurityHeaders(res);
        const code = err instanceof PayloadTooLargeError ? 413 : 400;
        res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : "Invalid JSON payload",
          }),
        );
      }
      return;
    }

    if (method === "POST" && pathname === "/api/sync") {
      if (!isTrustedMutationOrigin(req, runtime)) {
        setSecurityHeaders(res);
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Untrusted or missing Origin" }));
        return;
      }
      const ct = (req.headers["content-type"] ?? "").toLowerCase();
      if (!ct.includes("application/json")) {
        setSecurityHeaders(res);
        res.writeHead(415, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Content-Type must be application/json" }));
        return;
      }
      let force = false;
      try {
        const raw = await readBodyLimited(req, 8 * 1024);
        if (raw.trim()) {
          const parsed: unknown = JSON.parse(raw);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            setSecurityHeaders(res);
            res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "Expected JSON object body" }));
            return;
          }
          const rec = parsed as Record<string, unknown>;
          if (rec.force !== undefined && typeof rec.force !== "boolean") {
            setSecurityHeaders(res);
            res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "Field 'force' must be a boolean" }));
            return;
          }
          force = Boolean(rec.force);
        }
      } catch (err) {
        setSecurityHeaders(res);
        const code = err instanceof PayloadTooLargeError ? 413 : 400;
        res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : "Invalid sync request body",
          }),
        );
        return;
      }
      try {
        const out = await deps.syncNow(force);
        setSecurityHeaders(res);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(out));
      } catch (err) {
        setSecurityHeaders(res);
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : "Sync failed",
          }),
        );
      }
      return;
    }

    setSecurityHeaders(res);
    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
  }

  async function stopUnlocked(): Promise<void> {
    const prev = server;
    server = null;
    currentKey = "";
    listenerState = null;
    status = {
      ...status,
      running: false,
      boundHost: null,
      url: null,
    };
    if (!prev) return;
    await new Promise<void>((resolve) => {
      try {
        prev.closeAllConnections?.();
        prev.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  function stop(): Promise<void> {
    return serialize(() => stopUnlocked());
  }

  function syncConfig(cfg: PwaServerConfig): Promise<PwaServerStatus> {
    return serialize(async () => {
      const cleanToken = cfg.authToken.trim();
      const cleanPaseoUrl = cfg.paseoUrl.trim();
      const requestedHost = cfg.host.trim() || "127.0.0.1";
      const port =
        Number.isInteger(cfg.port) && cfg.port >= 1024 && cfg.port <= 65535 ? cfg.port : 6777;

      if (!cfg.enabled) {
        await stopUnlocked();
        status = {
          enabled: false,
          running: false,
          boundHost: null,
          port,
          url: null,
          authRequired: Boolean(cleanToken),
          warning: null,
          error: null,
          paseoUrl: cleanPaseoUrl,
        };
        return { ...status };
      }

      // Restrict direct HTTP listener strictly to loopback so tokens/cookies never travel cleartext over LAN.
      // Remote phones/tablets should connect over HTTPS via Tailscale Serve or a TLS reverse proxy.
      let warning: string | null = null;
      let bindHost = requestedHost;
      if (!isLoopbackHost(requestedHost)) {
        bindHost = "127.0.0.1";
        warning =
          "Direct HTTP is restricted to loopback (127.0.0.1) to prevent cleartext credential exposure. Expose remotely over HTTPS via tailscale serve.";
      }

      const parsedPublicOrigin = parsePublicOrigin(cfg.publicOrigin);
      const publicOriginHost = parsedPublicOrigin?.host ?? null;
      const secureCookie = Boolean(parsedPublicOrigin?.isHttps);
      const nextKey = `${bindHost}:${port}`;
      if (server && listenerState && currentKey === nextKey && status.running) {
        listenerState.token = cleanToken;
        listenerState.paseoUrl = cleanPaseoUrl;
        listenerState.publicOriginHost = publicOriginHost;
        listenerState.secureCookie = secureCookie;
        status = {
          ...status,
          enabled: true,
          authRequired: Boolean(cleanToken),
          warning,
          paseoUrl: cleanPaseoUrl,
        };
        return { ...status };
      }

      await stopUnlocked();

      const runtime: ListenerRuntimeState = {
        token: cleanToken,
        paseoUrl: cleanPaseoUrl,
        publicOriginHost,
        port,
        secureCookie,
      };

      const nextServer = http.createServer((req, res) => {
        void handleRequest(req, res, runtime).catch((err) => {
          if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : "Internal PWA error",
              }),
            );
          }
        });
      });

      try {
        await new Promise<void>((resolve, reject) => {
          nextServer.once("error", reject);
          nextServer.listen(port, bindHost, () => {
            nextServer.off("error", reject);
            resolve();
          });
        });
        nextServer.on("error", (err) => {
          status = { ...status, error: err.message };
        });

        const addr = nextServer.address();
        const actualPort = typeof addr === "object" && addr ? addr.port : port;
        runtime.port = actualPort;

        server = nextServer;
        listenerState = runtime;
        currentKey = `${bindHost}:${actualPort}`;
        const urlHost = bindHost.includes(":") ? `[${bindHost}]` : bindHost;
        status = {
          enabled: true,
          running: true,
          boundHost: bindHost,
          port: actualPort,
          url: `http://${urlHost}:${actualPort}/`,
          authRequired: Boolean(cleanToken),
          warning,
          error: null,
          paseoUrl: cleanPaseoUrl,
        };
      } catch (err) {
        try {
          nextServer.close();
        } catch {}
        status = {
          enabled: true,
          running: false,
          boundHost: null,
          port,
          url: null,
          authRequired: Boolean(cleanToken),
          warning,
          error: err instanceof Error ? err.message : String(err),
          paseoUrl: cleanPaseoUrl,
        };
      }

      return { ...status };
    });
  }

  async function getStatus(): Promise<PwaServerStatus> {
    await lifecycleChain;
    return { ...status };
  }

  return {
    syncConfig,
    stop,
    getStatus,
  };
}
