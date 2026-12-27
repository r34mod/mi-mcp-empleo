import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryTransport } from "../src/mailer/transports/index.js";
import { extractProfileSuggestionsFromText } from "../src/profile/cv-text-extractor.js";
import { createWebRequestHandler } from "../src/web/handler.js";

const tempDirs: string[] = [];
const activeServers: Server[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mi-mcp-empleo-web-"));
  tempDirs.push(dir);
  return dir;
}

async function startTestWebServer(options: {
  privateDir: string;
  mode?: "local" | "cloud";
  mailTransport?: InMemoryTransport;
}): Promise<{ baseUrl: string; server: Server }> {
  const projectRoot = fileURLToPath(new URL("..", import.meta.url));
  const handler = createWebRequestHandler({
    projectRoot,
    indexPath: resolve(projectRoot, "data/index/jobs.json"),
    privateDir: options.privateDir,
    mode: options.mode ?? "local",
    mailTransport: options.mailTransport,
    mxResolver: async () => [{ exchange: "mx.test.es", priority: 10 }]
  });

  const server = createServer((req, res) => {
    void handler(req, res);
  });
  activeServers.push(server);

  await new Promise<void>((resolveListen) => {
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return { baseUrl: `http://127.0.0.1:${port}`, server };
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const s = activeServers.pop()!;
    await new Promise<void>((res) => s.close(() => res()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Versión Web + API + Auto-rellenado de CV (src/web/)", () => {
  it("extrae automáticamente sector, estudios, requisitos, ubicación y contacto desde texto del CV", () => {
    const suggestions = extractProfileSuggestionsFromText(
      "Farmacéutica adjunta colegiada en Madrid (28001). Grado en Farmacia, 4 años de experiencia en oficina de farmacia. Inglés B2. Tel: +34 612 345 678. Email: lucia.farmacia@correo.es"
    );

    expect(suggestions.replyToEmail).toBe("lucia.farmacia@correo.es");
    expect(suggestions.phone).toContain("612 345 678");
    expect(suggestions.municipalityOrPostalCode).toBe("28001");
    expect(suggestions.targetSectors).toContain("sanidad_cuidados");
    expect(suggestions.requirements).toContain("colegiacion_sanitaria");
    expect(suggestions.education).toContain("Grado en Farmacia");
    expect(suggestions.experienceYears).toBe(4);
  });

  it("sirve la SPA en / y expone /api/health, /api/conventions, /api/validate-cv, /api/match, /api/draft-email y /api/send-application", async () => {
    const dir = createTempDir();
    const transport = new InMemoryTransport();
    const { baseUrl } = await startTestWebServer({
      privateDir: dir,
      mode: "local",
      mailTransport: transport
    });

    // 1. HTML principal de la web
    const homeRes = await fetch(`${baseUrl}/`);
    expect(homeRes.status).toBe(200);
    const html = await homeRes.text();
    expect(html).toContain("Empleo España IA");

    // 2. Salud del servidor
    const health = (await (await fetch(`${baseUrl}/api/health`)).json()) as {
      status: string;
      totalOffers: number;
      totalConventions: number;
    };
    expect(health.status).toBe("ok");
    expect(health.totalOffers).toBeGreaterThanOrEqual(19);
    expect(health.totalConventions).toBeGreaterThanOrEqual(13);

    // 3. Consulta de convenios BOE
    const boe = (await (await fetch(`${baseUrl}/api/conventions?query=electricista`)).json()) as {
      totalAgreementsMatched: number;
    };
    expect(boe.totalAgreementsMatched).toBe(1);

    // 4. Validación de CV: rechaza PDF corrupto y acepta PDF válido con magic bytes %PDF-
    const badCvRes = await fetch(`${baseUrl}/api/validate-cv`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "falso.pdf",
        contentBase64: Buffer.from("no soy un pdf").toString("base64"),
        fullName: "Elena Torres"
      })
    });
    expect(badCvRes.status).toBe(400);

    const goodCvRes = await fetch(`${baseUrl}/api/validate-cv`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "mi-cv.pdf",
        contentBase64: Buffer.from("%PDF-1.7\n% CV Elena\n%%EOF\n").toString("base64"),
        fullName: "Elena Torres"
      })
    });
    expect(goodCvRes.status).toBe(200);
    const goodCvData = (await goodCvRes.json()) as {
      valid: boolean;
      cv: { attachmentName: string; filePath: string; sha256: string; mimeType: string; sizeBytes: number; registeredAt: string };
    };
    expect(goodCvData.valid).toBe(true);
    expect(goodCvData.cv.attachmentName).toBe("CV_Elena_Torres.pdf");

    // 5. Matching personalizado
    const profile = {
      id: "default",
      active: true,
      fullName: "Elena Torres",
      replyToEmail: "elena.torres@candidata.es",
      location: { municipalityOrPostalCode: "Córdoba", maxRadiusKm: 40 },
      education: ["FP Grado Medio Instalaciones Eléctricas"],
      experienceSummary: "5 años en instalaciones eléctricas.",
      experienceYears: 5,
      requirements: ["carnet_b", "tpc_construccion", "prl_basico"],
      languages: [],
      targetSectors: ["construccion_oficios"],
      targetRoles: ["Electricista"],
      workSchedules: ["completa"],
      contractTypes: ["indefinido"],
      workplaceModes: ["presencial"],
      minAnnualGrossEur: 20000,
      exclusions: { blockedCompanies: [], blockedDomains: [], noOwnVehicle: false, excludedTags: [] },
      cv: goodCvData.cv,
      sendingPolicy: {
        mode: "dry_run",
        paused: false,
        maxPerDay: 10,
        maxPerHour: 5,
        cooldownDaysPerRecipient: 30
      },
      updatedAt: "2026-12-27T19:00:00Z"
    };

    const matchRes = await fetch(`${baseUrl}/api/match`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile, onlyDirectEmail: true, minScore: 50 })
    });
    expect(matchRes.status).toBe(200);
    const matchData = (await matchRes.json()) as {
      totalMatches: number;
      matches: Array<{ offerId: string; score: number }>;
    };
    expect(matchData.totalMatches).toBe(1);
    const offerId = matchData.matches[0]!.offerId;

    // 6. Redacción de correo + enlaces 1-clic Gmail/mailto respetando el asunto literal
    const draftRes = await fetch(`${baseUrl}/api/draft-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile, offerId })
    });
    expect(draftRes.status).toBe(200);
    const draftData = (await draftRes.json()) as {
      drafted: { subject: string; usedOfferSubjectInstruction: boolean };
      links: { gmailComposeUrl: string; mailtoUrl: string };
    };
    expect(draftData.drafted.subject).toBe("Oficial Electricista Córdoba");
    expect(draftData.drafted.usedOfferSubjectInstruction).toBe(true);
    expect(draftData.links.gmailComposeUrl).toContain("mail.google.com");

    // 7. Simulación dryRun=true vía /api/send-application
    const sendDryRes = await fetch(`${baseUrl}/api/send-application`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile, offerId, dryRun: true })
    });
    expect(sendDryRes.status).toBe(200);
    const sendDryData = (await sendDryRes.json()) as { status: string; dryRun: boolean };
    expect(sendDryData.status).toBe("dry_run_ok");
    expect(sendDryData.dryRun).toBe(true);
    expect(transport.sentMessages).toHaveLength(0);
  });

  it("funciona en modo cloud (Vercel stateless) sin escribir archivos privados en servidor", async () => {
    const dir = createTempDir();
    const { baseUrl } = await startTestWebServer({ privateDir: dir, mode: "cloud" });

    const health = (await (await fetch(`${baseUrl}/api/health`)).json()) as { mode: string };
    expect(health.mode).toBe("cloud");

    const cvRes = await fetch(`${baseUrl}/api/validate-cv`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "cv.pdf",
        contentBase64: Buffer.from("%PDF-1.7\n% Cloud CV\n%%EOF\n").toString("base64"),
        fullName: "Carlos Ruiz"
      })
    });
    expect(cvRes.status).toBe(200);
    const cvData = (await cvRes.json()) as { valid: boolean; cv: { filePath: string } };
    expect(cvData.valid).toBe(true);
    expect(cvData.cv.filePath.startsWith("browser://")).toBe(true);
  });
});
