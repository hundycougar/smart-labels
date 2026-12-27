import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import type { AdminStorageMetrics } from "@smartlabels/shared";

export interface CognitoUserSummary {
  userId: string;
  email: string | null;
  status: string;
  createdAt: string | null;
}

export interface AdminMetricsProvider {
  listRegisteredUsers(): Promise<CognitoUserSummary[]>;
  getStorageMetrics(): Promise<AdminStorageMetrics>;
}

const REGION = process.env.AWS_REGION ?? "us-east-1";

// AWS SDK v3 clients initialized outside Lambda handlers for reuse
const cognitoClient = new CognitoIdentityProviderClient({
  region: REGION,
  maxAttempts: 5,
  retryMode: "adaptive",
});

const s3Client = new S3Client({
  region: REGION,
  maxAttempts: 5,
  retryMode: "adaptive",
});

export class AwsAdminMetricsProvider implements AdminMetricsProvider {
  constructor(
    private readonly userPoolId: string | undefined,
    private readonly mediaBucket: string | undefined,
  ) {}

  async listRegisteredUsers(): Promise<CognitoUserSummary[]> {
    if (!this.userPoolId) return [];
    const users: CognitoUserSummary[] = [];
    let paginationToken: string | undefined;

    try {
      for (let page = 0; page < 10; page += 1) {
        const res = await cognitoClient.send(
          new ListUsersCommand({
            UserPoolId: this.userPoolId,
            Limit: 60,
            PaginationToken: paginationToken,
          }),
        );
        for (const u of res.Users ?? []) {
          const attrs = u.Attributes ?? [];
          const sub = attrs.find((a) => a.Name === "sub")?.Value ?? u.Username ?? "";
          const email = attrs.find((a) => a.Name === "email")?.Value ?? null;
          if (!sub) continue;
          users.push({
            userId: sub,
            email,
            status: u.UserStatus ?? "UNKNOWN",
            createdAt: u.UserCreateDate ? u.UserCreateDate.toISOString() : null,
          });
        }
        paginationToken = res.PaginationToken;
        if (!paginationToken) break;
      }
    } catch (err) {
      console.error("Failed to list Cognito users for admin report:", err);
    }

    return users;
  }

  async getStorageMetrics(): Promise<AdminStorageMetrics> {
    const metrics: AdminStorageMetrics = {
      totalObjects: 0,
      totalBytes: 0,
      photoFullBytes: 0,
      photoThumbBytes: 0,
      tempExportBytes: 0,
    };
    if (!this.mediaBucket) return metrics;

    let continuationToken: string | undefined;
    try {
      for (let page = 0; page < 20; page += 1) {
        const res = await s3Client.send(
          new ListObjectsV2Command({
            Bucket: this.mediaBucket,
            ContinuationToken: continuationToken,
          }),
        );
        for (const obj of res.Contents ?? []) {
          const size = Number(obj.Size ?? 0);
          const key = obj.Key ?? "";
          metrics.totalObjects += 1;
          metrics.totalBytes += size;
          if (key.startsWith("photos/full/")) {
            metrics.photoFullBytes += size;
          } else if (key.startsWith("photos/thumbs/")) {
            metrics.photoThumbBytes += size;
          } else if (key.startsWith("pdfs/temp/")) {
            metrics.tempExportBytes += size;
          }
        }
        if (!res.IsTruncated || !res.NextContinuationToken) break;
        continuationToken = res.NextContinuationToken;
      }
    } catch (err) {
      console.error("Failed to read S3 storage metrics for admin report:", err);
    }

    return metrics;
  }
}

async function walkDirBytes(
  rootDir: string,
  currentDir: string,
  out: AdminStorageMetrics,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await walkDirBytes(rootDir, fullPath, out);
      continue;
    }
    try {
      const info = await stat(fullPath);
      const rel = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      out.totalObjects += 1;
      out.totalBytes += info.size;
      if (rel.startsWith("photos/full/")) out.photoFullBytes += info.size;
      else if (rel.startsWith("photos/thumbs/")) out.photoThumbBytes += info.size;
      else if (rel.startsWith("pdfs/temp/")) out.tempExportBytes += info.size;
    } catch {
      // ignore transient files
    }
  }
}

export class LocalAdminMetricsProvider implements AdminMetricsProvider {
  constructor(
    private readonly storageRoot: string,
    private readonly users: CognitoUserSummary[] = [
      {
        userId: "dev-user",
        email: "dev-user@local.dev",
        status: "CONFIRMED",
        createdAt: new Date(Date.now() - 14 * 86_400_000).toISOString(),
      },
    ],
  ) {}

  async listRegisteredUsers(): Promise<CognitoUserSummary[]> {
    return this.users;
  }

  async getStorageMetrics(): Promise<AdminStorageMetrics> {
    const out: AdminStorageMetrics = {
      totalObjects: 0,
      totalBytes: 0,
      photoFullBytes: 0,
      photoThumbBytes: 0,
      tempExportBytes: 0,
    };
    await walkDirBytes(this.storageRoot, this.storageRoot, out);
    return out;
  }
}
