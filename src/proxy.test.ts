import { expect, it } from "vitest";
import { navigation } from "@/features/app-shell/navigation";
import { config } from "./proxy";

it("puts every section behind login", () => {
  expect([...config.matcher].sort()).toEqual(navigation.map(({ href }) => `${href}/:path*`).sort());
});
