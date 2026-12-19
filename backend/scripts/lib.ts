// Shared by the hand-run scripts: server calls, terminal prompts and the mainnet gate. Nothing here sees a secret key.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

export type Api = (method: "GET" | "POST", path: string, body?: object) => Promise<any>;

export class ApiError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export const createApi = (server: string): Api => async (method, path, body) => {
  const r = await fetch(server + path, {
    method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  const json: any = await r.json();
  if (!r.ok) throw new ApiError(`${method} ${path}: ${r.status} ${JSON.stringify(json.error ?? json)}`, String(json.error?.code ?? ""));
  return json;
};

/** `--name value` pairs. */
export function parseFlags(argv: string[]): Record<string, string> {
  const v: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]!;
    if (!k.startsWith("--") || argv[i + 1] === undefined) throw new Error(`bad argument ${k}`);
    v[k.slice(2)] = argv[i + 1]!;
  }
  return v;
}

/** The mainnet gate: only the exact answer YES proceeds. A rejected `ask` (closed stdin) propagates as an error. */
export async function confirmYes(ask: (question: string) => Promise<string>, n: number): Promise<boolean> {
  return (await ask(`This submits ${n} REAL mainnet transaction(s). type YES to continue: `)) === "YES";
}

export interface Terminal { ask(question: string): Promise<string>; readValue(what: string): Promise<string>; close(): void }

export function openTerminal(): Terminal {
  if (!process.stdin.isTTY) throw new Error("stdin is not a terminal: this script prompts for signatures and a confirmation; run it interactively");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const gone = () => new Error("stdin closed before an answer was given; nothing was submitted");
  let closed = false;
  let rejectPending: ((e: Error) => void) | undefined;
  rl.on("close", () => { closed = true; rejectPending?.(gone()); });
  const ask = (q: string) => new Promise<string>((res, rej) => {
    if (closed) return rej(gone());
    rejectPending = rej;
    rl.question(q, (a) => { rejectPending = undefined; res(a); });
  });
  return {
    ask,
    // Terminals cap a pasted line at ~4096 characters; "@file" reads the value from a file instead.
    async readValue(what) {
      const line = (await ask(`paste the ${what} (or @path to a file containing it): `)).trim();
      return line.startsWith("@") ? readFileSync(line.slice(1), "utf8").trim() : line;
    },
    close: () => rl.close(),
  };
}
