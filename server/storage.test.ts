import { describe, expect, it } from 'vitest';
import type { ContainerClient } from '@azure/storage-blob';
import { AzureBlobStorage, LocalFileStorage, createStorageProvider } from './storage.js';

function createMockContainerClient() {
  const blobs = new Map<string, Buffer>();

  const client = {
    getBlockBlobClient(name: string) {
      return {
        async downloadToBuffer() {
          const data = blobs.get(name);
          if (!data) {
            const err = new Error('BlobNotFound') as Error & { statusCode: number; code: string };
            err.statusCode = 404;
            err.code = 'BlobNotFound';
            throw err;
          }
          return data;
        },
        async upload(body: string) {
          blobs.set(name, Buffer.from(body, 'utf8'));
          return {};
        },
        async deleteIfExists() {
          blobs.delete(name);
          return {};
        }
      };
    },
    async *listBlobsFlat(options?: { prefix?: string }) {
      const prefix = options?.prefix ?? '';
      for (const name of blobs.keys()) {
        if (!prefix || name.startsWith(prefix)) {
          yield { name };
        }
      }
    }
  };

  return {
    blobs,
    client: client as unknown as ContainerClient
  };
}

describe('AzureBlobStorage', () => {
  it('supports putJson, getJson, listKeys with directory prefix isolation, and delete', async () => {
    const { client } = createMockContainerClient();
    const storage = new AzureBlobStorage(client);

    expect(await storage.getJson('decks/missing.json')).toBeNull();
    expect(await storage.listKeys('decks')).toEqual([]);

    await storage.putJson('decks/b.json', { id: 'b', count: 2 });
    await storage.putJson('decks/a.json', { id: 'a', count: 1 });
    await storage.putJson('deck-submissions/s1.json', { id: 's1' });
    await storage.putJson('decks-other/x.json', { id: 'x' });

    expect(await storage.getJson<{ id: string; count: number }>('decks/a.json')).toEqual({
      id: 'a',
      count: 1
    });

    expect(await storage.listKeys('decks')).toEqual(['decks/a.json', 'decks/b.json']);
    expect(await storage.listKeys('')).toEqual([
      'deck-submissions/s1.json',
      'decks-other/x.json',
      'decks/a.json',
      'decks/b.json'
    ]);

    await storage.delete('decks/a.json');
    expect(await storage.getJson('decks/a.json')).toBeNull();
    expect(await storage.listKeys('decks')).toEqual(['decks/b.json']);
  });

  it('rejects path traversal and absolute keys', async () => {
    const { client } = createMockContainerClient();
    const storage = new AzureBlobStorage(client);

    await expect(storage.getJson('../secret.json')).rejects.toThrow();
    await expect(storage.putJson('/abs.json', {})).rejects.toThrow();
    await expect(storage.listKeys('../outside')).rejects.toThrow();
  });
});

describe('createStorageProvider', () => {
  it('falls back to LocalFileStorage when connection string is missing', () => {
    const result = createStorageProvider({ localBaseDir: '/tmp/ktotowie-test' });
    expect(result.kind).toBe('local-file');
    expect(result.storage).toBeInstanceOf(LocalFileStorage);
  });

  it('creates AzureBlobStorage when connection string is provided', () => {
    const fakeConn =
      'DefaultEndpointsProtocol=https;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;EndpointSuffix=core.windows.net';
    const result = createStorageProvider({
      connectionString: fakeConn,
      containerName: 'custom-container'
    });
    expect(result.kind).toBe('azure-blob');
    expect(result.storage).toBeInstanceOf(AzureBlobStorage);
    expect(result.description).toContain('custom-container');
  });
});
