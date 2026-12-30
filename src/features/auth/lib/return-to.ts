/** Only return to a local dashboard page after the session is re-established. */
export function safeReturnTo(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return "/overview";
  const url = new URL(value, "https://userelic.invalid");
  const sections = ["/overview", "/explore", "/portfolio", "/borrow", "/liquidity", "/activity", "/wallet", "/settings"];
  if (url.origin !== "https://userelic.invalid" || !sections.some((section) => url.pathname === section || url.pathname.startsWith(`${section}/`))) return "/overview";
  url.searchParams.delete("_rsc");
  return `${url.pathname}${url.search}${url.hash}`;
}
