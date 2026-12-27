import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { adzunaAdapter } from "../../src/adapters/adzuna.js";
import { parseJsonLdJobPostings, parseRssOrAtomFeed } from "../../src/adapters/generic-feed.js";
import { greenhouseAdapter } from "../../src/adapters/greenhouse.js";
import { PoliteHttpClient } from "../../src/adapters/http-client.js";
import { leverAdapter } from "../../src/adapters/lever.js";
import { personioAdapter } from "../../src/adapters/personio.js";
import { createDefaultAdapterRegistry } from "../../src/adapters/registry.js";
import { talentClueAdapter } from "../../src/adapters/talentclue.js";
import type { JobSourceConfig } from "../../src/adapters/types.js";
import { workdayAdapter } from "../../src/adapters/workday.js";
import { runIndexingPipeline } from "../../src/indexer/pipeline.js";

function createMockHttp(routes: Record<string, { status?: number; body: string }>) {
  return new PoliteHttpClient({
    minIntervalMs: 0,
    maxRetries: 0,
    fetchImpl: async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      const hit = routes[url];
      if (!hit) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(hit.body, { status: hit.status ?? 200 });
    }
  });
}

describe("Conectores ATS y pipeline de indexación", () => {
  it("registra todos los conectores requeridos (Workday, SuccessFactors, Viterbit, TalentClue, Greenhouse, Lever, Personio, Adzuna, GenericFeed)", () => {
    const registry = createDefaultAdapterRegistry();
    expect(registry.list()).toEqual(
      expect.arrayContaining([
        "workday",
        "successfactors",
        "viterbit",
        "talentclue",
        "greenhouse",
        "lever",
        "personio",
        "adzuna",
        "generic-feed"
      ])
    );
  });

  it("Workday adapter realiza la lectura en 2 fases (listado + detalle)", async () => {
    const http = createMockHttp({
      "https://retail.wd3.myworkdayjobs.com/wday/cxs/retail/Careers/jobs": {
        body: JSON.stringify({
          total: 1,
          jobPostings: [
            {
              title: "Dependiente/a de Tienda",
              externalPath: "/job/Madrid/Dependiente_JR-101",
              locationsText: "Madrid"
            }
          ]
        })
      },
      "https://retail.wd3.myworkdayjobs.com/wday/cxs/retail/Careers/job/Madrid/Dependiente_JR-101": {
        body: JSON.stringify({
          jobPostingInfo: {
            jobReqId: "JR-101",
            title: "Dependiente/a de Tienda",
            location: "Alcobendas, Madrid",
            timeType: "Part time",
            jobDescription: "<p>Manejo de TPV y atención al cliente.</p>",
            startDate: "2026-12-20"
          }
        })
      }
    });

    const source: JobSourceConfig = {
      id: "retail-wd",
      company: "Retail Ejemplo",
      adapter: "workday",
      enabled: true,
      board: "retail/wd3/Careers",
      query: "Spain"
    };

    const offers = await workdayAdapter.fetchOffers(source, { http, now: new Date() });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.externalId).toBe("JR-101");
    expect(offers[0]?.locationsRaw).toContain("Alcobendas, Madrid");
    expect(offers[0]?.applyUrl).toContain("retail.wd3.myworkdayjobs.com/Careers/job/");
  });

  it("TalentClue adapter parsea la tabla de ofertas e ignora candidaturas espontáneas", async () => {
    const http = createMockHttp({
      "https://careers.talentclue.com/es/company/0123456789abcdef0123456789abcdef/jsoffers/modal?op=1": {
        body: `
          <table>
            <thead><tr><th>Posición</th><th>Localidad</th><th>Provincia</th></tr></thead>
            <tbody>
              <tr>
                <td><a href="https://miempresa.talentclue.com/es/job/555">Cajero/a de Supermercado</a></td>
                <td>Getafe</td>
                <td>Madrid</td>
              </tr>
              <tr>
                <td><a href="https://miempresa.talentclue.com/es/job/556">Candidatura Espontánea</a></td>
                <td>Madrid</td>
                <td>Madrid</td>
              </tr>
            </tbody>
          </table>
        `
      },
      "https://miempresa.talentclue.com/es/job/555": {
        body: `<div class="description-block">Contrato indefinido, manipulador de alimentos.</div>`
      }
    });

    const source: JobSourceConfig = {
      id: "tc-super",
      company: "Supermercados TC",
      adapter: "talentclue",
      enabled: true,
      board: "miempresa/0123456789abcdef0123456789abcdef"
    };

    const offers = await talentClueAdapter.fetchOffers(source, { http, now: new Date() });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.externalId).toBe("555");
    expect(offers[0]?.municipality).toBe("Getafe");
    expect(offers[0]?.descriptionHtml).toContain("manipulador de alimentos");
  });

  it("GenericFeed parsea JSON-LD schema.org/JobPosting y feeds RSS públicos", () => {
    const ldOffers = parseJsonLdJobPostings(
      [
        {
          "@type": "JobPosting",
          identifier: "LD-7",
          title: "Auxiliar Administrativo/a",
          hiringOrganization: { name: "Gestoría Sol" },
          jobLocation: {
            address: { addressLocality: "Sevilla", addressRegion: "Sevilla", postalCode: "41001" }
          },
          url: "https://gestoriasol.example.es/jobs/7"
        }
      ],
      "Fallback"
    );
    expect(ldOffers).toHaveLength(1);
    expect(ldOffers[0]?.postalCode).toBe("41001");

    const rssOffers = parseRssOrAtomFeed(
      `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <guid>rss-1</guid>
          <title>Camarero/a en Valencia</title>
          <link>https://bolsa.example.es/rss-1</link>
          <description>Jornada completa, manipulador de alimentos.</description>
        </item>
      </channel></rss>`,
      "Bolsa Hostelería"
    );
    expect(rssOffers).toHaveLength(1);
    expect(rssOffers[0]?.externalId).toBe("rss-1");
  });

  it("Greenhouse, Lever, Personio y Adzuna parsean ofertas reales y filtran ubicaciones en España", async () => {
    const http = createMockHttp({
      "https://boards-api.greenhouse.io/v1/boards/demoempresa/jobs?content=true": {
        body: JSON.stringify({
          jobs: [
            {
              id: 101,
              title: "Agente de Atención al Cliente",
              absolute_url: "https://boards.greenhouse.io/demoempresa/jobs/101",
              updated_at: "2026-12-22T10:00:00Z",
              location: { name: "Madrid, Spain" },
              departments: [{ name: "Support" }],
              content: "&lt;p&gt;Soporte telefónico en Madrid. Contrato indefinido.&lt;/p&gt;"
            },
            {
              id: 102,
              title: "US Sales Rep",
              absolute_url: "https://boards.greenhouse.io/demoempresa/jobs/102",
              location: { name: "New York, USA" }
            }
          ]
        })
      },
      "https://api.lever.co/v0/postings/demolever?mode=json": {
        body: JSON.stringify([
          {
            id: "lev-1",
            text: "Account Executive B2B",
            hostedUrl: "https://jobs.lever.co/demolever/lev-1",
            createdAt: Date.parse("2026-12-21T09:00:00Z"),
            workplaceType: "hybrid",
            categories: { location: "Barcelona, Spain", department: "Sales", commitment: "Full-time" },
            description: "<p>Ventas B2B con cartera en Cataluña.</p>"
          }
        ])
      },
      "https://demopyme.jobs.personio.de/xml?language=es": {
        body: `<?xml version="1.0" encoding="UTF-8"?>
        <workzag-jobs>
          <position>
            <id>9001</id>
            <name>Auxiliar Administrativo/a Contable</name>
            <office>Sevilla</office>
            <department>Administración</department>
            <employmentType>permanent</employmentType>
            <schedule>full-time</schedule>
            <createdAt>2026-12-20T08:00:00+01:00</createdAt>
            <jobDescriptions>
              <jobDescription>
                <name>Funciones</name>
                <value>&lt;p&gt;Facturación y contabilidad en ERP.&lt;/p&gt;</value>
              </jobDescription>
            </jobDescriptions>
          </position>
        </workzag-jobs>`
      },
      "https://api.adzuna.com/v1/api/jobs/es/search/1?app_id=test-id&app_key=test-key&results_per_page=10&sort_by=date&where=Valencia":
        {
          body: JSON.stringify({
            count: 1,
            results: [
              {
                id: "adz-77",
                title: "Fontanero/a Oficial de 1ª",
                description: "Instalaciones y reformas en Valencia. Imprescindible carnet B y TPC.",
                created: "2026-12-23T08:00:00Z",
                redirect_url: "https://www.adzuna.es/details/adz-77",
                contract_time: "full_time",
                contract_type: "permanent",
                salary_min: 24000,
                salary_max: 27000,
                company: { display_name: "Instalaciones Levante S.L." },
                category: { label: "Construcción" },
                location: { display_name: "Valencia", area: ["España", "Comunidad Valenciana", "Valencia"] }
              }
            ]
          })
        }
    });

    const ghOffers = await greenhouseAdapter.fetchOffers(
      {
        id: "gh-test",
        company: "Demo GH",
        adapter: "greenhouse",
        enabled: true,
        board: "demoempresa",
        query: "Spain Madrid"
      },
      { http, now: new Date() }
    );
    expect(ghOffers).toHaveLength(1);
    expect(ghOffers[0]?.externalId).toBe("101");
    expect(ghOffers[0]?.descriptionHtml).toContain("<p>Soporte telefónico");

    const leverOffers = await leverAdapter.fetchOffers(
      {
        id: "lv-test",
        company: "Demo Lever",
        adapter: "lever",
        enabled: true,
        board: "demolever",
        query: "Spain Barcelona"
      },
      { http, now: new Date() }
    );
    expect(leverOffers).toHaveLength(1);
    expect(leverOffers[0]?.workplaceHint).toBe("hibrido");

    const personioOffers = await personioAdapter.fetchOffers(
      {
        id: "ps-test",
        company: "Demo Pyme",
        adapter: "personio",
        enabled: true,
        board: "demopyme"
      },
      { http, now: new Date() }
    );
    expect(personioOffers).toHaveLength(1);
    expect(personioOffers[0]?.applyUrl).toBe("https://demopyme.jobs.personio.de/job/9001");

    const prevAppId = process.env.ADZUNA_APP_ID;
    const prevAppKey = process.env.ADZUNA_APP_KEY;
    process.env.ADZUNA_APP_ID = "test-id";
    process.env.ADZUNA_APP_KEY = "test-key";
    try {
      const adzunaOffers = await adzunaAdapter.fetchOffers(
        {
          id: "adz-test",
          company: "Adzuna",
          adapter: "adzuna",
          enabled: true,
          board: "es/Valencia",
          maxPostings: 10
        },
        { http, now: new Date() }
      );
      expect(adzunaOffers).toHaveLength(1);
      expect(adzunaOffers[0]?.company).toBe("Instalaciones Levante S.L.");
      expect(adzunaOffers[0]?.publishedSalary?.minAnnualGrossEur).toBe(24000);
      expect(adzunaOffers[0]?.scheduleHint).toBe("completa");
    } finally {
      if (prevAppId === undefined) delete process.env.ADZUNA_APP_ID;
      else process.env.ADZUNA_APP_ID = prevAppId;
      if (prevAppKey === undefined) delete process.env.ADZUNA_APP_KEY;
      else process.env.ADZUNA_APP_KEY = prevAppKey;
    }
  });

  it("ejecuta el pipeline sobre el dataset de muestra y conserva ofertas previas (stale carry-over) si una fuente falla", async () => {
    const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
    const now = new Date("2026-12-23T12:00:00Z");

    const firstIndex = await runIndexingPipeline({
      sources: [
        {
          id: "muestra-local",
          company: "Muestra",
          adapter: "generic-feed",
          enabled: true,
          board: "data/samples/ofertas-espana-sample.json"
        }
      ],
      baseDir: projectRoot,
      now
    });

    expect(firstIndex.totalOffers).toBe(19);
    expect(firstIndex.sourcesSummary[0]?.status).toBe("ok");

    // Simulamos fallo en la fuente en la siguiente ejecución -> debe activar stale carry-over
    const secondIndex = await runIndexingPipeline({
      sources: [
        {
          id: "muestra-local",
          company: "Muestra",
          adapter: "generic-feed",
          enabled: true,
          board: "data/samples/NO-EXISTE.json"
        }
      ],
      previousIndex: firstIndex,
      baseDir: projectRoot,
      now: new Date("2026-12-24T12:00:00Z")
    });

    expect(secondIndex.totalOffers).toBe(19);
    expect(secondIndex.sourcesSummary[0]?.status).toBe("stale");
  });
});
