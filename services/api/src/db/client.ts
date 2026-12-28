import { RDSDataClient } from "@aws-sdk/client-rds-data";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { drizzle as drizzleDataApi, type AwsDataApiPgDatabase } from "drizzle-orm/aws-data-api/pg";
import { drizzle as drizzleNodePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

const { Pool } = pg;

// Union of RDS Data API (Lambda, NAT-free) and node-postgres (local DATABASE_URL fallback)
export type AppDb = AwsDataApiPgDatabase<typeof schema> | NodePgDatabase<typeof schema>;

export class DatabaseResumingError extends Error {
  readonly statusCode = 503;
  readonly code = "DATABASE_RESUMING";
  readonly retryAfterSeconds: number;

  constructor(
    message = "Database is waking up. Please retry in a few seconds.",
    retryAfterSeconds = 5,
    cause?: unknown,
  ) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "DatabaseResumingError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isDatabaseResumingError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current != null; depth += 1) {
    if (current instanceof DatabaseResumingError) {
      return true;
    }
    if (typeof current === "object") {
      const e = current as { name?: unknown; message?: unknown; cause?: unknown };
      if (e.name === "DatabaseResumingError" || e.name === "DatabaseResumingException") {
        return true;
      }
      if (
        typeof e.message === "string" &&
        /is resuming|auto-paused|database is waking up/i.test(e.message)
      ) {
        return true;
      }
      current = e.cause;
    } else {
      break;
    }
  }
  return false;
}

export interface AuroraResumeRetryOptions {
  budgetMs?: number;
  retryDelayMs?: number;
}

function parseResumeBudgetMs(override?: number): number {
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return override;
  }
  const envVal = process.env.DB_RESUME_BUDGET_MS?.trim();
  if (envVal) {
    const parsed = Number.parseInt(envVal, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 18_000;
}

export function withAuroraResumeRetry<T extends (...args: any[]) => Promise<any>>(
  rawSend: T,
  options?: AuroraResumeRetryOptions,
): T {
  const retryDelayMs =
    typeof options?.retryDelayMs === "number" && options.retryDelayMs > 0
      ? options.retryDelayMs
      : 2_000;

  return (async (...args: Parameters<T>): Promise<Awaited<ReturnType<T>>> => {
    const budgetMs = parseResumeBudgetMs(options?.budgetMs);
    const deadline = Date.now() + budgetMs;

    for (;;) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new DatabaseResumingError();
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remainingMs);

      const nextArgs = [...args] as unknown[];
      const secondArg = nextArgs[1];
      if (secondArg === undefined) {
        nextArgs[1] = { abortSignal: controller.signal };
      } else if (typeof secondArg === "object" && secondArg !== null) {
        nextArgs[1] = {
          ...(secondArg as Record<string, unknown>),
          abortSignal: controller.signal,
        };
      }

      try {
        return await rawSend(...nextArgs);
      } catch (err) {
        if (controller.signal.aborted) {
          throw new DatabaseResumingError(undefined, 5, err);
        }
        if (isDatabaseResumingError(err)) {
          const left = deadline - Date.now();
          if (left <= 1_500) {
            throw new DatabaseResumingError(undefined, 5, err);
          }
          await new Promise((resolve) =>
            setTimeout(resolve, Math.min(retryDelayMs, left - 1_000)),
          );
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
  }) as T;
}

// Clients initialized outside handler for Lambda container reuse
const rdsDataClient = new RDSDataClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  maxAttempts: 2,
  retryMode: "adaptive",
});

// Transparently retry Aurora Serverless v2 auto-pause wakeups within a bounded budget
rdsDataClient.send = withAuroraResumeRetry(
  rdsDataClient.send.bind(rdsDataClient),
) as typeof rdsDataClient.send;

const secretsClient = new SecretsManagerClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  maxAttempts: 5,
});

interface SecretPayload {
  username: string;
  password: string;
  host?: string;
  port?: number;
  dbname?: string;
}

let poolPromise: Promise<pg.Pool> | null = null;
let dbInstance: AppDb | null = null;

async function createPool(): Promise<pg.Pool> {
  if (process.env.DATABASE_URL) {
    return new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 4,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 25_000,
    });
  }

  const secretArn = process.env.DB_SECRET_ARN;
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME ?? "smartlabels";

  if (!secretArn || !host) {
    throw new Error(
      "Database configuration missing: set DB_CLUSTER_ARN + DB_SECRET_ARN (Data API) or DATABASE_URL.",
    );
  }

  const res = await secretsClient.send(new GetSecretValueCommand({ SecretId: secretArn }));
  if (!res.SecretString) {
    throw new Error("DB secret did not contain SecretString.");
  }

  const secret = JSON.parse(res.SecretString) as SecretPayload;
  return new Pool({
    host,
    port: secret.port ?? 5432,
    user: secret.username,
    password: secret.password,
    database: secret.dbname ?? database,
    ssl: { rejectUnauthorized: false },
    max: 2,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 25_000,
  });
}

export function isDataApiEnabled(): boolean {
  return Boolean(process.env.DB_CLUSTER_ARN && process.env.DB_SECRET_ARN);
}

export async function getPool(): Promise<pg.Pool> {
  if (!poolPromise) {
    poolPromise = createPool();
  }
  return poolPromise;
}

export async function getDb(): Promise<AppDb> {
  if (!dbInstance) {
    if (isDataApiEnabled()) {
      dbInstance = drizzleDataApi(rdsDataClient, {
        database: process.env.DB_NAME ?? "smartlabels",
        secretArn: process.env.DB_SECRET_ARN!,
        resourceArn: process.env.DB_CLUSTER_ARN!,
        schema,
      });
    } else {
      const pool = await getPool();
      dbInstance = drizzleNodePg(pool, { schema });
    }
  }
  return dbInstance;
}
