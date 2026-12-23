import { AdapterError } from "../domain/errors.js";

export interface HttpClientOptions {
  minIntervalMs?: number;
  timeoutMs?: number;
  maxRetries?: number;
  maxResponseBytes?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 30_000);
  }
  const timestamp = Date.parse(header);
  if (Number.isFinite(timestamp)) {
    const wait = timestamp - Date.now();
    return wait > 0 ? Math.min(wait, 30_000) : undefined;
  }
  return undefined;
}

/**
 * Cliente HTTP respetuoso para conectores públicos de ATS y portales de empleo:
 * - Espaciado mínimo por dominio (evita saturar servidores ajenos)
 * - Reintentos acotados con backoff exponencial y respeto a Retry-After
 * - Límite estricto de tamaño de respuesta y timeout
 */
export class PoliteHttpClient {
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxResponseBytes: number;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;
  private readonly lastRequestByHost = new Map<string, number>();

  constructor(options: HttpClientOptions = {}) {
    this.minIntervalMs = options.minIntervalMs ?? 600;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.maxResponseBytes = options.maxResponseBytes ?? 16 * 1024 * 1024;
    this.userAgent =
      options.userAgent ?? "mi-mcp-empleo/0.1.0 (+https://github.com/open-source/mi-mcp-empleo)";
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private async throttle(host: string): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const prev = this.lastRequestByHost.get(host) ?? 0;
    const wait = prev + this.minIntervalMs - Date.now();
    if (wait > 0) {
      await sleep(wait);
    }
    this.lastRequestByHost.set(host, Date.now());
  }

  private async readTextCapped(response: Response): Promise<string> {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > this.maxResponseBytes) {
      throw new AdapterError(
        "http_error",
        `Respuesta demasiado grande (${buffer.byteLength} bytes > ${this.maxResponseBytes})`
      );
    }
    return buffer.toString("utf8");
  }

  async fetchText(url: string, options: RequestOptions = {}): Promise<string> {
    const parsedUrl = new URL(url);
    const host = parsedUrl.host.toLowerCase();

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.throttle(host);

      const timeoutSignal = AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs);
      const signal = options.signal
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal;

      try {
        const response = await this.fetchImpl(url, {
          method: options.method ?? "GET",
          headers: {
            "User-Agent": this.userAgent,
            Accept: "text/html, application/json, application/xml, text/xml;q=0.9, */*;q=0.8",
            ...options.headers
          },
          body: options.body,
          signal
        });

        if (response.ok) {
          return await this.readTextCapped(response);
        }

        if (RETRYABLE_STATUS.has(response.status) && attempt < this.maxRetries) {
          const retryDelay =
            parseRetryAfterMs(response.headers.get("retry-after")) ??
            Math.min(1000 * 2 ** attempt, 8000);
          await sleep(retryDelay);
          continue;
        }

        throw new AdapterError(
          response.status === 429 ? "rate_limited" : "http_error",
          `HTTP ${response.status} al consultar ${host}`,
          { url, status: response.status }
        );
      } catch (err) {
        if (err instanceof AdapterError) {
          throw err;
        }
        if (attempt < this.maxRetries) {
          await sleep(Math.min(1000 * 2 ** attempt, 8000));
          continue;
        }
        throw new AdapterError(
          "http_error",
          `Error de red consultando ${host}: ${err instanceof Error ? err.message : String(err)}`,
          { url }
        );
      }
    }

    throw new AdapterError("http_error", `Reintentos agotados para ${url}`, { url });
  }

  async fetchJson<T = unknown>(url: string, options: RequestOptions = {}): Promise<T> {
    const text = await this.fetchText(url, {
      ...options,
      headers: {
        Accept: "application/json",
        ...options.headers
      }
    });

    try {
      return JSON.parse(text) as T;
    } catch {
      throw new AdapterError("adapter_error", `JSON inválido devuelto por ${url}`, { url });
    }
  }
}
