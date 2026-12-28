import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createEmpleoMcpServer } from "../src/mcp/server.js";
import { executeBuildSearchLinks } from "../src/mcp/tools/build-search-links.js";
import { CandidateProfileRepository } from "../src/profile/repository.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-links-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Herramienta MCP build_search_links", () => {
  it("genera URLs correctamente codificadas con espacios y tildes y adjunta referencia mínima BOE", () => {
    const res = executeBuildSearchLinks({
      query: "técnico de farmacia",
      location: "Málaga",
      useActiveProfile: false
    });

    expect(res.usedProfile).toBe(false);
    expect(res.effectiveFilters.query).toBe("técnico de farmacia");
    expect(res.effectiveFilters.resolvedProvince).toBe("Málaga");
    expect(res.effectiveFilters.sector).toBe("sanidad_cuidados");
    expect(res.links).toHaveLength(4);

    const byId = Object.fromEntries(res.links.map((l) => [l.portalId, l]));
    const encQuery = encodeURIComponent("técnico de farmacia");
    const encLoc = encodeURIComponent("Málaga");

    expect(byId.infojobs?.url).toContain("https://www.infojobs.net/");
    expect(byId.infojobs?.url).toContain(`keyword=${encQuery}`);
    expect(byId.infojobs?.url).toContain(`normalizedLocation=${encLoc}`);

    expect(byId.indeed_es?.url).toContain("https://es.indeed.com/jobs?");
    expect(byId.indeed_es?.url).toContain(`q=${encQuery}`);
    expect(byId.indeed_es?.url).toContain(`l=${encLoc}`);

    expect(byId.linkedin_es?.url).toContain("https://www.linkedin.com/jobs/search/?");
    expect(byId.linkedin_es?.url).toContain(`keywords=${encQuery}`);
    expect(byId.linkedin_es?.url).toContain(`location=${encodeURIComponent("Málaga, España")}`);

    expect(byId.age_empleo_publico?.url).toContain("https://administracion.gob.es/");
    expect(byId.age_empleo_publico?.url).toContain(`txtBuscar=${encQuery}`);
    expect(byId.age_empleo_publico?.url).toContain(`provincia=${encLoc}`);
    expect(byId.age_empleo_publico?.recommended).toBe(true);

    // Verifica referencia salarial mínima de convenio BOE explícitamente diferenciada
    expect(res.salaryConventionReference).not.toBeNull();
    expect(res.salaryConventionReference?.source).toBe("convenio_boe");
    expect(res.salaryConventionReference?.boeReference).toMatch(/^BOE-A-/);
    expect(res.salaryConventionReference?.annualGrossMinEur).toBeGreaterThanOrEqual(16576);
    expect(res.salaryConventionReference?.disclaimer.toLowerCase()).toContain("mínima");
  });

  it("usa parámetros del perfil activo como fallback cuando useActiveProfile es true y permite sobrescribirlos", () => {
    const dir = createTempDir();
    const profileStore = new CandidateProfileRepository(dir);

    profileStore.save({
      id: "default",
      active: true,
      fullName: "Carlos Navarro",
      replyToEmail: "carlos@ejemplo.es",
      location: { municipalityOrPostalCode: "28901", maxRadiusKm: 30 },
      education: ["Máster de Profesorado"],
      experienceSummary: "Profesor de matemáticas en secundaria.",
      experienceYears: 4,
      requirements: ["master_profesorado"],
      languages: [],
      targetSectors: ["educacion_formacion"],
      targetRoles: ["profesor matemáticas"],
      workSchedules: [],
      contractTypes: [],
      workplaceModes: [],
      minAnnualGrossEur: 28000,
      exclusions: { blockedCompanies: [], blockedDomains: [], noOwnVehicle: false, excludedTags: [] },
      sendingPolicy: { mode: "dry_run", paused: false, maxPerDay: 5, maxPerHour: 2, cooldownDaysPerRecipient: 30 },
      updatedAt: "2026-12-28T09:00:00Z"
    });

    // Sin parámetros manuales: toma role, sector y ubicación (resuelve CP 28901 -> Getafe, Madrid) del perfil
    const fromProfile = executeBuildSearchLinks({}, { profileStore });
    expect(fromProfile.usedProfile).toBe(true);
    expect(fromProfile.effectiveFilters.query).toBe("profesor matemáticas");
    expect(fromProfile.effectiveFilters.location).toBe("Getafe");
    expect(fromProfile.effectiveFilters.resolvedProvince).toBe("Madrid");
    expect(fromProfile.effectiveFilters.sector).toBe("educacion_formacion");
    expect(fromProfile.salaryConventionReference?.boeReference).toBe("BOE-A-2021-15759");

    // En sector educación incluye además colegios.es y ecmadrid.org/servicios/talento/
    const eduPortalIds = fromProfile.links.map((l) => l.portalId);
    expect(eduPortalIds).toContain("colegios_es");
    expect(eduPortalIds).toContain("ecmadrid_talento");
    const colegiosLink = fromProfile.links.find((l) => l.portalId === "colegios_es");
    const ecmadridLink = fromProfile.links.find((l) => l.portalId === "ecmadrid_talento");
    expect(colegiosLink?.url).toContain("https://colegios.es/empleoprofesores/");
    expect(colegiosLink?.url).toContain(encodeURIComponent("profesor matemáticas"));
    expect(ecmadridLink?.url).toBe("https://www.ecmadrid.org/servicios/talento/");

    // Sobrescribiendo query y location manualmente a otro sector: NO incluye portales exclusivos de educación
    const overridden = executeBuildSearchLinks(
      { query: "cajero", location: "A Coruña", sector: "comercio_retail" },
      { profileStore }
    );
    expect(overridden.effectiveFilters.query).toBe("cajero");
    expect(overridden.effectiveFilters.location).toBe("A Coruña");
    expect(overridden.effectiveFilters.resolvedProvince).toBe("A Coruña");
    expect(overridden.links[0]?.url).toContain(encodeURIComponent("A Coruña"));
    expect(overridden.links.map((l) => l.portalId)).not.toContain("colegios_es");
    expect(overridden.links.map((l) => l.portalId)).not.toContain("ecmadrid_talento");
    expect(overridden.salaryConventionReference?.conventionId).toContain("comercio");

    // Sin query ni sector ni perfil activo lanza error claro
    expect(() => executeBuildSearchLinks({ useActiveProfile: false }, { profileStore })).toThrow(
      /query|sector|perfil/i
    );
  });

  it("expone build_search_links en tools/list del servidor MCP y responde correctamente al invocarla", async () => {
    const dir = createTempDir();
    const server = createEmpleoMcpServer({ privateDir: dir });
    const client = new Client({ name: "test-search-links", version: "0.1.0" });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);
      expect(names).toContain("build_search_links");

      const callRes = await client.callTool({
        name: "build_search_links",
        arguments: {
          query: "dependiente moda",
          location: "Sevilla",
          useActiveProfile: false
        }
      });

      const items = callRes.content as Array<{ type: string; text?: string }>;
      const payload = JSON.parse(items[0]?.text ?? "{}") as {
        links: Array<{ portalId: string; url: string }>;
        salaryConventionReference: { source: string; annualGrossMinEur: number } | null;
      };

      expect(payload.links.map((l) => l.portalId)).toEqual([
        "infojobs",
        "indeed_es",
        "linkedin_es",
        "age_empleo_publico"
      ]);
      expect(payload.links[0]?.url).toContain(encodeURIComponent("dependiente moda"));
      expect(payload.salaryConventionReference?.source).toBe("convenio_boe");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
