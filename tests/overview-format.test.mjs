import { test } from "node:test";
import assert from "node:assert/strict";
import { formatUnits, formatUsd } from "../src/features/overview/utils/format.ts";

test("formats base units without losing integer precision", () => {
  assert.equal(formatUnits("1234567890123456789012345", 7), "123,456,789,012,345,678.9012345");
  assert.equal(formatUsd("200000000000", 7), "$20,000.00");
  assert.equal(formatUsd("12345678", 7), "≈$1.23");
});

test("distinguishes unavailable and tiny values from zero", () => {
  assert.equal(formatUsd(null, 7), "Unavailable");
  assert.equal(formatUnits("0", 7), "0");
  assert.equal(formatUsd("1", 7), "<$0.01");
  assert.equal(formatUnits("1", 18), "<0.0000001");
  assert.equal(formatUnits("bad", 7), "Unavailable");
});
