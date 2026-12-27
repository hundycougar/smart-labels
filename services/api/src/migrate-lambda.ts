import { ExecuteStatementCommand, RDSDataClient } from "@aws-sdk/client-rds-data";
import { getPool, isDataApiEnabled } from "./db/client.js";

// Individual idempotent DDL/DML statements (RDS Data API executes one statement per call)
const MIGRATION_STATEMENTS: readonly string[] = [
  // 0001_init.sql
  "CREATE EXTENSION IF NOT EXISTS pgcrypto",
  "CREATE EXTENSION IF NOT EXISTS vector",
  "CREATE EXTENSION IF NOT EXISTS pg_trgm",
  `CREATE TABLE IF NOT EXISTS workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    parent_id UUID REFERENCES locations(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS locations_workspace_idx ON locations (workspace_id)",
  `CREATE TABLE IF NOT EXISTS labels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    short_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unclaimed' CHECK (status IN ('unclaimed', 'claimed', 'retired')),
    batch_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE UNIQUE INDEX IF NOT EXISTS labels_short_code_uidx ON labels (short_code)",
  "CREATE INDEX IF NOT EXISTS labels_workspace_idx ON labels (workspace_id)",
  `CREATE TABLE IF NOT EXISTS containers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    label_id UUID UNIQUE REFERENCES labels(id) ON DELETE SET NULL,
    location_id UUID REFERENCES locations(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    notes TEXT,
    cover_photo_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS containers_workspace_idx ON containers (workspace_id)",
  `CREATE TABLE IF NOT EXISTS photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    container_id UUID NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
    s3_key TEXT NOT NULL,
    thumb_s3_key TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    ai_status TEXT NOT NULL DEFAULT 'pending' CHECK (ai_status IN ('pending', 'completed', 'failed')),
    ai_model TEXT,
    ai_raw_json JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS photos_container_idx ON photos (container_id)",
  `CREATE TABLE IF NOT EXISTS items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    container_id UUID NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
    source_photo_id UUID REFERENCES photos(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    category TEXT,
    tags TEXT[] NOT NULL DEFAULT '{}',
    notes TEXT,
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('ai', 'manual')),
    bbox_json JSONB,
    search_text TEXT NOT NULL,
    embedding VECTOR(512),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS items_workspace_idx ON items (workspace_id)",
  "CREATE INDEX IF NOT EXISTS items_container_idx ON items (container_id)",
  "CREATE INDEX IF NOT EXISTS items_search_text_trgm_idx ON items USING GIN (search_text gin_trgm_ops)",
  "CREATE INDEX IF NOT EXISTS items_embedding_hnsw_idx ON items USING hnsw (embedding vector_cosine_ops)",
  // 0002_workspaces_sharing.sql
  "ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_owner_user_id_key",
  `CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    email TEXT,
    role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('owner', 'editor', 'viewer')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
  )`,
  "CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members (user_id)",
  `CREATE TABLE IF NOT EXISTS workspace_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    invite_code TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('editor', 'viewer')),
    created_by TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 5 CHECK (max_uses >= 1),
    uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS workspace_invites_workspace_idx ON workspace_invites (workspace_id)",
  `INSERT INTO workspace_members (workspace_id, user_id, email, role)
   SELECT id, owner_user_id, NULL, 'owner'
   FROM workspaces
   ON CONFLICT (workspace_id, user_id) DO NOTHING`,
  // 0003_phase2_features.sql
  "ALTER TABLE items ADD COLUMN IF NOT EXISTS estimated_value_cents INTEGER CHECK (estimated_value_cents IS NULL OR estimated_value_cents >= 0)",
  "ALTER TABLE items ADD COLUMN IF NOT EXISTS purchase_date DATE",
  "ALTER TABLE items ADD COLUMN IF NOT EXISTS serial_number TEXT",
  "ALTER TABLE items ADD COLUMN IF NOT EXISTS checked_out_to TEXT",
  "ALTER TABLE items ADD COLUMN IF NOT EXISTS checked_out_at TIMESTAMPTZ",
  "CREATE INDEX IF NOT EXISTS items_checked_out_idx ON items (workspace_id) WHERE checked_out_to IS NOT NULL",
  // 0004_admin_usage_events.sql
  `CREATE TABLE IF NOT EXISTS usage_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL,
    user_email TEXT,
    workspace_id UUID,
    component TEXT NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ok',
    units INTEGER NOT NULL DEFAULT 1,
    duration_ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  "CREATE INDEX IF NOT EXISTS usage_events_created_idx ON usage_events (created_at DESC)",
  "CREATE INDEX IF NOT EXISTS usage_events_user_created_idx ON usage_events (user_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS usage_events_component_created_idx ON usage_events (component, created_at DESC)",
];

const rdsDataClient = new RDSDataClient({
  region: process.env.AWS_REGION ?? "us-east-1",
  maxAttempts: 5,
  retryMode: "adaptive",
});

async function runViaDataApi() {
  const resourceArn = process.env.DB_CLUSTER_ARN!;
  const secretArn = process.env.DB_SECRET_ARN!;
  const database = process.env.DB_NAME ?? "smartlabels";

  const exec = (statement: string) =>
    rdsDataClient.send(
      new ExecuteStatementCommand({
        resourceArn,
        secretArn,
        database,
        sql: statement,
      }),
    );

  for (const statement of MIGRATION_STATEMENTS) {
    await exec(statement);
  }

  const extRes = await exec(
    "SELECT extname FROM pg_extension WHERE extname IN ('pgcrypto', 'vector', 'pg_trgm') ORDER BY extname",
  );
  const tableRes = await exec(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
  );

  return {
    ok: true,
    mode: "data-api" as const,
    extensions: (extRes.records ?? []).map((r) => r[0]?.stringValue ?? "").filter(Boolean),
    tables: (tableRes.records ?? []).map((r) => r[0]?.stringValue ?? "").filter(Boolean),
  };
}

async function runViaPool() {
  const pool = await getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const statement of MIGRATION_STATEMENTS) {
      await client.query(statement);
    }
    await client.query("COMMIT");

    const extRes = await client.query<{ extname: string }>(
      "SELECT extname FROM pg_extension WHERE extname IN ('pgcrypto', 'vector', 'pg_trgm') ORDER BY extname",
    );
    const tableRes = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name",
    );

    return {
      ok: true,
      mode: "pg" as const,
      extensions: extRes.rows.map((r) => r.extname),
      tables: tableRes.rows.map((r) => r.table_name),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export const handler = async () => {
  if (isDataApiEnabled()) {
    return runViaDataApi();
  }
  return runViaPool();
};
