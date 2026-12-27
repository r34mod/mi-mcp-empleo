import { Pool } from "pg";
import { APP_SCHEMA_STATEMENTS } from "./schema.js";

let sharedPool: Pool | null = null;
let schemaReadyPromise: Promise<void> | null = null;

export function getDatabaseUrl(): string | undefined {
  const url =
    process.env.DATABASE_URL_POOLED?.trim() ||
    process.env.POSTGRES_PRISMA_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  return url || undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

/**
 * Inicialización perezosa de pg.Pool segura para build-time y Vercel Fluid Compute.
 * Nunca usa wrappers Proxy para mantener compatibilidad total con Better Auth.
 */
export function getPgPool(): Pool | null {
  const connectionString = getDatabaseUrl();
  if (!connectionString) return null;

  if (!sharedPool) {
    const isLocal = /localhost|127\.0\.0\.1/i.test(connectionString);
    sharedPool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
      ssl: isLocal ? undefined : { rejectUnauthorized: false }
    });
  }
  return sharedPool;
}

export async function ensureAppSchema(pool: Pool): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      for (const stmt of APP_SCHEMA_STATEMENTS) {
        await pool.query(stmt);
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}
