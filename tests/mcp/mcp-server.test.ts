import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobIndex } from "../../src/domain/job-offer.js";
import { runIndexingPipeline } from "../../src/indexer/pipeline.js";
import { InMemoryMailTransport } from "../../src/mailer/transport.js";
import { createEmpleoMcpServer } from "../../src/mcp/server.js";

function parseTextPayload(result: { content: unknown }): Record<string, unknown> {
  const items = result.content as Array<{ type: string; text?: string }>;
  const first = items.find((c) => c.type === "text");
  if (!first?.text) {
    throw new Error("La herramienta MCP no devolvió contenido textual.");
  }
  return JSON.parse(first.text) as Record<string, unknown>;
}

describe("Servidor MCP mi-mcp-empleo (protocolo E2E)", () => {
  const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
  const privateDir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-e2e-"));
  const mailTransport = new InMemoryMailTransport();
  let fixtureIndex: JobIndex;

  const server = createEmpleoMcpServer({
    loadIndex: () => fixtureIndex,
    privateDir,
    mailTransport,
    mxResolver: async () => [{ exchange: "mail.test.es", priority: 10 }]
  });
  const client = new Client({ name: "test-client", version: "0.1.0" });

  beforeAll(async () => {
    fixtureIndex = await runIndexingPipeline({
      baseDir: projectRoot,
      sources: [
        {
          id: "muestra-espana-generalista",
          company: "Empleadores España (Muestra Multisectorial)",
          adapter: "generic-feed",
          enabled: true,
          board: "data/samples/ofertas-espana-sample.json"
        }
      ],
      now: new Date("2026-12-27T12:00:00Z")
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
    rmSync(privateDir, { recursive: true, force: true });
  });

  it("expone todas las herramientas MCP de búsqueda, convenios, perfil/CV y envío autónomo", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "find_jobs",
        "get_job_details",
        "salary_convention_lookup",
        "upsert_candidate_profile",
        "get_candidate_profile",
        "register_cv",
        "match_jobs_for_profile",
        "preview_application_email",
        "send_application",
        "list_applications",
        "run_autonomous_cycle"
      ])
    );
  });

  it("find_jobs filtra por radio en km cruzando fronteras provinciales (Getafe 25 km incluye Illescas, Toledo)", async () => {
    const res = await client.callTool({
      name: "find_jobs",
      arguments: {
        municipality_or_postal_code: "Getafe",
        radius_km: 25
      }
    });

    const data = parseTextPayload(res);
    const results = data.results as Array<{
      id: string;
      location: { municipality: string; province: string; distanceKm: number };
    }>;

    const municipalities = results.map((r) => r.location.municipality);
    expect(municipalities).toContain("Getafe");
    expect(municipalities).toContain("Leganés");
    expect(municipalities).toContain("Madrid");
    expect(municipalities).toContain("Illescas");
    expect(municipalities).not.toContain("Barcelona");
  });

  it("find_jobs filtra por requisitos no-tech, exclusiones y salario mínimo con estimación de convenio BOE", async () => {
    const res = await client.callTool({
      name: "find_jobs",
      arguments: {
        sector: "educacion_formacion",
        required_tags: ["master_profesorado"],
        min_salary_eur: 28000,
        include_convention_estimates: true
      }
    });

    const data = parseTextPayload(res);
    const results = data.results as Array<{
      id: string;
      title: string;
      applicationChannel: string;
      salary: { source: string; annualGrossEur: number };
    }>;

    expect(results).toHaveLength(1);
    expect(results[0]?.title).toContain("Matemáticas");
    expect(results[0]?.applicationChannel).toBe("email_directo");
    expect(results[0]?.salary.source).toBe("convenio_boe");
    expect(results[0]?.salary.annualGrossEur).toBeGreaterThanOrEqual(28000);
  });

  it("find_jobs devuelve diagnóstico noMatchDiagnosis cuando los filtros no arrojan coincidencias", async () => {
    const res = await client.callTool({
      name: "find_jobs",
      arguments: {
        sector: "comercio_retail",
        min_salary_eur: 90000
      }
    });

    const data = parseTextPayload(res);
    expect(data.totalMatches).toBe(0);
    expect(data.noMatchDiagnosis).toBeDefined();
  });

  it("get_job_details devuelve ficha completa con notas del Convenio Colectivo BOE", async () => {
    const res = await client.callTool({
      name: "get_job_details",
      arguments: {
        id: "generic-feed:muestra-espana-generalista:super-getafe-001"
      }
    });

    const data = parseTextPayload(res);
    expect(data.found).toBe(true);
    expect(data.conventionContext).toMatchObject({
      boeReference: "BOE-A-2023-13704",
      paymentsPerYear: 16
    });
  });

  it("salary_convention_lookup consulta tablas salariales BOE por sector y puesto", async () => {
    const res = await client.callTool({
      name: "salary_convention_lookup",
      arguments: {
        sector: "hosteleria_turismo",
        query: "camarero"
      }
    });

    const data = parseTextPayload(res);
    expect(data.totalAgreementsMatched).toBe(1);
    const agreements = data.agreements as Array<{
      boeReference: string;
      categories: Array<{ code: string; annualGrossMinEur: number }>;
    }>;
    expect(agreements[0]?.boeReference).toBe("BOE-A-2023-6344");
    expect(agreements[0]?.categories.some((c) => c.code === "HOST-CAM")).toBe(true);
  });

  it("salary_convention_lookup soporta los nuevos convenios de logística y sanidad", async () => {
    const resLog = await client.callTool({
      name: "salary_convention_lookup",
      arguments: {
        sector: "logistica_transporte",
        query: "carretillero"
      }
    });

    const dataLog = parseTextPayload(resLog);
    expect(dataLog.totalAgreementsMatched).toBe(1);
    const logAgreements = dataLog.agreements as Array<{
      boeReference: string;
      paymentsPerYear: number;
      categories: Array<{ code: string; annualGrossMinEur: number }>;
    }>;
    expect(logAgreements[0]?.boeReference).toBe("BOE-A-2026-15644");
    expect(logAgreements[0]?.paymentsPerYear).toBe(15);
    expect(logAgreements[0]?.categories.some((c) => c.code === "LOG-CARRET" && c.annualGrossMinEur === 20400)).toBe(true);

    const resSan = await client.callTool({
      name: "salary_convention_lookup",
      arguments: {
        sector: "sanidad_cuidados",
        query: "TCAE"
      }
    });

    const dataSan = parseTextPayload(resSan);
    expect(dataSan.totalAgreementsMatched).toBe(1);
    const sanAgreements = dataSan.agreements as Array<{
      boeReference: string;
      paymentsPerYear: number;
      categories: Array<{ code: string; annualGrossMinEur: number }>;
    }>;
    expect(sanAgreements[0]?.boeReference).toBe("BOE-A-2023-13742");
    expect(sanAgreements[0]?.paymentsPerYear).toBe(14);
    expect(sanAgreements[0]?.categories.some((c) => c.code === "SAN-AUX" && c.annualGrossMinEur === 17500)).toBe(true);
  });

  it("find_jobs busca ofertas de construcción, seguridad y agroalimentario con canal email_directo y convenio BOE", async () => {
    const res = await client.callTool({
      name: "find_jobs",
      arguments: {
        application_channel: "email_directo",
        min_salary_eur: 19000,
        include_convention_estimates: true
      }
    });

    const data = parseTextPayload(res);
    const results = data.results as Array<{
      sector: string;
      applyEmail: string | null;
      salary: { source: string; annualGrossEur: number };
    }>;

    const sectors = results.map((r) => r.sector);
    expect(sectors).toContain("construccion_oficios");
    expect(sectors).toContain("limpieza_seguridad");
    expect(sectors).toContain("agroalimentario");
    expect(results.every((r) => Boolean(r.applyEmail && r.applyEmail.includes("@")))).toBe(true);
  });

  it("flujo completo MCP: crea perfil, valida CV PDF, empareja ofertas, previsualiza y ejecuta ciclo autónomo dry_run", async () => {
    // 1. Crear perfil de electricista en Córdoba
    const upsertRes = await client.callTool({
      name: "upsert_candidate_profile",
      arguments: {
        profile_id: "e2e-elec",
        full_name: "Javier Morales Ruiz",
        reply_to_email: "javier.morales@candidato.es",
        phone: "+34 612 345 678",
        municipality_or_postal_code: "Córdoba",
        max_radius_km: 30,
        target_sectors: ["construccion_oficios"],
        target_roles: ["Electricista", "Climatización"],
        education: ["FP Grado Medio Instalaciones Eléctricas"],
        experience_years: 4,
        requirements: ["carnet_b", "tpc_construccion", "prl_basico"],
        sending_mode: "dry_run"
      }
    });
    const upsertData = parseTextPayload(upsertRes);
    expect(upsertData.saved).toBe(true);

    // 2. Registrar CV PDF real
    const pdfPath = join(privateDir, "javier-cv.pdf");
    writeFileSync(pdfPath, "%PDF-1.7\n% CV de Javier Morales\n%%EOF\n");
    const cvRes = await client.callTool({
      name: "register_cv",
      arguments: {
        profile_id: "e2e-elec",
        file_path: pdfPath
      }
    });
    const cvData = parseTextPayload(cvRes);
    expect(cvData.registered).toBe(true);

    // 3. Emparejar ofertas
    const matchRes = await client.callTool({
      name: "match_jobs_for_profile",
      arguments: {
        profile_id: "e2e-elec",
        only_email_direct: true
      }
    });
    const matchData = parseTextPayload(matchRes);
    const matches = matchData.matches as Array<{ offerId: string; title: string; canAutoEmail: boolean }>;
    expect(matches.length).toBeGreaterThanOrEqual(1);
    expect(matches[0]?.offerId).toContain("cons-cordoba-015");
    expect(matches[0]?.canAutoEmail).toBe(true);

    // 4. Previsualizar correo con asunto literal de la oferta
    const prevRes = await client.callTool({
      name: "preview_application_email",
      arguments: {
        profile_id: "e2e-elec",
        offer_id: matches[0]!.offerId,
        dry_run: true
      }
    });
    const prevData = parseTextPayload(prevRes);
    const preview = prevData.preview as {
      readyToSend: boolean;
      email: { subject: string };
      attachment: { filename: string };
    };
    expect(preview.readyToSend).toBe(true);
    expect(preview.email.subject).toBe("Oficial Electricista Córdoba");
    expect(preview.attachment.filename).toBe("CV_Javier_Morales_Ruiz.pdf");

    // 5. Ejecutar ciclo autónomo en dry_run y comprobar auditoría
    const cycleRes = await client.callTool({
      name: "run_autonomous_cycle",
      arguments: {
        profile_id: "e2e-elec",
        dry_run: true
      }
    });
    const cycleData = parseTextPayload(cycleRes);
    expect(cycleData.simulatedCount).toBe(1);

    const listRes = await client.callTool({
      name: "list_applications",
      arguments: {
        profile_id: "e2e-elec"
      }
    });
    const listData = parseTextPayload(listRes);
    expect(listData.total).toBe(1);
  });
});
