/**
 * Runtime-neutral process and HTTP helpers so the same source runs under
 * Deno (JSR) and Node.js (npm bundle) without `Deno.*` globals.
 *
 * - {@link runProcess} wraps `node:child_process`, available in both runtimes.
 * - {@link serveFetch} uses `Deno.serve` under Deno and `node:http` under Node,
 *   both driving the same Web `Request` -> `Response` handler.
 *
 * @module
 */

import { spawn } from "node:child_process";
import process from "node:process";

/** Captured result of a finished subprocess. */
export interface ProcessResult {
  readonly code: number;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
}

/** Options for {@link runProcess}. */
export interface RunProcessOptions {
  readonly args?: readonly string[];
  readonly stdin?: Uint8Array | string;
  readonly env?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/**
 * Spawn `command`, feed optional stdin, and collect stdout/stderr until exit.
 *
 * On abort the child gets `SIGKILL`, and the promise rejects only once the
 * process has closed, so callers never clean up a work dir under a live child.
 */
export function runProcess(
  command: string,
  options: RunProcessOptions = {},
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const child = spawn(command, [...(options.args ?? [])], {
      stdio: ["pipe", "pipe", "pipe"],
      env: childEnv(options.env),
    });
    const stdout: Uint8Array[] = [];
    const stderr: Uint8Array[] = [];
    let spawnError: unknown;
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Uint8Array) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Uint8Array) => stderr.push(chunk));
    child.once("error", (error) => {
      spawnError ??= error;
    });
    child.once("close", (code: number | null) => {
      signal?.removeEventListener("abort", onAbort);
      if (spawnError !== undefined) reject(spawnError);
      else if (signal?.aborted) reject(abortError(signal));
      else resolve({ code: code ?? 1, stdout: concat(stdout), stderr: concat(stderr) });
    });
    child.stdin.on("error", () => {/* child exited before reading stdin */});
    child.stdin.end(options.stdin ?? "");
  });
}

function childEnv(override?: Readonly<Record<string, string>>): Record<string, string> {
  if (override) return { ...override };
  const env: Record<string, string> = {};
  for (const key of ["PATH", "TMPDIR", "HOME"]) {
    const val = process.env[key];
    if (val !== undefined) env[key] = val;
  }
  return env;
}

function abortError(signal: AbortSignal): Error {
  const error = new Error(
    signal.reason instanceof Error ? signal.reason.message : "The operation was aborted.",
  );
  error.name = "AbortError";
  return error;
}

function concat(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** True when `error` is a missing-file error from Node (`ENOENT`) or Deno (`NotFound`). */
export function isNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, name } = error as { code?: unknown; name?: unknown };
  return code === "ENOENT" || name === "NotFound";
}

/** Handle returned by {@link serveFetch}; `finished` settles when the server closes. */
export interface ServeHandle {
  readonly finished: Promise<void>;
}

type FetchHandler = (request: Request) => Promise<Response>;

interface DenoServeGlobal {
  readonly version?: { readonly deno?: string };
  serve(
    options: { hostname: string; port: number },
    handler: FetchHandler,
  ): { finished: Promise<void> };
}

/** Serve a Web fetch handler on `hostname:port` under Deno or Node.js. */
export async function serveFetch(
  options: { readonly hostname: string; readonly port: number },
  handler: FetchHandler,
): Promise<ServeHandle> {
  const deno = (globalThis as { Deno?: DenoServeGlobal }).Deno;
  if (typeof deno?.version?.deno === "string") {
    const server = deno.serve({ hostname: options.hostname, port: options.port }, handler);
    return { finished: server.finished };
  }

  const { createServer } = await import("node:http");
  const { Readable } = await import("node:stream");
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
        else if (value !== undefined) headers.set(key, value);
      }
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const request = new Request(`http://${options.hostname}:${options.port}${req.url ?? "/"}`, {
        method: req.method,
        headers,
        ...(hasBody
          ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" }
          : {}),
      } as RequestInit);
      const response = await handler(request);
      res.statusCode = response.status;
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (response.body) {
        Readable.fromWeb(response.body as never).pipe(res);
      } else {
        res.end();
      }
    } catch (error) {
      res.statusCode = 500;
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.hostname, () => resolve());
  });
  return { finished: new Promise((resolve) => server.once("close", () => resolve())) };
}
