import type { LendingPositionView, PositionsSource } from "./service.ts";

/** Loans from every lender we can read. If one cannot be read the whole list fails: a missing debt is never hidden. */
export class AllPositions implements PositionsSource {
  readonly providers: string[];
  readonly idle?: PositionsSource["idle"];
  private readonly sources: Record<string, PositionsSource>;
  constructor(sources: Record<string, PositionsSource>) {
    this.sources = sources;
    this.providers = Object.keys(sources);
    const holder = Object.values(sources).find((s) => s.idle); // only Templar accounts hold loose money
    if (holder) this.idle = (address) => holder.idle!(address);
  }

  async positions(address: string): Promise<LendingPositionView[]> {
    const lists = await Promise.all(Object.entries(this.sources).map(async ([provider, s]) =>
      (await s.positions(address)).map((p) => ({ ...p, provider }))));
    return lists.flat();
  }
}
