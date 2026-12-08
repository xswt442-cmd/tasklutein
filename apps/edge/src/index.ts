/**
 * Cloudflare Worker: the only public app entrypoint.
 * Web API requests are authenticated by Cloudflare Access; static Web assets are
 * public. MCP requests use personal Agent Bearer keys and are restricted to the
 * dedicated MCP hostname.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export type EdgeEnv = Omit<Env, "ASSETS"> & {
  ASSETS: Pick<Fetcher, "fetch">;
  ORIGIN_URL?: string;
  ORIGIN_GATEWAY_TOKEN?: string;
  WEB_HOST?: string;
  MCP_HOST?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  PREVIEW_AUTH_SECRET?: string;
};

type AccessConfig = {
  issuer: string;
  audience: string;
  jwks: ReturnType<typeof createRemoteJWKSet>;
};

type VerifiedGatewayConfig = {
  webHost: string;
  mcpHost: string;
  access?: AccessConfig;
  previewAuthSecret?: string;
};

type PreviewUserRole = "owner" | "member";

const PREVIEW_COOKIE_NAME = "tasklutein_preview_session";
const PREVIEW_ISSUER = "https://preview-auth.tasklutein.local";
const PREVIEW_IDENTITIES: Record<PreviewUserRole, { issuer: string; subject: string; email: string }> = {
  owner: { issuer: PREVIEW_ISSUER, subject: "preview-owner", email: "preview-owner@example.test" },
  member: { issuer: PREVIEW_ISSUER, subject: "preview-member", email: "preview-member@example.test" },
};

const GATEWAY_HEADER = "X-Tasklutein-Gateway";
const INTERNAL_IDENTITY_HEADERS = [
  "X-Tasklutein-Access-Issuer",
  "X-Tasklutein-Access-Subject",
  "X-Tasklutein-Access-Email",
];
const MAX_REST_REQUEST_BYTES = 64 * 1024;
const MAX_MCP_REQUEST_BYTES = 1024 * 1024;
const WORKSPACE_SELECTION_HEADER = "x-tasklutein-workspace-id";
const accessJwksByIssuer = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
const ALLOWED_HEADERS = new Set([
  "authorization",
  "content-type",
  "accept",
  "accept-language",
  "mcp-protocol-version",
  "mcp-session-id",
  "last-event-id",
  "origin",
  "x-request-id",
]);

function gatewayError(
  detail: string,
  status: number,
  requestId: string,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Request-ID", requestId);
  return Response.json({ detail, code: detail, request_id: requestId }, { status, headers });
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1";
}

function isAllowedOrigin(address: string): URL | undefined {
  try {
    const url = new URL(address);
    const local = isLocalHostname(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return;
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return;
    return url;
  } catch {
    return undefined;
  }
}

function resolveRequestHost(request: Request, incoming: URL): string | undefined {
  const hostHeader = request.headers.get("Host");
  if (!hostHeader) return incoming.hostname.toLowerCase();
  if (hostHeader.includes(",")) return;
  try {
    const parsed = new URL(`${incoming.protocol}//${hostHeader}`);
    if (
      parsed.pathname !== "/" ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.host.toLowerCase() !== incoming.host.toLowerCase()
    ) {
      return;
    }
    return parsed.hostname.toLowerCase();
  } catch {
    return;
  }
}

function accessConfig(env: EdgeEnv): AccessConfig | undefined {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return;
  const domain = env.ACCESS_TEAM_DOMAIN.replace(/\/$/, "");
  let parsed: URL;
  try {
    parsed = new URL(domain.includes("://") ? domain : `https://${domain}`);
  } catch {
    return;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash ||
    parsed.username ||
    parsed.password
  ) {
    return;
  }
  const issuer = parsed.origin;
  let jwks = accessJwksByIssuer.get(issuer);
  if (!jwks) {
    // Access signing keys are public and rotate; jose refreshes this resolver's
    // cache without retaining request-specific identity between Worker calls.
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    accessJwksByIssuer.set(issuer, jwks);
  }
  return {
    issuer,
    audience: env.ACCESS_AUD,
    jwks,
  };
}

function isPreviewAuthEnabled(env: EdgeEnv, webHost: string): boolean {
  const secret = env.PREVIEW_AUTH_SECRET;
  if (!secret || secret.length < 32 || secret.startsWith("REPLACE_WITH")) return false;
  return webHost.includes(".preview.") || isLocalHostname(webHost);
}

function validateGatewayConfig(env: EdgeEnv): VerifiedGatewayConfig | undefined {
  if (!env.WEB_HOST || !env.MCP_HOST) return;
  const webHost = env.WEB_HOST.toLowerCase();
  const mcpHost = env.MCP_HOST.toLowerCase();
  if (webHost === mcpHost) return;
  if (isPreviewAuthEnabled(env, webHost)) {
    return {
      webHost,
      mcpHost,
      access: accessConfig(env),
      previewAuthSecret: env.PREVIEW_AUTH_SECRET!,
    };
  }
  const access = accessConfig(env);
  if (!access) return;
  return { webHost, mcpHost, access };
}

function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function toBase64Url(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let binary = "";
  for (const byte of arr) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function importPreviewHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

const PREVIEW_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const PREVIEW_LOGIN_MAX_BYTES = 8 * 1024;

async function readRequestTextLimited(
  request: Request,
  maxBytes: number,
): Promise<{ text: string } | { tooLarge: true }> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    return { tooLarge: true };
  }
  if (!request.body) return { text: "" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(merged) };
}

async function signPreviewUser(
  user: PreviewUserRole,
  secret: string,
  exp = Math.floor(Date.now() / 1000) + PREVIEW_SESSION_TTL_SECONDS,
): Promise<string> {
  const key = await importPreviewHmacKey(secret);
  const payload = `${user}.${exp}`;
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${toBase64Url(sig)}`;
}

async function verifyPreviewCookie(
  cookieHeader: string | null,
  secret: string,
): Promise<{ issuer: string; subject: string; email: string } | undefined> {
  if (!cookieHeader) return;
  const nowSec = Math.floor(Date.now() / 1000);
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name !== PREVIEW_COOKIE_NAME) continue;
    const value = part.slice(eq + 1).trim();
    const parts = value.split(".");
    if (parts.length !== 3) return;
    const [user, expText] = parts;
    if (user !== "owner" && user !== "member") return;
    if (!/^\d+$/.test(expText)) return;
    const exp = Number(expText);
    if (!Number.isSafeInteger(exp) || exp <= nowSec) return;
    const expected = await signPreviewUser(user, secret, exp);
    if (constantTimeEqual(value, expected)) return PREVIEW_IDENTITIES[user];
    return;
  }
  return;
}

function verifyPreviewHeader(
  request: Request,
  secret: string,
): { issuer: string; subject: string; email: string } | undefined {
  const key = request.headers.get("X-Tasklutein-Preview-Key");
  if (!key || !constantTimeEqual(key, secret)) return;
  const user = request.headers.get("X-Tasklutein-Preview-User") ?? "owner";
  if (user !== "owner" && user !== "member") return;
  return PREVIEW_IDENTITIES[user];
}

function previewLoginHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Tasklutein Preview 登录</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f4f7f1; color: #163326; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 1rem; }
  form { width: 100%; max-width: 360px; background: #fff; border: 1px solid #dde6d8; border-radius: 16px; padding: 1.5rem; box-shadow: 0 5px 28px rgb(22 51 38 / 5%); }
  h1 { margin: 0 0 0.5rem; font-size: 1.25rem; }
  p { margin: 0 0 1rem; font-size: 0.85rem; color: #586b60; }
  label { display: block; font-size: 0.85rem; font-weight: 600; margin-bottom: 0.75rem; }
  input, select { width: 100%; box-sizing: border-box; margin-top: 0.35rem; padding: 0.6rem 0.75rem; border: 1px solid #dde6d8; border-radius: 0.65rem; font-size: 0.9rem; }
  button { width: 100%; padding: 0.7rem; border: 0; border-radius: 0.65rem; background: #0b7a5e; color: #fff; font-weight: 600; font-size: 0.9rem; cursor: pointer; }
</style>
</head>
<body>
  <form method="POST" action="/__preview/login">
    <h1>Preview 测试登录</h1>
    <p>仅限预览环境使用。可随时切换测试账号身份。</p>
    <p style="font-size: 0.78rem; color: #6b7c72;">日常使用不需要在这里手输密钥：直接打开带 <code>?key=…&amp;as=owner</code> 的链接即可一键进入，Cookie 有效期 30 天。</p>
    <label>预览密钥
      <input type="password" name="key" required autocomplete="current-password" placeholder="输入 PREVIEW_AUTH_SECRET" />
    </label>
    <label>测试身份
      <select name="as">
        <option value="owner">Owner（preview-owner@example.test）</option>
        <option value="member">Member（preview-member@example.test）</option>
      </select>
    </label>
    <button type="submit">进入 Preview 工作区</button>
  </form>
</body>
</html>`;
}

async function handlePreviewAuthEndpoint(
  request: Request,
  incoming: URL,
  secret: string,
  requestId: string,
): Promise<Response | undefined> {
  if (incoming.pathname === "/__preview/logout" || incoming.pathname === "/cdn-cgi/access/logout") {
    const secure = incoming.protocol === "https:" ? "; Secure" : "";
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Set-Cookie": `${PREVIEW_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-ID": requestId,
      },
    });
  }
  if (incoming.pathname !== "/__preview/login") return;

  if (request.method === "GET" && !incoming.searchParams.has("key")) {
    return new Response(previewLoginHtml(), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-ID": requestId,
      },
    });
  }

  let key = "";
  let asUser = "owner";
  if (request.method === "GET") {
    key = incoming.searchParams.get("key") ?? "";
    asUser = incoming.searchParams.get("as") ?? "owner";
  } else if (request.method === "POST") {
    const bodyResult = await readRequestTextLimited(request, PREVIEW_LOGIN_MAX_BYTES);
    if ("tooLarge" in bodyResult) {
      return gatewayError("request_too_large", 413, requestId);
    }
    const ct = request.headers.get("Content-Type") ?? "";
    if (ct.includes("application/json")) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(bodyResult.text);
      } catch {
        parsed = null;
      }
      const body =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as { key?: unknown; as?: unknown })
          : {};
      key = typeof body.key === "string" ? body.key : "";
      asUser = typeof body.as === "string" ? body.as : "owner";
    } else {
      const params = new URLSearchParams(bodyResult.text);
      key = params.get("key") ?? "";
      asUser = params.get("as") ?? "owner";
    }
  } else {
    return gatewayError("method_not_allowed", 405, requestId);
  }

  if (!key || !constantTimeEqual(key, secret)) {
    return gatewayError("unauthorized", 401, requestId);
  }
  if (asUser !== "owner" && asUser !== "member") {
    return gatewayError("invalid_preview_user", 400, requestId);
  }

  const signed = await signPreviewUser(asUser, secret);
  const secure = incoming.protocol === "https:" ? "; Secure" : "";
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/",
      "Set-Cookie": `${PREVIEW_COOKIE_NAME}=${signed}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${PREVIEW_SESSION_TTL_SECONDS}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-ID": requestId,
    },
  });
}

async function verifiedAccessIdentity(
  request: Request,
  access: AccessConfig,
  resolveKey?: JWTVerifyGetKey,
): Promise<{ issuer: string; subject: string; email: string } | undefined> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return;
  try {
    const { payload, protectedHeader } = await jwtVerify(token, resolveKey ?? access.jwks, {
      issuer: access.issuer,
      audience: access.audience,
      algorithms: ["RS256"],
      requiredClaims: ["iss", "aud", "exp", "sub"],
    });
    if (
      protectedHeader.alg !== "RS256" ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.email !== "string" ||
      !payload.email
    ) {
      return;
    }
    return { issuer: access.issuer, subject: payload.sub, email: payload.email };
  } catch {
    return;
  }
}

function buildUpstreamRequest(
  request: Request,
  target: URL,
  gatewayToken: string,
  requestId: string,
  isWeb: boolean,
  identity?: { issuer: string; subject: string; email: string },
): Request {
  const upstreamRequest = new Request(target.toString(), request);
  for (const name of [...upstreamRequest.headers.keys()]) {
    const normalizedName = name.toLowerCase();
    const allowedWorkspaceSelection = isWeb && normalizedName === WORKSPACE_SELECTION_HEADER;
    if (!ALLOWED_HEADERS.has(normalizedName) && !allowedWorkspaceSelection) {
      upstreamRequest.headers.delete(name);
    }
  }
  for (const name of INTERNAL_IDENTITY_HEADERS) upstreamRequest.headers.delete(name);
  if (identity) {
    upstreamRequest.headers.set(INTERNAL_IDENTITY_HEADERS[0], identity.issuer);
    upstreamRequest.headers.set(INTERNAL_IDENTITY_HEADERS[1], identity.subject);
    upstreamRequest.headers.set(INTERNAL_IDENTITY_HEADERS[2], identity.email);
  }
  if (isWeb) upstreamRequest.headers.delete("authorization");
  upstreamRequest.headers.set(GATEWAY_HEADER, gatewayToken);
  upstreamRequest.headers.set("X-Request-ID", requestId);
  return upstreamRequest;
}

async function forwardToOrigin(
  upstreamRequest: Request,
  requestId: string,
  fetchOrigin: (request: Request, init?: RequestInit) => Promise<Response>,
): Promise<Response> {
  try {
    const upstream = await fetchOrigin(upstreamRequest, { redirect: "manual" });
    if (upstream.status >= 300 && upstream.status < 400) {
      return gatewayError("origin_redirect_rejected", 502, requestId);
    }
    const headers = new Headers(upstream.headers);
    headers.delete("set-cookie");
    headers.delete("server");
    headers.delete("x-powered-by");
    headers.delete("access-control-allow-origin");
    headers.delete("access-control-allow-credentials");
    headers.set("Cache-Control", "no-store");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Request-ID", requestId);
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers,
    });
  } catch {
    return gatewayError("origin_unavailable", 502, requestId);
  }
}

export async function proxyGateway(
  request: Request,
  env: EdgeEnv,
  fetchOrigin: (request: Request, init?: RequestInit) => Promise<Response> = fetch,
  resolveAccessKey?: JWTVerifyGetKey,
): Promise<Response> {
  const incoming = new URL(request.url);
  const requestId = crypto.randomUUID();
  if (incoming.protocol === "http:" && !isLocalHostname(incoming.hostname)) {
    incoming.protocol = "https:";
    return new Response(null, {
      status: 308,
      headers: {
        Location: incoming.toString(),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-ID": requestId,
      },
    });
  }

  const config = validateGatewayConfig(env);
  if (!config) return gatewayError("gateway_not_configured", 503, requestId);

  const host = resolveRequestHost(request, incoming);
  if (!host) return gatewayError("invalid_host", 400, requestId);

  const isWeb = host === config.webHost;
  const isMcp = host === config.mcpHost;
  if (!isWeb && !isMcp) return gatewayError("host_not_allowed", 404, requestId);

  let forwardPath = incoming.pathname;
  if (isMcp) {
    if (incoming.pathname !== "/mcp") return gatewayError("path_not_allowed", 404, requestId);
  } else {
    if (config.previewAuthSecret) {
      const authResponse = await handlePreviewAuthEndpoint(
        request,
        incoming,
        config.previewAuthSecret,
        requestId,
      );
      if (authResponse) return authResponse;
    }
    if (incoming.pathname === "/mcp" || incoming.pathname.startsWith("/mcp/")) {
      return gatewayError("path_not_allowed", 404, requestId);
    }
    if (incoming.pathname === "/api" || incoming.pathname.startsWith("/api/")) {
      const normalized = incoming.pathname.replace(/\/+$/, "");
      if (normalized === "/api") {
        return gatewayError("path_not_allowed", 404, requestId);
      }
      forwardPath = normalized;
    } else {
      return env.ASSETS.fetch(request);
    }
  }

  const isHealth = isWeb && forwardPath === "/api/health";
  const identity =
    isWeb && !isHealth
      ? config.previewAuthSecret
        ? verifyPreviewHeader(request, config.previewAuthSecret) ??
          (await verifyPreviewCookie(request.headers.get("Cookie"), config.previewAuthSecret))
        : await verifiedAccessIdentity(request, config.access!, resolveAccessKey)
      : undefined;
  if (isWeb && forwardPath === "/api/session/login") {
    if (request.method !== "GET") return gatewayError("method_not_allowed", 405, requestId);
    if (!identity && !config.previewAuthSecret) {
      return gatewayError("unauthorized", 401, requestId);
    }
    const redirectTo = config.previewAuthSecret && !identity ? "/__preview/login" : "/";
    return new Response(null, {
      status: 302,
      headers: {
        Location: redirectTo,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Request-ID": requestId,
      },
    });
  }
  if (isWeb && !isHealth && !identity) return gatewayError("unauthorized", 401, requestId);
  if (isMcp && !/^Bearer \S+$/.test(request.headers.get("Authorization") ?? "")) {
    return gatewayError("unauthorized", 401, requestId, { "WWW-Authenticate": "Bearer" });
  }
  const contentLength = Number(request.headers.get("Content-Length"));
  const maxRequestBytes = isMcp ? MAX_MCP_REQUEST_BYTES : MAX_REST_REQUEST_BYTES;
  if (Number.isFinite(contentLength) && contentLength > maxRequestBytes) {
    return gatewayError("request_too_large", 413, requestId);
  }
  if (
    !env.ORIGIN_URL ||
    !env.ORIGIN_GATEWAY_TOKEN ||
    env.ORIGIN_GATEWAY_TOKEN.length < 32 ||
    env.ORIGIN_GATEWAY_TOKEN.startsWith("REPLACE_WITH")
  ) {
    return gatewayError("gateway_not_configured", 503, requestId);
  }

  const origin = isAllowedOrigin(env.ORIGIN_URL);
  if (!origin) return gatewayError("invalid_origin_configuration", 503, requestId);

  const target = new URL(forwardPath + incoming.search, origin);
  const upstreamRequest = buildUpstreamRequest(
    request,
    target,
    env.ORIGIN_GATEWAY_TOKEN,
    requestId,
    isWeb,
    identity,
  );
  return forwardToOrigin(upstreamRequest, requestId, fetchOrigin);
}

export default {
  fetch(request: Request, env: EdgeEnv): Promise<Response> {
    return proxyGateway(request, env);
  },
};
