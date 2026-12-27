import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { betterAuth } from "better-auth";
import { fromNodeHeaders } from "better-auth/node";
import { ensureAppSchema, getDatabaseUrl, getPgPool } from "../db/client.js";
import type { AccountUser } from "../db/types.js";

export interface AuthRuntimeStatus {
  dbEnabled: boolean;
  authEnabled: boolean;
  googleEnabled: boolean;
}

export function getAuthRuntimeStatus(): AuthRuntimeStatus {
  const dbEnabled = Boolean(getDatabaseUrl());
  const googleEnabled = Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
  );
  return {
    dbEnabled,
    authEnabled: dbEnabled,
    googleEnabled
  };
}

function resolveAuthSecret(): string {
  const explicit = process.env.BETTER_AUTH_SECRET?.trim();
  if (explicit && explicit.length >= 16) return explicit;
  // Fallback determinista solo si el usuario aún no definió BETTER_AUTH_SECRET
  const dbUrl = getDatabaseUrl() ?? "local-dev-secret";
  return createHash("sha256").update(`mi-mcp-empleo-auth::${dbUrl}`).digest("hex");
}

function createAuthInstance() {
  const pool = getPgPool();
  if (!pool) return null;

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const baseURL = process.env.BETTER_AUTH_URL?.trim() || undefined;

  return betterAuth({
    database: pool,
    secret: resolveAuthSecret(),
    baseURL,
    basePath: "/api/auth",
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: 8
    },
    ...(googleClientId && googleClientSecret
      ? {
          socialProviders: {
            google: {
              clientId: googleClientId,
              clientSecret: googleClientSecret
            }
          }
        }
      : {}),
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60
      }
    },
    trustedOrigins: [
      "https://mi-mcp-empleo.vercel.app",
      "https://*.vercel.app",
      "http://127.0.0.1:3334",
      "http://localhost:3334"
    ]
  });
}

type BetterAuthInstance = NonNullable<ReturnType<typeof createAuthInstance>>;
let sharedAuth: BetterAuthInstance | null = null;

export function getBetterAuth(): BetterAuthInstance | null {
  if (!sharedAuth) {
    sharedAuth = createAuthInstance();
  }
  return sharedAuth;
}

function resolveRequestOrigin(req: IncomingMessage): string {
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string"
      ? protoHeader.split(",")[0]!.trim()
      : process.env.VERCEL
        ? "https"
        : "http";
  const host =
    (typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"].split(",")[0]!.trim()
      : undefined) ||
    req.headers.host ||
    "127.0.0.1:3334";
  return `${proto}://${host}`;
}

async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const origin = resolveRequestOrigin(req);
  const fullUrl = new URL(req.url ?? "/", origin);
  const method = (req.method ?? "GET").toUpperCase();
  const headers = fromNodeHeaders(req.headers);

  if (method === "GET" || method === "HEAD") {
    return new Request(fullUrl, { method, headers });
  }

  // En Vercel Functions, req.body puede venir pre-parseado y el stream ya drenado
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  let body: string | Uint8Array | undefined;
  if (preParsed !== undefined && preParsed !== null) {
    if (Buffer.isBuffer(preParsed)) {
      body = new Uint8Array(preParsed);
    } else if (typeof preParsed === "string") {
      body = preParsed;
    } else {
      body = JSON.stringify(preParsed);
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
    }
  } else {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    if (chunks.length > 0) {
      body = new Uint8Array(Buffer.concat(chunks));
    }
  }

  return new Request(fullUrl, { method, headers, body });
}

/**
 * Maneja todas las rutas `/api/auth/*` (Google OAuth, email/password, logout, sesión)
 * de forma compatible tanto con Node http.createServer como con Vercel Serverless Functions.
 */
export async function handleBetterAuthRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const pool = getPgPool();
  const auth = getBetterAuth();
  if (!pool || !auth) return false;

  await ensureAppSchema(pool);
  const webReq = await toWebRequest(req);
  const webRes = await auth.handler(webReq);

  const setCookies =
    typeof webRes.headers.getSetCookie === "function" ? webRes.headers.getSetCookie() : [];

  const outHeaders: Record<string, string | string[]> = {};
  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    outHeaders[key] = value;
  });
  if (setCookies.length > 0) {
    outHeaders["set-cookie"] = setCookies;
  }

  res.writeHead(webRes.status, outHeaders);
  const arrayBuf = await webRes.arrayBuffer();
  res.end(Buffer.from(arrayBuf));
  return true;
}

/**
 * Extrae el usuario autenticado de la cookie de sesión Better Auth.
 * Devuelve null si no hay sesión válida o si la DB no está configurada.
 */
export async function getSessionUser(req: IncomingMessage): Promise<AccountUser | null> {
  const pool = getPgPool();
  const auth = getBetterAuth();
  if (!pool || !auth) return null;

  try {
    await ensureAppSchema(pool);
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers)
    });
    if (!session?.user) return null;
    return {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      image: session.user.image ?? null
    };
  } catch {
    return null;
  }
}
