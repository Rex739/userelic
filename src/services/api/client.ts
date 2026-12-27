/** An error answer from the backend: `{ error: { code, message } }`. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** The configured backend. Login tokens are sent to it, so anything but HTTPS is refused, except on this computer. */
function backendUrl(): string {
  const value = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!value) throw new Error("NEXT_PUBLIC_API_BASE_URL is not configured.");
  const url = URL.canParse(value) ? new URL(value) : undefined;
  const secure = url?.protocol === "https:" || (url?.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname));
  if (!url || !secure || url.username || url.password || url.search || url.hash)
    throw new Error("NEXT_PUBLIC_API_BASE_URL must be a plain HTTPS address, or HTTP on localhost.");
  return `${url.href.replace(/\/+$/, "")}/`;
}

/** Low-level request. Screens use the typed functions in the modules next to this file. */
export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = new URL(path.replace(/^\/+/, ""), backendUrl());
  // Balances and prices must be current, and a redirect could carry the login token somewhere else.
  const response = await fetch(url, { ...init, cache: "no-store", redirect: "error" });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? "unknown", body?.error?.message ?? `API request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

/** POST with a JSON body, sent as the signed-in user when a token is given. */
export function apiPost<T>(path: string, { token, body }: { token?: string; body?: object } = {}): Promise<T> {
  return apiRequest<T>(path, {
    method: "POST",
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
