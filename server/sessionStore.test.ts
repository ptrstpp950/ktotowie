import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameEngine, type RoomSnapshot } from './gameEngine.js';
import { QuestionStore } from './questionStore.js';
import { SessionStore } from './sessionStore.js';
import { LocalFileStorage } from './storage.js';
import type { RoomStatePublic } from '../shared/types.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const createdDirs: string[] = [];

async function makeTestDir(label: string): Promise<string> {
  const dir = path.resolve(
    process.cwd(),
    `.vitest-${label}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  );
  await fs.mkdir(dir, { recursive: true });
  createdDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.useRealTimers();
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

function createTestQuestionStore(): QuestionStore {
  return new QuestionStore([
    {
      id: 'cat-a',
      name: 'Geografia',
      emoji: '🌍',
      questions: [
        {
          id: 'q1',
          category: 'Geografia',
          question: 'Najdłuższa rzeka w Polsce?',
          options: ['Odra', 'Wisła', 'Warta', 'Bug'],
          correctIndex: 1
        }
      ]
    },
    {
      id: 'cat-b',
      name: 'Historia',
      emoji: '🏛️',
      questions: [
        {
          id: 'q2',
          category: 'Historia',
          question: 'Rok bitwy pod Grunwaldem?',
          options: ['1385', '1410', '1492', '1525'],
          correctIndex: 1
        }
      ]
    }
  ]);
}

function makeSnapshot(overrides: Partial<RoomSnapshot> & { code: string; updatedAt: number }): RoomSnapshot {
  return {
    phase: 'LOBBY',
    round: 0,
    totalRounds: 3,
    players: [],
    enabledCategoryIds: ['cat-a', 'cat-b'],
    usedQuestionIds: [],
    lastCategoryId: null,
    selectedCategoryId: null,
    selectedCategoryName: null,
    votingCategories: [],
    currentQuestion: null,
    createdAt: overrides.updatedAt,
    ...overrides
  };
}

describe('LocalFileStorage', () => {
  it('supports atomic putJson, getJson, listKeys, and delete', async () => {
    const baseDir = await makeTestDir('local-storage');
    const storage = new LocalFileStorage(baseDir);

    expect(await storage.getJson('sessions/missing.json')).toBeNull();
    expect(await storage.listKeys('sessions')).toEqual([]);

    await storage.putJson('sessions/2026-12-23/ABCD.json', { code: 'ABCD', score: 1200 });
    await storage.putJson('sessions/2026-12-22/WXYZ.json', { code: 'WXYZ', score: 800 });

    expect(await storage.getJson<{ code: string; score: number }>('sessions/2026-12-23/ABCD.json')).toEqual({
      code: 'ABCD',
      score: 1200
    });

    // Overwrite atomically and confirm no temp files remain
    await storage.putJson('sessions/2026-12-23/ABCD.json', { code: 'ABCD', score: 1500 });
    expect(await storage.getJson<{ code: string; score: number }>('sessions/2026-12-23/ABCD.json')).toEqual({
      code: 'ABCD',
      score: 1500
    });

    const entries = await fs.readdir(path.join(baseDir, 'sessions', '2026-12-23'));
    expect(entries).toEqual(['ABCD.json']);

    expect(await storage.listKeys('sessions')).toEqual([
      'sessions/2026-12-22/WXYZ.json',
      'sessions/2026-12-23/ABCD.json'
    ]);
    expect(await storage.listKeys('sessions/2026-12-23')).toEqual(['sessions/2026-12-23/ABCD.json']);

    await storage.delete('sessions/2026-12-22/WXYZ.json');
    expect(await storage.getJson('sessions/2026-12-22/WXYZ.json')).toBeNull();
    expect(await storage.listKeys('sessions')).toEqual(['sessions/2026-12-23/ABCD.json']);

    // Empty date directory should be pruned after deleting its only file
    await expect(fs.stat(path.join(baseDir, 'sessions', '2026-12-22'))).rejects.toThrow();
  });

  it('rejects path traversal and absolute keys', async () => {
    const baseDir = await makeTestDir('local-storage-sec');
    const storage = new LocalFileStorage(baseDir);

    await expect(storage.putJson('../escape.json', { bad: true })).rejects.toThrow();
    await expect(storage.getJson('sessions/../../etc/passwd')).rejects.toThrow();
    await expect(storage.delete('/etc/passwd')).rejects.toThrow();
    await expect(storage.listKeys('../outside')).rejects.toThrow();
  });
});

describe('SessionStore', () => {
  it('stores sessions in UTC daily folders, filters 48h window, deduplicates by code, and cleans expired files', async () => {
    const baseDir = await makeTestDir('session-store');
    const storage = new LocalFileStorage(baseDir);

    const nowMs = Date.UTC(2026, 11, 23, 12, 0, 0); // 2026-12-23T12:00:00Z
    const store = new SessionStore(storage, () => nowMs);

    const freshToday = makeSnapshot({
      code: 'ROOM',
      round: 2,
      updatedAt: nowMs - 2 * HOUR_MS // 2026-12-23
    });
    const olderDuplicateYesterday = makeSnapshot({
      code: 'ROOM',
      round: 1,
      updatedAt: nowMs - 20 * HOUR_MS // 2026-12-22
    });
    const boundaryValid = makeSnapshot({
      code: 'KEEP',
      round: 1,
      updatedAt: nowMs - 47 * HOUR_MS // 2026-12-21 (within 48h)
    });
    const expiredTwoDaysAgo = makeSnapshot({
      code: 'OLD1',
      round: 1,
      updatedAt: nowMs - 49 * HOUR_MS // 2026-12-21 (> 48h)
    });
    const expiredFourDaysAgo = makeSnapshot({
      code: 'OLD2',
      round: 1,
      updatedAt: nowMs - 4 * DAY_MS // 2026-12-19
    });

    await store.save(olderDuplicateYesterday);
    await store.save(freshToday);
    await store.save(boundaryValid);
    await store.save(expiredTwoDaysAgo);
    await store.save(expiredFourDaysAgo);

    // Verify daily folder layout
    expect(await storage.listKeys('sessions')).toEqual([
      'sessions/2026-12-19/OLD2.json',
      'sessions/2026-12-21/KEEP.json',
      'sessions/2026-12-21/OLD1.json',
      'sessions/2026-12-22/ROOM.json',
      'sessions/2026-12-23/ROOM.json'
    ]);

    const recent = await store.loadRecent();
    const recentByCode = new Map(recent.map((s) => [s.code, s]));
    expect([...recentByCode.keys()].sort()).toEqual(['KEEP', 'ROOM']);
    expect(recentByCode.get('ROOM')?.round).toBe(2);

    const deleted = await store.cleanupExpired();
    expect(deleted).toBe(2);
    expect(await storage.listKeys('sessions')).toEqual([
      'sessions/2026-12-21/KEEP.json',
      'sessions/2026-12-22/ROOM.json',
      'sessions/2026-12-23/ROOM.json'
    ]);
    await expect(fs.stat(path.join(baseDir, 'sessions', '2026-12-19'))).rejects.toThrow();
  });
});

describe('GameEngine snapshot persistence and restore', () => {
  it('exports and restores room state into a fresh GameEngine with reconnect and active timer recovery', async () => {
    vi.useFakeTimers();
    const baseDir = await makeTestDir('engine-restore');
    const storage = new LocalFileStorage(baseDir);

    let currentTime = Date.UTC(2026, 11, 23, 15, 0, 0);
    const sessionStore = new SessionStore(storage, () => currentTime);
    const persisted: RoomSnapshot[] = [];

    const engine1 = new GameEngine(
      createTestQuestionStore(),
      {
        onStateChange: () => {},
        buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`,
        onRoomPersist: (snapshot) => {
          persisted.push(snapshot);
        }
      },
      () => currentTime
    );

    const { code } = engine1.createRoom('tv-1');
    engine1.setTotalRounds(code, 2);
    engine1.setEnabledCategories(code, ['cat-a']);
    engine1.joinRoom(code, 's1', 'p1', 'Ania', 'wizard');

    // Only 1 category & 1 player -> startGame goes straight to QUESTION
    expect(engine1.startGame(code).ok).toBe(true);
    currentTime += 2_000;
    expect(engine1.submitAnswer(code, 'p1', 1)).toBe(true);

    const stateBeforeRestart = engine1.getRoomState(code)!;
    expect(stateBeforeRestart.phase).toBe('REVEAL');
    expect(stateBeforeRestart.players[0].score).toBeGreaterThan(800);
    expect(persisted.length).toBeGreaterThan(0);

    // Save snapshots to disk and simulate server restart with a fresh GameEngine
    const snapshots = engine1.exportSnapshots();
    for (const snap of snapshots) {
      await sessionStore.save(snap);
    }

    const loaded = await sessionStore.loadRecent();
    expect(loaded).toHaveLength(1);

    let latestState2: RoomStatePublic | null = null;
    const engine2 = new GameEngine(
      createTestQuestionStore(),
      {
        onStateChange: (_roomCode, state) => {
          latestState2 = state;
        },
        buildJoinUrl: (c) => `http://localhost:5173/join?room=${c}`
      },
      () => currentTime
    );
    engine2.restoreSnapshots(loaded);

    const restored = engine2.getRoomState(code)!;
    expect(restored).not.toBeNull();
    expect(restored.code).toBe(code);
    expect(restored.phase).toBe('REVEAL');
    expect(restored.round).toBe(1);
    expect(restored.totalRounds).toBe(2);
    expect(restored.enabledCategoryIds).toEqual(['cat-a']);
    expect(restored.players).toHaveLength(1);
    expect(restored.players[0].connected).toBe(false);
    expect(restored.players[0].score).toBe(stateBeforeRestart.players[0].score);

    // Reconnect existing player after restart during active game
    const rejoined = engine2.joinRoom(code, 's1-reconnected', 'p1', 'Ania', 'wizard');
    expect(rejoined.ok).toBe(true);
    expect(engine2.getRoomState(code)!.players[0].connected).toBe(true);

    // Restored REVEAL timer should transition to LEADERBOARD and then round 2 QUESTION
    vi.advanceTimersByTime(5_500);
    expect(latestState2!.phase).toBe('LEADERBOARD');

    vi.advanceTimersByTime(5_500);
    expect(latestState2!.round).toBe(2);
    expect(latestState2!.phase).toBe('QUESTION');
  });
});
