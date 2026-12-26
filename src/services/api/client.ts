export class ApiError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!baseUrl) throw new ApiError("The backend URL is not configured.");
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new ApiError("The backend URL is invalid.");
  }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))) {
    throw new ApiError("The backend must use HTTPS, except on localhost.");
  }
  if (base.username || base.password || base.search || base.hash) throw new ApiError("The backend URL is invalid.");
  const url = new URL(path.replace(/^\/+/, ""), `${base.href.replace(/\/+$/, "")}/`);
  if (url.origin !== base.origin) throw new ApiError("Invalid API path.");
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", redirect: "error" });
  } catch {
    throw new ApiError("The backend could not be reached.");
  }
  if (!response.ok) throw new ApiError(`The backend returned an error (${response.status}).`, response.status);
  return response.json() as Promise<T>;
}
