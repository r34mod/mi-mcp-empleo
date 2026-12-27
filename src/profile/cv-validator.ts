import { createHash } from "node:crypto";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import type { AllowedCvMimeType, CvMetadata } from "./schema.js";

export const DEFAULT_MAX_CV_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ValidatedCvFile {
  buffer: Buffer;
  filePath: string;
  mimeType: AllowedCvMimeType;
  extension: ".pdf" | ".docx";
  sizeBytes: number;
  sha256: string;
}

export interface CvValidationResult {
  valid: boolean;
  file?: ValidatedCvFile;
  errors: string[];
}

function isPdfMagic(buf: Buffer): boolean {
  return (
    buf.length >= 5 &&
    buf[0] === 0x25 && // %
    buf[1] === 0x50 && // P
    buf[2] === 0x44 && // D
    buf[3] === 0x46 && // F
    buf[4] === 0x2d // -
  );
}

function isZipMagic(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x50 && // P
    buf[1] === 0x4b && // K
    buf[2] === 0x03 &&
    buf[3] === 0x04
  );
}

export function buildProfessionalCvFilename(fullName: string, extension: ".pdf" | ".docx"): string {
  const safe = fullName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  const base = safe || "Candidato";
  return `CV_${base}${extension}`;
}

/**
 * Valida la existencia, legibilidad, tamaño (0 < bytes <= 5 MB), cabecera mágica real
 * (%PDF- para PDF, PK\x03\x04 para DOCX) e integridad SHA-256 de un archivo de CV.
 */
export function validateCvFile(
  rawFilePath: string,
  options: { maxBytes?: number; expectedSha256?: string } = {}
): CvValidationResult {
  const errors: string[] = [];
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_CV_BYTES;
  const resolvedPath = resolve(rawFilePath);

  if (!existsSync(resolvedPath)) {
    return { valid: false, errors: [`El archivo CV no existe en "${resolvedPath}".`] };
  }

  try {
    accessSync(resolvedPath, constants.R_OK);
  } catch {
    return { valid: false, errors: [`El archivo CV en "${resolvedPath}" no tiene permisos de lectura.`] };
  }

  let stats;
  try {
    stats = statSync(resolvedPath);
  } catch (err) {
    return {
      valid: false,
      errors: [`No se pudo inspeccionar el archivo CV: ${err instanceof Error ? err.message : String(err)}`]
    };
  }

  if (!stats.isFile()) {
    return { valid: false, errors: [`La ruta "${resolvedPath}" no es un archivo regular.`] };
  }

  if (stats.size === 0) {
    return { valid: false, errors: ["El archivo CV está vacío (0 bytes)."] };
  }

  if (stats.size > maxBytes) {
    return {
      valid: false,
      errors: [
        `El archivo CV supera el límite permitido (${stats.size} bytes > ${maxBytes} bytes).`
      ]
    };
  }

  const ext = extname(resolvedPath).toLowerCase();
  if (ext !== ".pdf" && ext !== ".docx") {
    return {
      valid: false,
      errors: [`Formato de CV no soportado ("${ext || "sin extensión"}"). Usa .pdf o .docx.`]
    };
  }

  let buffer: Buffer;
  try {
    buffer = readFileSync(resolvedPath);
  } catch (err) {
    return {
      valid: false,
      errors: [`No se pudo leer el archivo CV: ${err instanceof Error ? err.message : String(err)}`]
    };
  }

  if (buffer.byteLength === 0) {
    return { valid: false, errors: ["El contenido leído del CV está vacío."] };
  }

  let mimeType: AllowedCvMimeType;
  if (ext === ".pdf") {
    if (!isPdfMagic(buffer)) {
      errors.push("El archivo .pdf no tiene una cabecera PDF válida (%PDF-). Puede estar corrupto.");
    }
    mimeType = "application/pdf";
  } else {
    if (!isZipMagic(buffer)) {
      errors.push("El archivo .docx no tiene una cabecera ZIP/Office válida (PK\\x03\\x04). Puede estar corrupto.");
    }
    mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }

  const sha256 = createHash("sha256").update(buffer).digest("hex");
  if (options.expectedSha256 && sha256.toLowerCase() !== options.expectedSha256.toLowerCase()) {
    errors.push(
      `La huella SHA-256 del CV ha cambiado desde su registro (esperado ${options.expectedSha256.slice(0, 12)}…, actual ${sha256.slice(0, 12)}…). Vuelve a registrar el CV antes de enviar.`
    );
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    file: {
      buffer,
      filePath: resolvedPath,
      mimeType,
      extension: ext,
      sizeBytes: buffer.byteLength,
      sha256
    }
  };
}

/**
 * Valida un CV y guarda una copia segura en la bóveda privada local para
 * evitar fallos si el usuario borra o mueve el archivo original de Descargas.
 */
export function registerValidatedCv(params: {
  sourceFilePath: string;
  fullName: string;
  profileId: string;
  privateDir: string;
  customAttachmentName?: string;
  copyToVault?: boolean;
  nowIso?: string;
}): CvMetadata {
  const check = validateCvFile(params.sourceFilePath);
  if (!check.valid || !check.file) {
    throw new Error(`CV inválido: ${check.errors.join(" ")}`);
  }

  const attachmentName =
    params.customAttachmentName?.trim() ||
    buildProfessionalCvFilename(params.fullName, check.file.extension);

  let storedPath = check.file.filePath;
  if (params.copyToVault !== false) {
    const vaultDir = join(params.privateDir, "cvs", params.profileId);
    mkdirSync(vaultDir, { recursive: true });
    storedPath = join(vaultDir, `${check.file.sha256.slice(0, 12)}_${attachmentName}`);
    copyFileSync(check.file.filePath, storedPath);

    // Re-verificamos la copia recién escrita en disco
    const verifyCopy = validateCvFile(storedPath, { expectedSha256: check.file.sha256 });
    if (!verifyCopy.valid) {
      throw new Error(`Error verificando copia local del CV: ${verifyCopy.errors.join(" ")}`);
    }
  }

  return {
    filePath: storedPath,
    attachmentName,
    mimeType: check.file.mimeType,
    sizeBytes: check.file.sizeBytes,
    sha256: check.file.sha256,
    registeredAt: params.nowIso ?? new Date().toISOString()
  };
}
