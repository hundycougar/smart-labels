import { RDSDataClient } from "@aws-sdk/client-rds-data";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { drizzle as drizzleDataApi, type AwsDataApiPgDatabase } from "drizzle-orm/aws-data-api/pg";
import { drizzle as drizzleNodePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

const { Pool } = pg;

// Union of RDS Data API (Lambda, NAT-free) and node-postgres (local DATABASE_URL fallback)
export type AppDb = AwsDataApiPgDatabase<typeof schema> | NodePgDatabase<typeof schema>;

// Clients initialized outside handler for Lambda container reuse
const rdsDataClient = new RDSDataClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  maxAttempts: 5,
  retryMode: "adaptive",
});

// Transparently retry Aurora Serverless v2 auto-pause wakeups (DatabaseResumingException)
const rawRdsSend = rdsDataClient.send.bind(rdsDataClient);
rdsDataClient.send = (async (...args: Parameters<typeof rawRdsSend>) => {
  const maxRetries = 6;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await (rawRdsSend as (...a: unknown[]) => Promise<unknown>)(...args);
    } catch (err) {
      const e = err as { name?: string; message?: string };
      const isResuming =
        e?.name === "DatabaseResumingException" ||
        (typeof e?.message === "string" && e.message.toLowerCase().includes("is resuming"));
      if (!isResuming || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
  }
  throw new Error("Aurora resume retry loop exited unexpectedly.");
}) as typeof rdsDataClient.send;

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
