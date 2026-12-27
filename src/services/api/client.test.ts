import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiPost, apiRequest } from "./client";

const fetchMock = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", fetchMock.mockReset().mockImplementation(async () => Response.json({ ok: true }))); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const base = (url: string) => vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", url);

describe("apiRequest", () => {
  it.each(["https://api.example.com", "https://api.example.com/", "http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"])("accepts %s", async (url) => {
    base(url);
    await apiRequest("/v1/me");
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${url.replace(/\/$/, "")}/v1/me`);
  });
  it.each(["", "not a url", "http://api.example.com", "ftp://localhost", "https://user:pass@api.example.com", "https://api.example.com?x=1"])("sends nothing to %j", async (url) => {
    base(url);
    await expect(apiPost("/v1/me/wallet", { token: "secret" })).rejects.toThrow(/NEXT_PUBLIC_API_BASE_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("never follows a redirect or uses a cached answer, and keeps the login token", async () => {
    base("https://api.example.com");
    await apiPost("/v1/me/wallet", { token: "secret" });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST", redirect: "error", cache: "no-store", headers: { Authorization: "Bearer secret" } });
  });
  it("keeps the backend's error code", async () => {
    base("https://api.example.com");
    fetchMock.mockResolvedValue(Response.json({ error: { code: "view_only", message: "no" } }, { status: 403 }));
    await expect(apiRequest("/v1/x")).rejects.toMatchObject({ status: 403, code: "view_only", message: "no" });
  });
});
