export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly statusText: string,
    public readonly body: unknown,
  ) {
    super(extractApiErrorMessage(status, statusText, body));
    this.name = "ApiError";
  }
}

export const API_FORBIDDEN_EVENT = "paypoq:api-forbidden";

export interface ApiForbiddenDetail {
  message: string;
  path?: string;
  method?: string;
}

interface ApiClientOptions extends RequestInit {
  skipAuth?: boolean;
  skipAuthRefresh?: boolean;
  /** When true, 403 does not broadcast global banner (caller handles it). */
  silentForbidden?: boolean;
}

let accessToken: string | null = null;
let activeFactoryId: string | null = null;
let refreshSessionHandler: (() => Promise<boolean>) | null = null;
let contextGeneration = 0;
let contextIdentity = "";
let contextBaseIdentity = "";
const pending = new Set<AbortController>();
const contextInvalidators = new Set<() => void>();
const contextListeners = new Set<() => void>();

export class StaleApiContextError extends Error {
  constructor() { super("Request context changed."); this.name = "StaleApiContextError"; }
}

export const getApiContextGeneration = () => contextGeneration;
export function subscribeApiContext(listener: () => void): () => void {
  contextListeners.add(listener);
  return () => { contextListeners.delete(listener); };
}
export function subscribeApiContextInvalidation(listener: () => void): () => void {
  contextInvalidators.add(listener);
  return () => { contextInvalidators.delete(listener); };
}
function invalidateApiContext() {
  contextGeneration++;
  for (const controller of pending) controller.abort();
  for (const invalidate of contextInvalidators) invalidate();
  for (const listener of contextListeners) listener();
}
export function setApiSessionContext(value: {
  tenantId: string; user: { id: string }; activeFactoryId: string | null;
  accessV2?: { authorizationRevision: string; mode: string };
  permissions: string[]; roles: string[];
} | null): void {
  const base = value ? JSON.stringify([value.tenantId, value.user.id,
    value.accessV2?.authorizationRevision ?? null,
    value.accessV2?.mode ?? null, [...value.roles].sort(), [...value.permissions].sort()]) : "";
  const identity = value ? `${base}|${value.activeFactoryId ?? "none"}` : "";
  if (identity !== contextIdentity) {
    contextBaseIdentity = base;
    contextIdentity = identity;
    activeFactoryId = value?.activeFactoryId ?? null;
    invalidateApiContext();
  }
}

export function setApiAccessToken(token: string | null): void {
  accessToken = token;
}

export function getApiAccessToken(): string | null {
  return accessToken;
}

export function setApiActiveFactoryId(factoryId: string | null): void {
  if (activeFactoryId !== factoryId) {
    activeFactoryId = factoryId;
    contextIdentity = contextBaseIdentity ? `${contextBaseIdentity}|${factoryId ?? "none"}` : "";
    invalidateApiContext();
  }
}

export function setApiAuthRefreshHandler(handler: (() => Promise<boolean>) | null): void {
  refreshSessionHandler = handler;
}

function isPrivateHost(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.endsWith(".local")
  ) {
    return true;
  }
  return (
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)
  );
}

function getApiBaseUrl(): string {
  // Baked at build time. A production bundle without it is a build defect
  // (the web image refuses to build), never a reason to guess a public host.
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();

  let baseUrl: string;

  if (configured) {
    baseUrl = configured;
  } else if (process.env.NODE_ENV === "production") {
    throw new Error(
      "NEXT_PUBLIC_API_URL was not set when this build was created.",
    );
  } else if (
    typeof window !== "undefined" &&
    isPrivateHost(window.location.hostname)
  ) {
    baseUrl = `http://${window.location.hostname}:3001`;
  } else {
    baseUrl = "http://localhost:3001";
  }

  baseUrl = baseUrl.replace(/\/+$/, "").trim();
  if (!baseUrl.startsWith("http://") && !baseUrl.startsWith("https://")) {
    baseUrl = baseUrl.includes("localhost") || baseUrl.includes("127.0.0.1")
      ? `http://${baseUrl}`
      : `https://${baseUrl}`;
  }

  return baseUrl;
}

function buildApiUrl(path: string): string {
  const cleanPath = path.replace(/^\/+/, "");

  // In the browser, route all auth requests through the same-origin Next.js BFF proxy
  // (/api/auth/*) to guarantee first-party cookies (immune to Safari ITP).
  if (
    typeof window !== "undefined" &&
    (cleanPath === "auth" || cleanPath.startsWith("auth/"))
  ) {
    return `/api/${cleanPath}`;
  }

  return `${getApiBaseUrl()}/${cleanPath}`;
}

async function readResponseBody(response: Response): Promise<unknown> {
  const responseText = await response.text();

  if (!responseText) {
    return null;
  }

  try {
    return JSON.parse(responseText) as unknown;
  } catch {
    return responseText;
  }
}

const STATUS_FALLBACK_UZ: Record<number, string> = {
  400: "Kiritilgan ma’lumotlar noto‘g‘ri. Iltimos, maydonlarni tekshiring.",
  401: "Sessiya tugagan yoki kirish talab qilinadi. Qayta kiring.",
  403: "Bu amal uchun ruxsatingiz yo‘q.",
  404: "So‘ralgan ma’lumot topilmadi.",
  409: "Bu amal hozir bajarilmaydi (ziddiyat). Holatni tekshirib qayta urinib ko‘ring.",
  422: "Ma’lumotlar qayta ishlanmadi. Kiritishlarni tekshiring.",
  429: "Juda ko‘p urinish. Biroz kutib qayta urinib ko‘ring.",
  500: "Serverda xatolik yuz berdi. Keyinroq urinib ko‘ring.",
  502: "Server vaqtincha ishlamayapti. Keyinroq urinib ko‘ring.",
  503: "Xizmat vaqtincha mavjud emas. Keyinroq urinib ko‘ring.",
};

/**
 * Prefer API `message` (backend already normalizes to Uzbek).
 * Never show raw English status text to operators.
 */
export function extractApiErrorMessage(
  status: number,
  statusText: string,
  body: unknown,
): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;

    // Multi-field validation from filter: messages[]
    if (
      Array.isArray(record.messages) &&
      record.messages.every((item) => typeof item === "string")
    ) {
      const joined = (record.messages as string[])
        .map((item) => item.trim())
        .filter(Boolean)
        .join(" · ");
      if (joined) return joined;
    }

    const message = record.message;

    if (typeof message === "string" && message.trim()) {
      return message.trim();
    }

    if (Array.isArray(message) && message.every((item) => typeof item === "string")) {
      const joined = message.map((item) => item.trim()).filter(Boolean).join(" · ");
      if (joined) return joined;
    }
  }

  // Plain-text API messages only: a reverse proxy's HTML error page (502/504)
  // must never be rendered to operators as raw markup.
  if (typeof body === "string" && body.trim() && !looksLikeMarkup(body) && body.trim().length <= 300) {
    return body.trim();
  }

  return (
    STATUS_FALLBACK_UZ[status] ??
    `Amal bajarilmadi (${status}). Keyinroq urinib ko‘ring.`
  );
}

function looksLikeMarkup(value: string): boolean {
  return /^\s*</.test(value);
}

function broadcastForbidden(detail: ApiForbiddenDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(API_FORBIDDEN_EVENT, { detail }));
}

export async function apiClient<T>(
  path: string,
  options: ApiClientOptions = {},
): Promise<T> {
  const { skipAuth, skipAuthRefresh, silentForbidden, headers, ...requestOptions } =
    options;
  const method = (requestOptions.method ?? "GET").toUpperCase();
  const tokenAtRequestTime = accessToken;
  const originGeneration = contextGeneration;
  const controller = new AbortController();
  pending.add(controller);
  if (requestOptions.signal?.aborted) controller.abort();
  const abortFromCaller = () => controller.abort();
  requestOptions.signal?.addEventListener("abort", abortFromCaller, { once: true });
  const assertCurrent = () => {
    if (originGeneration !== contextGeneration) throw new StaleApiContextError();
  };
  try {
  const response = await fetch(buildApiUrl(path), {
    ...requestOptions,
    credentials: "include",
    signal: controller.signal,
    headers: buildHeaders(headers, skipAuth),
  });
  assertCurrent();

  if (response.status === 401 && !skipAuthRefresh && refreshSessionHandler) {
    // If another concurrent request already refreshed the access token while this request
    // was in flight, do NOT trigger a second refresh call. Retry immediately with the new token.
    if (accessToken && accessToken !== tokenAtRequestTime) {
      const retryResponse = await fetch(buildApiUrl(path), {
        ...requestOptions,
        credentials: "include",
        signal: controller.signal,
        headers: buildHeaders(headers, skipAuth),
      });

      return parseApiResponse<T>(retryResponse, {
        path,
        method,
        silentForbidden,
        assertCurrent,
      });
    }

    const didRefresh = await refreshSessionHandler();

    if (didRefresh) {
      const retryResponse = await fetch(buildApiUrl(path), {
        ...requestOptions,
        credentials: "include",
        signal: controller.signal,
        headers: buildHeaders(headers, skipAuth),
      });

      return parseApiResponse<T>(retryResponse, {
        path,
        method,
        silentForbidden,
        assertCurrent,
      });
    }
  }

  return parseApiResponse<T>(response, { path, method, silentForbidden, assertCurrent });
  } finally {
    pending.delete(controller);
    requestOptions.signal?.removeEventListener("abort", abortFromCaller);
  }
}

function buildHeaders(headers: HeadersInit | undefined, skipAuth?: boolean): HeadersInit {
  const nextHeaders = new Headers(headers);
  nextHeaders.set("Accept", "application/json");

  if (!skipAuth && accessToken) {
    nextHeaders.set("Authorization", `Bearer ${accessToken}`);
  }

  if (!skipAuth && activeFactoryId) {
    nextHeaders.set("X-Factory-Id", activeFactoryId);
  }

  return nextHeaders;
}

async function parseApiResponse<T>(
  response: Response,
  meta: { path: string; method: string; silentForbidden?: boolean; assertCurrent?: () => void },
): Promise<T> {
  const body = await readResponseBody(response);
  meta.assertCurrent?.();

  if (!response.ok) {
    const error = new ApiError(response.status, response.statusText, body);

    if (response.status === 403 && !meta.silentForbidden) {
      broadcastForbidden({
        message: error.message,
        path: meta.path,
        method: meta.method,
      });
    }

    throw error;
  }

  return body as T;
}
