const PREFIX = "Stellar Signed Message:\n";

/** The hash a wallet signs for a text message (SEP-53). The prefix keeps it from ever being a valid transaction. */
export async function messageHash(message: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PREFIX + message)));
}
