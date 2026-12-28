import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  DatabaseResumingError,
  isDatabaseResumingError,
  withAuroraResumeRetry,
} from "../src/db/client.js";
import { MockAiProvider } from "../src/services/bedrock.js";
import { InMemoryInventoryRepository } from "../src/services/repository.js";
import { LocalStorageService } from "../src/services/storage.js";

describe("Aurora resume retry & error detection", () => {
  it("succeeds after transient DatabaseResumingException", async () => {
    let calls = 0;
    const fakeSend = async (_cmd: unknown) => {
      calls += 1;
      if (calls < 3) {
        const err = new Error("Aurora DB cluster is resuming after being auto-paused.");
        err.name = "DatabaseResumingException";
        throw err;
      }
      return { ok: true };
    };

    const wrapped = withAuroraResumeRetry(fakeSend, {
      budgetMs: 5_000,
      retryDelayMs: 25,
    });

    await expect(wrapped({} as never)).resolves.toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it("throws DatabaseResumingError once budgetMs is exhausted", async () => {
    const fakeSend = async (_cmd: unknown) => {
      const err = new Error("DB instance is resuming");
      err.name = "DatabaseResumingException";
      throw err;
    };

    const wrapped = withAuroraResumeRetry(fakeSend, {
      budgetMs: 200,
      retryDelayMs: 20,
    });

    await expect(wrapped({} as never)).rejects.toBeInstanceOf(DatabaseResumingError);
  });

  it("aborts a hung call via abortSignal and throws DatabaseResumingError", async () => {
    let sawAbort = false;
    const fakeSend = (_cmd: unknown, opts?: { abortSignal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        opts?.abortSignal?.addEventListener("abort", () => {
          sawAbort = true;
          const abortErr = new Error("Request aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });

    const wrapped = withAuroraResumeRetry(fakeSend, {
      budgetMs: 120,
      retryDelayMs: 20,
    });

    await expect(wrapped({} as never)).rejects.toBeInstanceOf(DatabaseResumingError);
    expect(sawAbort).toBe(true);
  });

  it("immediately rethrows non-resuming errors without retrying", async () => {
    let calls = 0;
    const boom = new Error("syntax error at or near SELECT");
    const fakeSend = async (_cmd: unknown) => {
      calls += 1;
      throw boom;
    };

    const wrapped = withAuroraResumeRetry(fakeSend, {
      budgetMs: 5_000,
      retryDelayMs: 20,
    });

    await expect(wrapped({} as never)).rejects.toBe(boom);
    expect(calls).toBe(1);
  });

  it("detects resuming errors wrapped inside cause chains", () => {
    const inner = new Error("Database cluster is resuming after being auto-paused.");
    inner.name = "DatabaseResumingException";
    const drizzleStyle = new Error("Failed query: select 1", { cause: inner });
    const outer = new Error("Repository failure", { cause: drizzleStyle });

    expect(isDatabaseResumingError(outer)).toBe(true);
    expect(isDatabaseResumingError(new DatabaseResumingError())).toBe(true);
    expect(isDatabaseResumingError(new Error("permission denied"))).toBe(false);
    expect(isDatabaseResumingError(null)).toBe(false);
  });
});

describe("API 503 response on DatabaseResumingError", () => {
  let tmpDir: string;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), "smartlabels-dbclient-test-"));
    const storage = new LocalStorageService(tmpDir, "http://localhost:8787");
    const repo = new InMemoryInventoryRepository(storage, "http://localhost:5173");
    vi.spyOn(repo, "ensureWorkspaceForUser").mockRejectedValue(
      new Error("Failed query", {
        cause: new DatabaseResumingError(),
      }),
    );

    app = createApp({
      repo,
      storage,
      ai: new MockAiProvider(),
      appBaseUrl: "http://localhost:5173",
      localMode: true,
    });
  });

  afterAll(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it("returns 503 with Retry-After and DATABASE_RESUMING code", async () => {
    const res = await app.request("/containers");
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("5");
    const body = await res.json();
    expect(body).toEqual({
      error: "Database is waking up. Please retry in a few seconds.",
      code: "DATABASE_RESUMING",
    });
  });
});
