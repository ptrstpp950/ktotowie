import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';

export interface StorageProvider {
  getJson<T>(key: string): Promise<T | null>;
  putJson<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  listKeys(prefix: string): Promise<string[]>;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return typeof err === 'object' && err !== null && 'code' in err;
}

function isBlobNotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { statusCode?: unknown; code?: unknown };
  return candidate.statusCode === 404 || candidate.code === 'BlobNotFound';
}

function normalizeRelativeKey(key: string, allowEmpty = false): string {
  if (key.includes('\0')) {
    throw new Error(`Invalid storage key: "${key}"`);
  }

  const trimmed = key.trim();
  if (!trimmed) {
    if (allowEmpty) return '';
    throw new Error('Storage key must not be empty');
  }

  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || path.isAbsolute(trimmed)) {
    throw new Error(`Storage key must be relative: "${key}"`);
  }

  const segments = trimmed.split(/[/\\]+/).filter(Boolean);
  if (segments.some((seg) => seg === '..')) {
    throw new Error(`Path traversal is not allowed in storage key: "${key}"`);
  }

  const normalized = segments.join('/');
  if (!normalized && !allowEmpty) {
    throw new Error('Storage key must not be empty');
  }

  return normalized;
}

export class AzureBlobStorage implements StorageProvider {
  private readonly containerClient: ContainerClient;

  constructor(containerClient: ContainerClient) {
    this.containerClient = containerClient;
  }

  static fromConnectionString(
    connectionString: string,
    containerName = 'ktotowie-data'
  ): AzureBlobStorage {
    const serviceClient = BlobServiceClient.fromConnectionString(connectionString);
    return new AzureBlobStorage(serviceClient.getContainerClient(containerName));
  }

  async ensureContainer(): Promise<void> {
    await this.containerClient.createIfNotExists();
  }

  async getJson<T>(key: string): Promise<T | null> {
    const blobName = normalizeRelativeKey(key);
    const blobClient = this.containerClient.getBlockBlobClient(blobName);
    try {
      const buffer = await blobClient.downloadToBuffer();
      return JSON.parse(buffer.toString('utf8')) as T;
    } catch (err) {
      if (isBlobNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }

  async putJson<T>(key: string, value: T): Promise<void> {
    const blobName = normalizeRelativeKey(key);
    const blobClient = this.containerClient.getBlockBlobClient(blobName);
    const payload = JSON.stringify(value, null, 2);
    await blobClient.upload(payload, Buffer.byteLength(payload, 'utf8'), {
      blobHTTPHeaders: {
        blobContentType: 'application/json; charset=utf-8'
      }
    });
  }

  async delete(key: string): Promise<void> {
    const blobName = normalizeRelativeKey(key);
    const blobClient = this.containerClient.getBlockBlobClient(blobName);
    await blobClient.deleteIfExists();
  }

  async listKeys(prefix: string): Promise<string[]> {
    const normalized = normalizeRelativeKey(prefix, true);
    const blobPrefix = normalized ? `${normalized}/` : undefined;
    const keys: string[] = [];

    for await (const blob of this.containerClient.listBlobsFlat({ prefix: blobPrefix })) {
      keys.push(blob.name);
    }

    keys.sort();
    return keys;
  }
}

export interface CreateStorageOptions {
  connectionString?: string;
  containerName?: string;
  localBaseDir?: string;
}

export function createStorageProvider(options: CreateStorageOptions = {}): {
  storage: StorageProvider;
  kind: 'azure-blob' | 'local-file';
  description: string;
} {
  const connectionString = options.connectionString?.trim();
  if (connectionString) {
    const containerName = options.containerName?.trim() || 'ktotowie-data';
    return {
      storage: AzureBlobStorage.fromConnectionString(connectionString, containerName),
      kind: 'azure-blob',
      description: `Azure Blob Storage (container: ${containerName})`
    };
  }

  const localBaseDir = options.localBaseDir ?? path.resolve(process.cwd(), 'data');
  return {
    storage: new LocalFileStorage(localBaseDir),
    kind: 'local-file',
    description: `LocalFileStorage (${localBaseDir})`
  };
}

export class LocalFileStorage implements StorageProvider {
  private readonly baseDir: string;

  constructor(baseDir: string = path.resolve(process.cwd(), 'data')) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveKey(key: string, allowRoot = false): string {
    if (key.includes('\0')) {
      throw new Error(`Invalid storage key: "${key}"`);
    }

    const trimmed = key.trim();
    if (!trimmed) {
      if (allowRoot) return this.baseDir;
      throw new Error('Storage key must not be empty');
    }

    if (trimmed.startsWith('/') || trimmed.startsWith('\\') || path.isAbsolute(trimmed)) {
      throw new Error(`Storage key must be relative: "${key}"`);
    }

    const segments = trimmed.split(/[/\\]+/).filter(Boolean);
    if (segments.some((seg) => seg === '..')) {
      throw new Error(`Path traversal is not allowed in storage key: "${key}"`);
    }

    const resolved = path.resolve(this.baseDir, ...segments);
    const relative = path.relative(this.baseDir, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative) || (!allowRoot && relative === '')) {
      throw new Error(`Resolved path escapes base directory: "${key}"`);
    }

    return resolved;
  }

  async getJson<T>(key: string): Promise<T | null> {
    const filePath = this.resolveKey(key);
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch (err) {
      if (isErrnoException(err) && err.code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async putJson<T>(key: string, value: T): Promise<void> {
    const filePath = this.resolveKey(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });

    const tmpSuffix = `.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
    const tmpPath = `${filePath}${tmpSuffix}`;
    const payload = JSON.stringify(value, null, 2);

    try {
      await fs.writeFile(tmpPath, payload, 'utf8');
      await fs.rename(tmpPath, filePath);
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {});
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    const filePath = this.resolveKey(key);
    try {
      await fs.unlink(filePath);
    } catch (err) {
      if (!(isErrnoException(err) && err.code === 'ENOENT')) {
        throw err;
      }
    }

    await this.pruneEmptyParents(path.dirname(filePath));
  }

  async listKeys(prefix: string): Promise<string[]> {
    const targetPath = this.resolveKey(prefix, true);
    const keys: string[] = [];

    const walk = async (dirPath: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dirPath, { withFileTypes: true });
      } catch (err) {
        if (isErrnoException(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) {
          return;
        }
        throw err;
      }

      for (const entry of entries) {
        if (entry.name.includes('.tmp.')) continue;
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          const rel = path.relative(this.baseDir, fullPath).split(path.sep).join('/');
          keys.push(rel);
        }
      }
    };

    await walk(targetPath);
    keys.sort();
    return keys;
  }

  private async pruneEmptyParents(startDir: string): Promise<void> {
    let current = startDir;
    while (current !== this.baseDir && current.startsWith(`${this.baseDir}${path.sep}`)) {
      try {
        await fs.rmdir(current);
      } catch {
        break;
      }
      current = path.dirname(current);
    }
  }
}
