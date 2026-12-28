import { describe, expect, it, vi } from "vitest";
import { arbeitnowAdapter } from "../src/adapters/arbeitnow.js";
import { PoliteHttpClient } from "../src/adapters/http-client.js";
import { joobleAdapter } from "../src/adapters/jooble.js";
import { createDefaultAdapterRegistry } from "../src/adapters/registry.js";
import type { JobSourceConfig } from "../src/adapters/types.js";
import { AdapterError } from "../src/domain/errors.js";
import { runIndexingPipeline } from "../src/indexer/pipeline.js";
import { normalizeRawOffer } from "../src/normalizer/normalize-offer.js";

describe("Conectores gratuitos Arbeitnow y Jooble", () => {
  it("registra ambos conectores en el AdapterRegistry por defecto", () => {
    const registry = createDefaultAdapterRegistry();
    expect(registry.list()).toEqual(expect.arrayContaining(["arbeitnow", "jooble"]));
  });

  describe("Arbeitnow (sin API key)", () => {
    const source: JobSourceConfig = {
      id: "arbeitnow-espana-remoto",
      company: "Arbeitnow (España y Remoto UE)",
      adapter: "arbeitnow",
      enabled: true,
      board: "es",
      defaultProvince: "Madrid",
      maxPostings: 20
    };

    it("filtra ofertas de España y remotas accesibles desde España, normaliza con portal_externo y fingerprint estable", async () => {
      const mockFetch: typeof fetch = async (input) => {
        const url = typeof input === "string" ? input : input.toString();
        expect(url).toBe("https://www.arbeitnow.com/api/job-board-api");
        return new Response(
          JSON.stringify({
            data: [
              {
                slug: "senior-backend-barcelona-101",
                company_name: "Iberia Cloud S.L.",
                title: "Senior Backend Software Engineer",
                description: "<p>Desarrollo de APIs en Node.js y TypeScript desde Barcelona.</p>",
                remote: false,
                url: "https://www.arbeitnow.com/view/senior-backend-barcelona-101",
                tags: ["Backend", "TypeScript"],
                job_types: ["Full-time", "Permanent"],
                location: "Barcelona, Spain",
                created_at: 1766822400
              },
              {
                slug: "product-analyst-remote-eu-102",
                company_name: "EuroMetrics GmbH",
                title: "Financial & Business Analyst",
                description: "<p>Remote within Europe (Spain welcome). Full time role.</p>",
                remote: true,
                url: "https://www.arbeitnow.com/view/product-analyst-remote-eu-102",
                tags: ["Remote", "Finance"],
                job_types: ["Full-time"],
                location: "Remote, Europe",
                created_at: 1766826000
              },
              {
                slug: "berlin-onsite-103",
                company_name: "Berlin Local GmbH",
                title: "Office Manager Berlin",
                description: "<p>Presencial en Berlín únicamente.</p>",
                remote: false,
                url: "https://www.arbeitnow.com/view/berlin-onsite-103",
                tags: ["Office"],
                job_types: ["Full-time"],
                location: "Berlin, Germany",
                created_at: 1766826000
              },
              {
                slug: "us-only-remote-104",
                company_name: "Austin Corp",
                title: "Account Executive",
                description: "<p>US only remote role.</p>",
                remote: true,
                url: "https://www.arbeitnow.com/view/us-only-remote-104",
                tags: ["Remote"],
                job_types: ["Full-time"],
                location: "Remote (US only)",
                created_at: 1766826000
              }
            ],
            links: { next: null }
          }),
          { status: 200 }
        );
      };

      const http = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0, fetchImpl: mockFetch });
      const rawOffers = await arbeitnowAdapter.fetchOffers(source, { http, now: new Date() });

      // Solo pasan las 2 relevantes (Barcelona + Remoto Europa); se descartan Berlín presencial y US-only
      expect(rawOffers).toHaveLength(2);
      expect(rawOffers.every((o) => o.applicationChannel === "portal_externo")).toBe(true);

      const norm1a = normalizeRawOffer(rawOffers[0]!, source, { nowIso: "2026-12-28T09:00:00Z" });
      const norm1b = normalizeRawOffer(rawOffers[0]!, source, { nowIso: "2026-12-28T10:00:00Z" });
      const norm2 = normalizeRawOffer(rawOffers[1]!, source, { nowIso: "2026-12-28T09:00:00Z" });

      expect(norm1a).toBeDefined();
      expect(norm1a?.source.adapter).toBe("arbeitnow");
      expect(norm1a?.application.channel).toBe("portal_externo");
      expect(norm1a?.location.province).toBe("Barcelona");
      expect(norm1a?.fingerprint).toBe(norm1b?.fingerprint);

      expect(norm2).toBeDefined();
      expect(norm2?.source.adapter).toBe("arbeitnow");
      expect(norm2?.workplaceMode).toBe("remoto");
      expect(norm2?.application.channel).toBe("portal_externo");
    });

    it("propaga errores HTTP 429 como AdapterError rate_limited", async () => {
      const mock429: typeof fetch = async () => new Response("Too Many Requests", { status: 429 });
      const http = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0, fetchImpl: mock429 });

      await expect(
        arbeitnowAdapter.fetchOffers(source, { http, now: new Date() })
      ).rejects.toSatisfy((err: unknown) => err instanceof AdapterError && err.code === "rate_limited");
    });
  });

  describe("Jooble (API key gratuita vía JOOBLE_API_KEY)", () => {
    const source: JobSourceConfig = {
      id: "jooble-espana-general",
      company: "Jooble España",
      adapter: "jooble",
      enabled: true,
      board: "es",
      keywords: "farmaceutico",
      location: "Valencia",
      maxPostings: 20
    };

    it("avisa limpiamente y devuelve array vacío si falta JOOBLE_API_KEY sin romper el crawl", async () => {
      const prevKey = process.env.JOOBLE_API_KEY;
      delete process.env.JOOBLE_API_KEY;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      try {
        const mockFetch: typeof fetch = async () => {
          throw new Error("No debería realizar peticiones de red sin JOOBLE_API_KEY");
        };
        const http = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0, fetchImpl: mockFetch });
        const raw = await joobleAdapter.fetchOffers(source, { http, now: new Date() });

        expect(raw).toEqual([]);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("JOOBLE_API_KEY"));

        // El pipeline completo tampoco se rompe
        const index = await runIndexingPipeline({
          sources: [source],
          httpClient: http,
          now: new Date("2026-12-28T09:00:00Z")
        });
        expect(index.totalOffers).toBe(0);
        expect(index.sourcesSummary[0]?.status).toBe("ok");
      } finally {
        warnSpy.mockRestore();
        if (prevKey === undefined) delete process.env.JOOBLE_API_KEY;
        else process.env.JOOBLE_API_KEY = prevKey;
      }
    });

    it("envía POST con keywords y location configurables, mapea salario/ubicación/snippet y normaliza con portal_externo", async () => {
      const prevKey = process.env.JOOBLE_API_KEY;
      process.env.JOOBLE_API_KEY = "demo-jooble-key";

      try {
        let capturedBody: Record<string, unknown> | undefined;
        const mockFetch: typeof fetch = async (input, init) => {
          const url = typeof input === "string" ? input : input.toString();
          expect(url).toBe("https://es.jooble.org/api/demo-jooble-key");
          expect(init?.method).toBe("POST");
          capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

          return new Response(
            JSON.stringify({
              totalCount: 1,
              jobs: [
                {
                  id: "jbl-991",
                  title: "Farmacéutico/a Adjunto/a",
                  location: "Valencia, España",
                  snippet: "Oficina de farmacia en Valencia busca farmacéutico/a colegiado/a a jornada completa.",
                  salary: "26.000 € - 29.000 € brutos/año",
                  type: "Jornada completa",
                  link: "https://es.jooble.org/desc/jbl-991",
                  company: "Farmacia Alameda Valencia",
                  updated: "2026-12-28T08:00:00Z"
                }
              ]
            }),
            { status: 200 }
          );
        };

        const http = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0, fetchImpl: mockFetch });
        const rawOffers = await joobleAdapter.fetchOffers(source, { http, now: new Date() });

        expect(capturedBody).toMatchObject({
          keywords: "farmaceutico",
          location: "Valencia",
          page: "1"
        });
        expect(rawOffers).toHaveLength(1);
        expect(rawOffers[0]?.applicationChannel).toBe("portal_externo");

        const normalized = normalizeRawOffer(rawOffers[0]!, source, {
          nowIso: "2026-12-28T09:00:00Z"
        });
        expect(normalized).toBeDefined();
        expect(normalized?.source.adapter).toBe("jooble");
        expect(normalized?.application.channel).toBe("portal_externo");
        expect(normalized?.application.url).toBe("https://es.jooble.org/desc/jbl-991");
        expect(normalized?.company).toBe("Farmacia Alameda Valencia");
        expect(normalized?.location.province).toBe("Valencia");
        expect(normalized?.sector).toBe("sanidad_cuidados");
        expect(normalized?.publishedSalary?.minAnnualGrossEur).toBe(26000);
        expect(normalized?.publishedSalary?.maxAnnualGrossEur).toBe(29000);
      } finally {
        if (prevKey === undefined) delete process.env.JOOBLE_API_KEY;
        else process.env.JOOBLE_API_KEY = prevKey;
      }
    });

    it("maneja correctamente errores HTTP 401 (clave inválida) y 429 (rate limit)", async () => {
      const prevKey = process.env.JOOBLE_API_KEY;
      process.env.JOOBLE_API_KEY = "invalid-key";

      try {
        const http401 = new PoliteHttpClient({
          minIntervalMs: 0,
          maxRetries: 0,
          fetchImpl: async () => new Response("Unauthorized", { status: 401 })
        });
        await expect(
          joobleAdapter.fetchOffers(source, { http: http401, now: new Date() })
        ).rejects.toSatisfy(
          (err: unknown) =>
            err instanceof AdapterError &&
            err.code === "http_error" &&
            err.details?.status === 401
        );

        const http429 = new PoliteHttpClient({
          minIntervalMs: 0,
          maxRetries: 0,
          fetchImpl: async () => new Response("Rate limit exceeded", { status: 429 })
        });
        await expect(
          joobleAdapter.fetchOffers(source, { http: http429, now: new Date() })
        ).rejects.toSatisfy(
          (err: unknown) => err instanceof AdapterError && err.code === "rate_limited"
        );
      } finally {
        if (prevKey === undefined) delete process.env.JOOBLE_API_KEY;
        else process.env.JOOBLE_API_KEY = prevKey;
      }
    });
  });
});
