import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface StorageService {
  putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getObjectBytes(key: string): Promise<Uint8Array>;
  getObjectSize(key: string): Promise<number | null>;
  getUploadUrl(key: string, contentType: string, expiresInSec?: number): Promise<string>;
  getDownloadUrl(key: string, expiresInSec?: number): Promise<string>;
}

const s3Client = new S3Client({
  region: process.env.AWS_REGION ?? "us-east-1",
  maxAttempts: 5,
});

export class S3StorageService implements StorageService {
  constructor(private readonly bucketName: string) {}

  async putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: bytes,
        ContentType: contentType,
      }),
    );
  }

  async getObjectBytes(key: string): Promise<Uint8Array> {
    const res = await s3Client.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
    );
    if (!res.Body) {
      throw new Error(`Object body missing for key: ${key}`);
    }
    return res.Body.transformToByteArray();
  }

  async getObjectSize(key: string): Promise<number | null> {
    try {
      const res = await s3Client.send(
        new HeadObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
      return typeof res.ContentLength === "number" ? res.ContentLength : null;
    } catch {
      return null;
    }
  }

  async getUploadUrl(key: string, contentType: string, expiresInSec = 600): Promise<string> {
    return getSignedUrl(
      s3Client,
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        ContentType: contentType,
      }),
      { expiresIn: expiresInSec },
    );
  }

  async getDownloadUrl(key: string, expiresInSec = 3600): Promise<string> {
    return getSignedUrl(
      s3Client,
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }),
      { expiresIn: expiresInSec },
    );
  }
}

export class LocalStorageService implements StorageService {
  constructor(
    private readonly rootDir: string,
    private readonly publicBaseUrl: string,
  ) {}

  private resolveSafePath(key: string): string {
    const normalized = path.normalize(key).replace(/^(\.\.(\/|\\|$))+/, "");
    const resolved = path.resolve(this.rootDir, normalized);
    if (!resolved.startsWith(path.resolve(this.rootDir))) {
      throw new Error(`Invalid storage key: ${key}`);
    }
    return resolved;
  }

  async putObject(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
    const fullPath = this.resolveSafePath(key);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, bytes);
  }

  async getObjectBytes(key: string): Promise<Uint8Array> {
    const fullPath = this.resolveSafePath(key);
    const buf = await readFile(fullPath);
    return new Uint8Array(buf);
  }

  async getObjectSize(key: string): Promise<number | null> {
    try {
      const fullPath = this.resolveSafePath(key);
      const info = await stat(fullPath);
      return info.size;
    } catch {
      return null;
    }
  }

  async getUploadUrl(key: string, _contentType: string): Promise<string> {
    const base = this.publicBaseUrl.replace(/\/+$/, "");
    return `${base}/local-files/${encodeURI(key)}`;
  }

  async getDownloadUrl(key: string): Promise<string> {
    const base = this.publicBaseUrl.replace(/\/+$/, "");
    return `${base}/local-files/${encodeURI(key)}`;
  }
}
