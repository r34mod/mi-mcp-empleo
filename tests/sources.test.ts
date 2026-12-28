import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parseRssOrAtomFeed, parseSpanishOpenDataRecords } from "../src/adapters/generic-feed.js";
import { PoliteHttpClient } from "../src/adapters/http-client.js";
import { joobleAdapter, parseJoobleBoard } from "../src/adapters/jooble.js";
import {
  parseSmartRecruitersBoard,
  smartRecruitersAdapter
} from "../src/adapters/smartrecruiters.js";
import { JobSourceConfigSchema, type JobSourceConfig } from "../src/adapters/types.js";
import { auditSource } from "../src/cli/check-sources.js";
import type { JobIndex } from "../src/domain/job-offer.js";
import {
  filterSourcesDueForRefresh,
  isSourceDueForRefresh,
  loadSourcesConfig,
  runIndexingPipeline
} from "../src/indexer/pipeline.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-sources-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Esquema de sources.json, refreshIntervalHours, SmartRecruiters y auditoría de fuentes", () => {
  it("valida data/sources.json real con los nuevos metadatos (category, sectors, scope, refreshIntervalHours)", () => {
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));
    const sources = loadSourcesConfig(resolve(projectRoot, "data/sources.json"));

    expect(sources.length).toBeGreaterThanOrEqual(10);

    const adzuna = sources.find((s) => s.id === "adzuna-espana-general");
    expect(adzuna).toMatchObject({
      adapter: "adzuna",
      category: "pyme_agregador",
      scope: "nacional",
      refreshIntervalHours: 24,
      enabled: false
    });
    expect(adzuna?.sectors?.length).toBeGreaterThanOrEqual(5);

    const age = sources.find((s) => s.id === "age-empleo-publico");
    expect(age).toMatchObject({
      category: "sector_publico",
      scope: "nacional",
      refreshIntervalHours: 72,
      enabled: false
    });

    const bosch = sources.find((s) => s.id === "bosch-espana-smartrecruiters");
    expect(bosch).toMatchObject({
      adapter: "smartrecruiters",
      category: "gran_empresa",
      scope: "nacional",
      refreshIntervalHours: 24,
      enabled: true
    });

    // Metadatos inválidos deben ser rechazados por Zod
    expect(() =>
      JobSourceConfigSchema.parse({
        id: "bad-cat",
        company: "Demo",
        adapter: "generic-feed",
        board: "https://ejemplo.es/feed.xml",
        category: "invalida"
      })
    ).toThrow();

    expect(() =>
      JobSourceConfigSchema.parse({
        id: "bad-refresh",
        company: "Demo",
        adapter: "generic-feed",
        board: "https://ejemplo.es/feed.xml",
        refreshIntervalHours: 0
      })
    ).toThrow();
  });

  it("filtra fuentes según refreshIntervalHours (24h diarias vs 72h empleo público) y conserva ofertas vigentes en el pipeline", async () => {
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));

    const dailySource: JobSourceConfig = {
      id: "diaria-24h",
      company: "Fuente Diaria",
      adapter: "generic-feed",
      enabled: true,
      board: "data/samples/ofertas-espana-sample.json",
      category: "pyme_agregador",
      scope: "nacional",
      refreshIntervalHours: 24,
      maxPostings: 3
    };

    const publicSource: JobSourceConfig = {
      id: "publica-72h",
      company: "Empleo Público",
      adapter: "generic-feed",
      enabled: true,
      board: "data/samples/ofertas-espana-sample.json",
      category: "sector_publico",
      scope: "nacional",
      refreshIntervalHours: 72,
      maxPostings: 2
    };

    const t0 = new Date("2026-12-20T08:00:00Z");
    const firstIndex: JobIndex = await runIndexingPipeline({
      sources: [dailySource, publicSource],
      baseDir: projectRoot,
      now: t0
    });

    expect(firstIndex.sourcesSummary.every((s) => s.status === "ok")).toBe(true);
    expect(firstIndex.sourcesSummary.every((s) => s.lastFetchedAt === t0.toISOString())).toBe(true);

    // 10 horas después: ninguna ha vencido -> ambas se omiten como fresh
    const t10h = new Date("2026-12-20T18:00:00Z");
    const split10h = filterSourcesDueForRefresh([dailySource, publicSource], firstIndex, t10h);
    expect(split10h.due).toHaveLength(0);
    expect(split10h.fresh.map((s) => s.id)).toEqual(["diaria-24h", "publica-72h"]);

    // 30 horas después: la diaria (24h) toca refrescar, la pública (72h) sigue fresca
    const t30h = new Date("2026-12-21T14:00:00Z");
    const split30h = filterSourcesDueForRefresh([dailySource, publicSource], firstIndex, t30h);
    expect(split30h.due.map((s) => s.id)).toEqual(["diaria-24h"]);
    expect(split30h.fresh.map((s) => s.id)).toEqual(["publica-72h"]);

    // Ejecutando el pipeline a las 30h: diaria se refresca ("ok") y pública se conserva ("skipped_fresh")
    const secondIndex = await runIndexingPipeline({
      sources: [dailySource, publicSource],
      previousIndex: firstIndex,
      baseDir: projectRoot,
      now: t30h
    });

    const dailySummary = secondIndex.sourcesSummary.find((s) => s.sourceId === "diaria-24h");
    const publicSummary = secondIndex.sourcesSummary.find((s) => s.sourceId === "publica-72h");
    expect(dailySummary?.status).toBe("ok");
    expect(dailySummary?.lastFetchedAt).toBe(t30h.toISOString());
    expect(publicSummary?.status).toBe("skipped_fresh");
    expect(publicSummary?.lastFetchedAt).toBe(t0.toISOString());

    // 75 horas después: también vence la de 72h
    const t75h = new Date("2026-12-23T11:00:00Z");
    expect(isSourceDueForRefresh(publicSource, publicSummary, t75h)).toBe(true);

    // Si un origen previo falló ("error"), siempre vuelve a ser elegible aunque no haya pasado el intervalo
    expect(
      isSourceDueForRefresh(
        dailySource,
        { sourceId: "diaria-24h", adapter: "generic-feed", status: "error", offerCount: 0, lastFetchedAt: t0.toISOString() },
        t10h
      )
    ).toBe(true);
  });

  it("SmartRecruiters adapter parsea ofertas en España y auditSource reporta HTTP/coordenadas sin tocar jobs.json", async () => {
    expect(parseSmartRecruitersBoard("BoschGroup/es")).toEqual({
      companyId: "BoschGroup",
      country: "es"
    });

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/postings/sr-901")) {
        return new Response(
          JSON.stringify({
            jobAd: {
              sections: {
                jobDescription: { text: "<p>Mantenimiento electromecánico preventivo en planta de Madrid.</p>" }
              }
            },
            applyUrl: "https://jobs.smartrecruiters.com/BoschGroup/sr-901"
          }),
          { status: 200 }
        );
      }
      if (url.includes("/v1/companies/BoschGroup/postings?")) {
        return new Response(
          JSON.stringify({
            totalFound: 1,
            content: [
              {
                id: "sr-901",
                name: "Técnico/a de Mantenimiento Industrial",
                ref: "https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/sr-901",
                releasedDate: "2026-12-25T10:00:00Z",
                location: { city: "Madrid", region: "Madrid", country: "es", postalCode: "28037" },
                department: { label: "Mantenimiento" },
                typeOfEmployment: { label: "Full-time" },
                company: { name: "Bosch España" }
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response("Too Many Requests", { status: 429 });
    };

    const http = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0, fetchImpl: mockFetch });
    const source: JobSourceConfig = {
      id: "bosch-test",
      company: "Bosch España",
      adapter: "smartrecruiters",
      enabled: true,
      board: "BoschGroup/es",
      category: "gran_empresa",
      scope: "nacional",
      refreshIntervalHours: 24
    };

    const rawOffers = await smartRecruitersAdapter.fetchOffers(source, { http, now: new Date() });
    expect(rawOffers).toHaveLength(1);
    expect(rawOffers[0]?.municipality).toBe("Madrid");
    expect(rawOffers[0]?.descriptionHtml).toContain("electromecánico");

    // Auditoría sin crear ni modificar jobs.json
    const tempDir = createTempDir();
    const auditOk = await auditSource(source, { baseDir: tempDir, fetchImpl: mockFetch });
    expect(auditOk.ok).toBe(true);
    expect(auditOk.httpStatus).toBe(200);
    expect(auditOk.normalizedOfferCount).toBe(1);
    expect(auditOk.validProvinceCount).toBe(1);
    expect(auditOk.validCoordinatesCount).toBe(1);
    expect(auditOk.sampleProvinces).toContain("Madrid");
    expect(existsSync(join(tempDir, "jobs.json"))).toBe(false);

    // Auditoría ante HTTP 429
    const rateLimitedAudit = await auditSource(
      { ...source, id: "rl-test", board: "BlockedCo/es" },
      { baseDir: tempDir, fetchImpl: mockFetch }
    );
    expect(rateLimitedAudit.ok).toBe(false);
    expect(rateLimitedAudit.httpStatus).toBe(429);
  });

  it("parsea feeds Teamtailor RSS (tt:locations) y registros Open Data españoles (ECyL)", () => {
    const teamtailorXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:tt="https://teamtailor.com/locations">
        <channel>
          <title>Dia</title>
          <item>
            <title>Cajero/a Reponedor/a - Granada</title>
            <link>https://empleo.dia.es/jobs/123</link>
            <guid>dia-123</guid>
            <remoteStatus>none</remoteStatus>
            <tt:department>Tiendas Propias</tt:department>
            <tt:role>Cajero/a</tt:role>
            <tt:locations>
              <tt:location>
                <tt:city>Granada</tt:city>
                <tt:zip>18001</tt:zip>
                <tt:country>Spain</tt:country>
              </tt:location>
            </tt:locations>
          </item>
        </channel>
      </rss>`;

    const ttOffers = parseRssOrAtomFeed(teamtailorXml, "Supermercados Dia España");
    expect(ttOffers).toHaveLength(1);
    expect(ttOffers[0]).toMatchObject({
      externalId: "dia-123",
      municipality: "Granada",
      postalCode: "18001",
      workplaceHint: "presencial",
      applicationChannel: "ats_web"
    });

    const ecylOffers = parseSpanishOpenDataRecords(
      [
        {
          identificador: "1285689059800",
          titulo: "FARMACÉUTICO/A ADJUNTO/A",
          provincia: "León",
          localidad_asset0: "Ponferrada",
          descripcion: "<p>Contrato indefinido en oficina de farmacia.</p>",
          fecha_publicacion: "2026-12-20",
          enlace_al_contenido: "https://datosabiertos.jcyl.es/oferta/1285689059800"
        }
      ],
      "Empresas Castilla y León (ECyL Open Data)"
    );
    expect(ecylOffers).toHaveLength(1);
    expect(ecylOffers[0]).toMatchObject({
      externalId: "1285689059800",
      municipality: "Ponferrada",
      province: "León",
      applicationChannel: "portal_externo"
    });
  });

  it("Jooble adapter parsea ofertas en España usando POST JSON y exige JOOBLE_API_KEY", async () => {
    expect(parseJoobleBoard("es/Madrid")).toEqual({
      country: "es",
      location: "Madrid"
    });

    const prevKey = process.env.JOOBLE_API_KEY;
    delete process.env.JOOBLE_API_KEY;
    const httpNoKey = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0 });
    const source: JobSourceConfig = {
      id: "jooble-test",
      company: "Jooble España",
      adapter: "jooble",
      enabled: true,
      board: "es",
      maxPostings: 10
    };

    try {
      const noKeyOffers = await joobleAdapter.fetchOffers(source, {
        http: httpNoKey,
        now: new Date()
      });
      expect(noKeyOffers).toEqual([]);

      process.env.JOOBLE_API_KEY = "test-secret-key";
      const mockFetch: typeof fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        expect(url).toBe("https://es.jooble.org/api/test-secret-key");
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            totalCount: 1,
            jobs: [
              {
                id: "jbl-42",
                title: "Farmacéutico/a Adjunto/a",
                location: "Valencia, España",
                snippet: "Oficina de farmacia precisa farmacéutico/a colegiado/a.",
                salary: "26.000 € - 28.000 €",
                type: "Jornada completa",
                link: "https://es.jooble.org/desc/jbl-42",
                company: "Farmacia Turia",
                updated: "2026-12-28T08:00:00Z"
              }
            ]
          }),
          { status: 200 }
        );
      };

      const http = new PoliteHttpClient({ minIntervalMs: 0, maxRetries: 0, fetchImpl: mockFetch });
      const offers = await joobleAdapter.fetchOffers(source, { http, now: new Date() });
      expect(offers).toHaveLength(1);
      expect(offers[0]).toMatchObject({
        externalId: "jbl-42",
        title: "Farmacéutico/a Adjunto/a",
        company: "Farmacia Turia",
        locationsRaw: ["Valencia, España"],
        applicationChannel: "portal_externo",
        applyUrl: "https://es.jooble.org/desc/jbl-42"
      });
    } finally {
      if (prevKey === undefined) delete process.env.JOOBLE_API_KEY;
      else process.env.JOOBLE_API_KEY = prevKey;
    }
  });
});
