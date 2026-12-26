import { expect, it } from "vitest";
import { messageHash } from "./message";

// The same values as the backend's sep53Digest, which checks the signature.
it.each([
  ["Hello, World!", "d52eb59c06bb510d065997ff93077068eed0a486c20215b5e02e1ab0d2ebea5f"],
  ['{"a":"é"}', "04b0e9842e9452d6c02bcfa5a6c51fc0d6880486149bebf10d2ea608f8aa7fc3"],
])("hashes %s the way the backend does", async (message, hex) => {
  expect(Buffer.from(await messageHash(message)).toString("hex")).toBe(hex);
});
