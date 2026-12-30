import { expect, it } from "vitest";
import { navigation } from "@/features/app-shell/navigation";
import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

it("puts every section behind login", () => {
  // Pages reached from the overview instead of the menu.
  const unlisted = ["/activity", "/portfolio"];
  expect([...config.matcher].sort()).toEqual([...navigation.map(({ href }) => href), ...unlisted].map((href) => `${href}/:path*`).sort());
});

it("returns a signed-out visitor to the requested page after login", async () => {
  const response = await proxy(new NextRequest("https://userelic.app/borrow/my-loans?view=open&_rsc=abc"));
  const location = new URL(response.headers.get("location")!);
  expect(location.pathname).toBe("/login");
  expect(location.searchParams.get("next")).toBe("/borrow/my-loans?view=open");
});
