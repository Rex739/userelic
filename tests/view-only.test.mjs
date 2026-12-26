import { test } from "node:test";
import assert from "node:assert/strict";
import { isViewOnlyAccount } from "../src/features/overview/utils/view-only.ts";

const address = `G${"A".repeat(55)}`;
test("the preview accepts only a valid, explicitly view-only account", () => {
  assert.equal(isViewOnlyAccount({ userId: "view-only", wallet: { address, status: "view_only" } }), true);
  assert.equal(isViewOnlyAccount({ userId: "user", wallet: { address, status: "active" } }), false);
  assert.equal(isViewOnlyAccount({ userId: "view-only", wallet: { address: "bad", status: "view_only" } }), false);
  assert.equal(isViewOnlyAccount({}), false);
});
