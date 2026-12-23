import type { RoomSnapshot } from './gameEngine.js';
import type { StorageProvider } from './storage.js';

const SESSIONS_PREFIX = 'sessions';
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_SESSION_RETENTION_MS = 48 * 60 * 60 * 1000;

export function toUtcDateFolder(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

export class SessionStore {
  constructor(
    private readonly storage: StorageProvider,
    private readonly now: () => number = () => Date.now()
  ) {}

  getSessionKey(roomCode: string, timestampMs: number): string {
    const dateFolder = toUtcDateFolder(timestampMs);
    return `${SESSIONS_PREFIX}/${dateFolder}/${roomCode.toUpperCase()}.json`;
  }

  async save(snapshot: RoomSnapshot): Promise<void> {
    const key = this.getSessionKey(snapshot.code, snapshot.updatedAt);
    await this.storage.putJson(key, snapshot);
  }

  async loadRecent(maxAgeMs: number = DEFAULT_SESSION_RETENTION_MS): Promise<RoomSnapshot[]> {
    const currentNow = this.now();
    const dateFolders = [
      toUtcDateFolder(currentNow),
      toUtcDateFolder(currentNow - DAY_MS),
      toUtcDateFolder(currentNow - 2 * DAY_MS)
    ];

    const byCode = new Map<string, RoomSnapshot>();

    for (const dateFolder of dateFolders) {
      const keys = await this.storage.listKeys(`${SESSIONS_PREFIX}/${dateFolder}`);
      for (const key of keys) {
        if (!key.endsWith('.json')) continue;
        let snapshot: RoomSnapshot | null = null;
        try {
          snapshot = await this.storage.getJson<RoomSnapshot>(key);
        } catch (err) {
          console.error(`[sessionStore] Skipping unreadable session "${key}":`, err);
          continue;
        }
        if (!snapshot || typeof snapshot.code !== 'string' || typeof snapshot.updatedAt !== 'number') {
          continue;
        }
        if (currentNow - snapshot.updatedAt > maxAgeMs) {
          continue;
        }

        const code = snapshot.code.toUpperCase();
        const existing = byCode.get(code);
        if (!existing || snapshot.updatedAt > existing.updatedAt) {
          byCode.set(code, snapshot);
        }
      }
    }

    return [...byCode.values()];
  }

  async cleanupExpired(maxAgeMs: number = DEFAULT_SESSION_RETENTION_MS): Promise<number> {
    const currentNow = this.now();
    const keys = await this.storage.listKeys(SESSIONS_PREFIX);
    let deletedCount = 0;

    for (const key of keys) {
      let isExpired = false;
      try {
        const snapshot = await this.storage.getJson<RoomSnapshot>(key);
        if (!snapshot || typeof snapshot.updatedAt !== 'number') {
          isExpired = true;
        } else if (currentNow - snapshot.updatedAt > maxAgeMs) {
          isExpired = true;
        }
      } catch {
        isExpired = true;
      }

      if (isExpired) {
        await this.storage.delete(key);
        deletedCount += 1;
      }
    }

    return deletedCount;
  }
}
