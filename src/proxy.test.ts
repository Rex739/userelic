import { expect, it } from "vitest";
import { navigation } from "@/features/app-shell/navigation";
import { config } from "./proxy";

it("puts every section behind login", () => {
  // Pages reached from the overview instead of the menu.
  const unlisted = ["/activity", "/portfolio"];
  expect([...config.matcher].sort()).toEqual([...navigation.map(({ href }) => href), ...unlisted].map((href) => `${href}/:path*`).sort());
});
