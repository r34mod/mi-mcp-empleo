export const APP_SCHEMA_STATEMENTS: readonly string[] = [
  // Better Auth core tables (idempotent PostgreSQL DDL compatible with Better Auth v1.x)
  `CREATE TABLE IF NOT EXISTS "user" (
    "id" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL UNIQUE,
    "emailVerified" BOOLEAN NOT NULL DEFAULT FALSE,
    "image" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE TABLE IF NOT EXISTS "session" (
    "id" TEXT PRIMARY KEY,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "token" TEXT NOT NULL UNIQUE,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session"("userId");`,
  `CREATE TABLE IF NOT EXISTS "account" (
    "id" TEXT PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMPTZ,
    "refreshTokenExpiresAt" TIMESTAMPTZ,
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account"("userId");`,
  `CREATE TABLE IF NOT EXISTS "verification" (
    "id" TEXT PRIMARY KEY,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification"("identifier");`,

  // Tablas de dominio de Empleo España IA (aisladas estrictamente por user_id)
  `CREATE TABLE IF NOT EXISTS "user_profiles" (
    "user_id" TEXT PRIMARY KEY REFERENCES "user"("id") ON DELETE CASCADE,
    "profile_json" JSONB NOT NULL,
    "cv_text" TEXT NOT NULL DEFAULT '',
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE TABLE IF NOT EXISTS "tracked_applications" (
    "id" TEXT PRIMARY KEY,
    "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "offer_id" TEXT NOT NULL,
    "offer_fingerprint" TEXT NOT NULL,
    "offer_title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "location" TEXT NOT NULL DEFAULT 'España',
    "sector" TEXT NOT NULL DEFAULT 'otros',
    "apply_url" TEXT,
    "apply_email" TEXT,
    "salary_summary" TEXT,
    "status" TEXT NOT NULL DEFAULT 'guardada',
    "notes" TEXT NOT NULL DEFAULT '',
    "applied_at" TIMESTAMPTZ,
    "next_action_date" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE ("user_id", "offer_fingerprint")
  );`,
  `CREATE INDEX IF NOT EXISTS "tracked_applications_user_idx" ON "tracked_applications"("user_id", "updated_at" DESC);`,
  `CREATE TABLE IF NOT EXISTS "saved_searches" (
    "id" TEXT PRIMARY KEY,
    "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "name" TEXT NOT NULL,
    "query" TEXT,
    "sector" TEXT,
    "municipality" TEXT,
    "radius_km" INTEGER NOT NULL DEFAULT 40,
    "only_direct_email" BOOLEAN NOT NULL DEFAULT FALSE,
    "min_salary_eur" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`,
  `CREATE INDEX IF NOT EXISTS "saved_searches_user_idx" ON "saved_searches"("user_id", "created_at" DESC);`
];
