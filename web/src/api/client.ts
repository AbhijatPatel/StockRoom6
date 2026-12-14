import { apiUrl } from "./url";

const TOKEN_STORAGE_KEY = "stockroom.auth.token";
const USER_STORAGE_KEY = "stockroom.auth.user";

export interface StoredUserSession {
  id: string;
  companyId: string;
  companyName: string;
  username: string;
  name: string;
  role: string;
  siteIds: string[];
}

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): StoredUserSession | null {
  try {
    const raw = window.localStorage.getItem(USER_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredUserSession;
  } catch {
    return null;
  }
}

export function saveAuthSession(token: string, user: StoredUserSession): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota issues in restricted browsers.
  }
}

export function clearAuthSession(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}

export function authHeaders(extra?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = {};
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((value, key) => {
        headers[key] = value;
      });
    } else if (Array.isArray(extra)) {
      for (const [key, value] of extra) {
        headers[key] = value;
      }
    } else {
      Object.assign(headers, extra);
    }
  }
  const token = getAuthToken();
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function extractApiErrorMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const maybeError = (payload as { error?: unknown }).error;
  if (typeof maybeError === "object" && maybeError !== null) {
    const msg = (maybeError as { message?: unknown }).message;
    if (typeof msg === "string") {
      return msg;
    }
  }
  return null;
}

export async function apiJson<T>(
  path: string,
  init: RequestInit = {},
  fallbackError = "Request failed",
): Promise<T> {
  const headers = authHeaders({
    Accept: "application/json",
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...init.headers,
  });

  const response = await fetch(apiUrl(path), {
    credentials: "same-origin",
    ...init,
    headers,
  });

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) {
      throw new Error(`${fallbackError} (HTTP ${response.status}).`);
    }
    throw new Error("The API returned an invalid JSON response.");
  }

  if (!response.ok) {
    throw new Error(
      extractApiErrorMessage(payload) ?? `${fallbackError} (HTTP ${response.status}).`,
    );
  }

  return payload as T;
}

export async function apiBlob(
  path: string,
  init: RequestInit = {},
  fallbackError = "Download failed",
): Promise<Blob> {
  const response = await fetch(apiUrl(path), {
    credentials: "same-origin",
    ...init,
    headers: authHeaders(init.headers),
  });

  if (!response.ok) {
    let message = `${fallbackError} (HTTP ${response.status}).`;
    try {
      const payload: unknown = await response.json();
      message = extractApiErrorMessage(payload) ?? message;
    } catch {
      // Non-JSON response fallback
    }
    throw new Error(message);
  }

  return response.blob();
}
