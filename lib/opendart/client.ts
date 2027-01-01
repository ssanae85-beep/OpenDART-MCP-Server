import { AsyncLocalStorage } from "node:async_hooks";
import { checkResponse, OpenDartNetworkError } from "./errors";

const BASE_URL = "https://opendart.fss.or.kr/api";
const DEFAULT_TIMEOUT = 30000;
const BINARY_TIMEOUT = 55000;
const DEFAULT_RETRIES = 2;
const BINARY_RETRIES = 3;
const RETRY_DELAYS = [1000, 2000, 4000];

/**
 * The API key of the HTTP request being served.
 *
 * One server process handles many users' requests, several at a time, so the
 * key must never sit in a module variable: a caller without a key would then be
 * served with whoever's key arrived last. AsyncLocalStorage scopes it to the
 * request and everything awaited inside it.
 */
const requestKey = new AsyncLocalStorage<string | undefined>();

export function runWithApiKey<T>(key: string | undefined, fn: () => T): T {
  return requestKey.run(key || undefined, fn);
}

export function getRequestApiKey(): string | undefined {
  return requestKey.getStore();
}

export function resolveApiKey(toolParamKey?: string): string {
  const key = toolParamKey || getRequestApiKey() || process.env.OPENDART_API_KEY;
  if (!key) {
    throw new Error(
      "[OpenDART] API key required. Send it in the connector's x-api-key request header, or add ?opendart_key=YOUR_KEY to the URL (free key: https://opendart.fss.or.kr/). / " +
      "API 키가 필요합니다. 커넥터의 요청 헤더(Request headers) x-api-key 에 키를 넣거나, URL 끝에 ?opendart_key=발급받은키 를 붙여 연결하세요. (무료 발급: https://opendart.fss.or.kr/)"
    );
  }
  return key;
}

interface FetchOptions {
  timeout?: number;
  retries?: number;
  endpoint?: string;
  /** Called before each backoff. Retries are otherwise silent, which makes an
   *  unattended run that dies after several attempts impossible to diagnose. */
  onRetry?: (info: { attempt: number; maxAttempts: number; delayMs: number; error: Error }) => void;
}

async function fetchWithRetry(
  url: string,
  options: FetchOptions = {}
): Promise<Response> {
  const { timeout = DEFAULT_TIMEOUT, retries = DEFAULT_RETRIES, endpoint = "unknown", onRetry } = options;
  let lastError: Error | null = null;

  const backoff = async (attempt: number, error: Error) => {
    const delayMs = RETRY_DELAYS[Math.min(attempt, RETRY_DELAYS.length - 1)];
    onRetry?.({ attempt: attempt + 1, maxAttempts: retries + 1, delayMs, error });
    await new Promise((r) => setTimeout(r, delayMs));
  };

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
      if (response.status === 429 || response.status >= 500) {
        lastError = new OpenDartNetworkError("http", endpoint, attempt + 1, retries + 1, response.status);
        if (attempt < retries) {
          await backoff(attempt, lastError);
          continue;
        }
      }
      return response;
    } catch (err) {
      // AbortSignal.timeout() raises TimeoutError, not AbortError. Matching only
      // AbortError left every timeout falling through as a bare DOMException,
      // losing the retry hint the message is supposed to carry.
      if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
        lastError = new OpenDartNetworkError("timeout", endpoint, attempt + 1, retries + 1);
      } else if (err instanceof TypeError) {
        lastError = new OpenDartNetworkError("network", endpoint, attempt + 1, retries + 1);
      } else {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
      if (attempt < retries) {
        await backoff(attempt, lastError);
      }
    }
  }
  throw lastError || new Error("Request failed after retries");
}

export async function getJson(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string
): Promise<Record<string, unknown>> {
  const url = new URL(`${BASE_URL}/${endpoint}.json`);
  url.searchParams.set("crtfc_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v) url.searchParams.set(k, v);
  }

  const response = await fetchWithRetry(url.toString(), {
    timeout: DEFAULT_TIMEOUT,
    retries: DEFAULT_RETRIES,
    endpoint,
  });
  if (!response.ok) {
    throw new OpenDartNetworkError("http", endpoint, 1, 1, response.status);
  }

  const data = await response.json() as { status: string; message: string; [key: string]: unknown };
  checkResponse(data, endpoint);
  return data;
}

/**
 * Fetch a binary (ZIP) endpoint.
 *
 * The BINARY_TIMEOUT/BINARY_RETRIES defaults can exceed Vercel's 60s function
 * limit in the worst case, so callers running inside a request should pass a
 * budget that fits (see lib/tools/document.ts).
 */
export async function getBinary(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string,
  options: { timeout?: number; retries?: number; onRetry?: FetchOptions["onRetry"] } = {}
): Promise<ArrayBuffer> {
  const url = new URL(`${BASE_URL}/${endpoint}.xml`);
  url.searchParams.set("crtfc_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v) url.searchParams.set(k, v);
  }

  const response = await fetchWithRetry(url.toString(), {
    timeout: options.timeout ?? BINARY_TIMEOUT,
    retries: options.retries ?? BINARY_RETRIES,
    endpoint,
    onRetry: options.onRetry,
  });
  if (!response.ok) {
    throw new OpenDartNetworkError("http", endpoint, 1, 1, response.status);
  }

  return response.arrayBuffer();
}
