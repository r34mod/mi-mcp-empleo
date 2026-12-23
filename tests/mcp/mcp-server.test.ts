import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  const indexPath = resolve(projectRoot, "data/index/jobs.json");

  const server = createEmpleoMcpServer({ indexPath });
  const client = new Client({ name: "test-client", version: "0.1.0" });

  beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  it("expone las 3 herramientas iniciales (find_jobs, get_job_details, salary_convention_lookup)", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(["find_jobs", "get_job_details", "salary_convention_lookup"])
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
});
