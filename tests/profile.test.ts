import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createEmpleoMcpServer } from "../src/mcp/server.js";
import {
  DEFAULT_MAX_CV_BYTES,
  registerValidatedCv,
  validateCvFile
} from "../src/profile/cv-validator.js";
import { CandidateProfileRepository } from "../src/profile/repository.js";
import { CandidateProfileSchema, CvMetadataSchema } from "../src/profile/schema.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-profile-"));
  tempDirs.push(dir);
  return dir;
}

function parseToolPayload(result: { content: unknown }): Record<string, unknown> {
  const items = result.content as Array<{ type: string; text?: string }>;
  const first = items.find((c) => c.type === "text");
  if (!first?.text) {
    throw new Error("La herramienta MCP no devolvió texto JSON.");
  }
  return JSON.parse(first.text) as Record<string, unknown>;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Módulo de perfil de candidato y gestión de CV (src/profile/)", () => {
  it("guarda y lee de forma atómica el perfil por defecto en profile.json validado con Zod", () => {
    const privateDir = createTempDir();
    const repo = new CandidateProfileRepository(privateDir);

    expect(repo.get()).toBeUndefined();

    const saved = repo.save({
      id: "default",
      active: true,
      fullName: "Laura Sánchez Gómez",
      replyToEmail: "laura.sanchez@ejemplo-candidato.es",
      phone: "+34 611 222 333",
      location: {
        municipalityOrPostalCode: "28901",
        maxRadiusKm: 25
      },
      education: ["Grado en Enfermería", "Máster en Urgencias"],
      experienceSummary: "3 años en planta hospitalaria y consultas externas.",
      experienceYears: 3,
      requirements: ["colegiacion_sanitaria", "disponibilidad_turnos"],
      languages: [{ language: "inglés", level: "B2" }],
      targetSectors: ["sanidad_cuidados"],
      targetRoles: ["Enfermero/a"],
      workSchedules: ["completa", "turnos"],
      contractTypes: ["indefinido"],
      workplaceModes: ["presencial"],
      minAnnualGrossEur: 24000,
      exclusions: {
        blockedCompanies: ["Clínica Excluida S.A."],
        blockedDomains: ["spam-empresa.es"],
        noOwnVehicle: true,
        excludedTags: []
      },
      sendingPolicy: {
        mode: "dry_run",
        paused: false,
        maxPerDay: 10,
        maxPerHour: 5,
        cooldownDaysPerRecipient: 30
      },
      updatedAt: "2026-12-27T18:00:00Z"
    });

    expect(existsSync(join(privateDir, "profile.json"))).toBe(true);
    const reloaded = repo.get("default");
    expect(reloaded).toEqual(saved);
    expect(CandidateProfileSchema.parse(reloaded).exclusions.noOwnVehicle).toBe(true);
    expect(repo.listIds()).toContain("default");
  });

  it("valida archivos PDF (%PDF-) y DOCX (PK\\x03\\x04) reales y calcula su SHA-256 exacto", () => {
    const dir = createTempDir();

    const pdfBytes = Buffer.from("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n", "utf8");
    const pdfPath = join(dir, "cv-laura.pdf");
    writeFileSync(pdfPath, pdfBytes);
    const expectedPdfSha = createHash("sha256").update(pdfBytes).digest("hex");

    const pdfCheck = validateCvFile(pdfPath);
    expect(pdfCheck.valid).toBe(true);
    expect(pdfCheck.file?.mimeType).toBe("application/pdf");
    expect(pdfCheck.file?.sizeBytes).toBe(pdfBytes.byteLength);
    expect(pdfCheck.file?.sha256).toBe(expectedPdfSha);

    const docxBytes = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from("word/document.xml")
    ]);
    const docxPath = join(dir, "cv-laura.docx");
    writeFileSync(docxPath, docxBytes);
    const expectedDocxSha = createHash("sha256").update(docxBytes).digest("hex");

    const docxCheck = validateCvFile(docxPath);
    expect(docxCheck.valid).toBe(true);
    expect(docxCheck.file?.mimeType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(docxCheck.file?.sha256).toBe(expectedDocxSha);

    const registered = registerValidatedCv({
      sourceFilePath: pdfPath,
      fullName: "Laura Sánchez Gómez",
      profileId: "default",
      privateDir: dir
    });
    const parsedMeta = CvMetadataSchema.parse(registered);
    expect(parsedMeta.attachmentName).toBe("CV_Laura_Sanchez_Gomez.pdf");
    expect(parsedMeta.sha256).toBe(expectedPdfSha);
    expect(existsSync(parsedMeta.filePath)).toBe(true);
  });

  it("rechaza CVs inexistentes, vacíos (0 bytes), > 5 MB, extensión no soportada o con cabecera falsa", () => {
    const dir = createTempDir();

    // 1. Inexistente
    expect(validateCvFile(join(dir, "no-existe.pdf")).valid).toBe(false);

    // 2. Vacío (0 bytes)
    const emptyPath = join(dir, "vacio.pdf");
    writeFileSync(emptyPath, "");
    const emptyRes = validateCvFile(emptyPath);
    expect(emptyRes.valid).toBe(false);
    expect(emptyRes.errors.join(" ")).toContain("0 bytes");

    // 3. Mayor de 5 MB
    const oversizedPath = join(dir, "gigante.pdf");
    const oversized = Buffer.alloc(DEFAULT_MAX_CV_BYTES + 1, 0x41);
    Buffer.from("%PDF-").copy(oversized, 0);
    writeFileSync(oversizedPath, oversized);
    const oversizedRes = validateCvFile(oversizedPath);
    expect(oversizedRes.valid).toBe(false);
    expect(oversizedRes.errors.join(" ")).toContain("supera el límite");

    // 4. PDF con cabecera falsa
    const fakePdfPath = join(dir, "falso.pdf");
    writeFileSync(fakePdfPath, "Esto es texto plano, no un PDF");
    const fakePdfRes = validateCvFile(fakePdfPath);
    expect(fakePdfRes.valid).toBe(false);
    expect(fakePdfRes.errors.join(" ")).toContain("%PDF-");

    // 5. DOCX con cabecera falsa
    const fakeDocxPath = join(dir, "falso.docx");
    writeFileSync(fakeDocxPath, "NO_ZIP_HEADER");
    const fakeDocxRes = validateCvFile(fakeDocxPath);
    expect(fakeDocxRes.valid).toBe(false);
    expect(fakeDocxRes.errors.join(" ")).toContain("PK\\x03\\x04");

    // 6. Extensión no permitida
    const txtPath = join(dir, "cv.txt");
    writeFileSync(txtPath, "Mi curriculum en texto");
    expect(validateCvFile(txtPath).valid).toBe(false);
  });

  it("ejecuta upsert_candidate_profile, get_candidate_profile y register_cv a través del servidor MCP", async () => {
    const privateDir = createTempDir();
    const projectRoot = fileURLToPath(new URL("..", import.meta.url));
    const indexPath = resolve(projectRoot, "data/index/jobs.json");

    const server = createEmpleoMcpServer({ indexPath, privateDir });
    const client = new Client({ name: "profile-test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // Antes de crearlo devuelve found=false
      const emptyGet = parseToolPayload(
        await client.callTool({ name: "get_candidate_profile", arguments: {} })
      );
      expect(emptyGet.found).toBe(false);

      // Crear perfil por defecto -> persiste en profile.json
      const upsertRes = parseToolPayload(
        await client.callTool({
          name: "upsert_candidate_profile",
          arguments: {
            active: true,
            full_name: "Carlos Ruiz Navarro",
            reply_to_email: "carlos.ruiz@correo.es",
            municipality_or_postal_code: "Getafe",
            max_radius_km: 25,
            education: ["FP Grado Medio Transporte y Logística"],
            experience_summary: "4 años como carretillero retráctil y mozo de almacén.",
            requirements: ["carnet_b", "carnet_carretillero"],
            languages: [{ language: "inglés", level: "B1" }],
            target_sectors: ["logistica_transporte"],
            work_schedules: ["completa", "turnos"],
            contract_types: ["indefinido"],
            min_annual_gross_eur: 20000,
            no_own_vehicle: false,
            blocked_companies: ["Empresa Vetada"],
            blocked_domains: ["vetada.es"]
          }
        })
      );
      expect(upsertRes.saved).toBe(true);
      expect(existsSync(join(privateDir, "profile.json"))).toBe(true);

      // Registrar CV PDF válido
      const cvPath = join(privateDir, "cv-carlos.pdf");
      writeFileSync(cvPath, "%PDF-1.7\n% CV Carlos\n%%EOF\n");
      const registerRes = parseToolPayload(
        await client.callTool({
          name: "register_cv",
          arguments: { file_path: cvPath }
        })
      );
      expect(registerRes.registered).toBe(true);
      const cvMeta = registerRes.cv as { attachmentName: string; mimeType: string; sha256: string };
      expect(cvMeta.attachmentName).toBe("CV_Carlos_Ruiz_Navarro.pdf");
      expect(cvMeta.mimeType).toBe("application/pdf");
      expect(cvMeta.sha256).toMatch(/^[a-f0-9]{64}$/);

      // Leer perfil actualizado con el CV ya enlazado
      const getRes = parseToolPayload(
        await client.callTool({ name: "get_candidate_profile", arguments: {} })
      );
      expect(getRes.found).toBe(true);
      expect(getRes.hasCvRegistered).toBe(true);
      const profile = getRes.profile as {
        active: boolean;
        replyToEmail: string;
        location: { maxRadiusKm: number };
        cv: { attachmentName: string };
      };
      expect(profile.active).toBe(true);
      expect(profile.replyToEmail).toBe("carlos.ruiz@correo.es");
      expect(profile.location.maxRadiusKm).toBe(25);
      expect(profile.cv.attachmentName).toBe("CV_Carlos_Ruiz_Navarro.pdf");

      // Rechaza CV corrupto vía MCP devolviendo isError=true
      const badPdfPath = join(privateDir, "roto.pdf");
      writeFileSync(badPdfPath, "no-es-un-pdf");
      const badCvCall = await client.callTool({
        name: "register_cv",
        arguments: { file_path: badPdfPath }
      });
      expect(badCvCall.isError).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
