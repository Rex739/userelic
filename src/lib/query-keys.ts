/** Every TanStack Query key, so reads and invalidations cannot drift apart. */
export const queryKeys = {
  network: ["network"] as const,
  assets: ["assets"] as const,
  markets: ["markets"] as const,
  me: (userId: string | undefined) => ["me", userId] as const,
  walletSetup: (address: string | undefined) => ["wallet-setup", address] as const,
  portfolio: (address: string | undefined) => ["portfolio", address] as const,
  history: (address: string | undefined, range: string) => ["portfolio", address, "history", range] as const,
  purchases: ["purchases"] as const,
  activity: (address: string | undefined) => ["activity", address] as const,
  quote: (input: object | undefined) => ["quote", input] as const,
  routes: (input: object | undefined) => ["routes", input] as const,
};
