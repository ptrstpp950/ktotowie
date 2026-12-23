import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GameStatsStore } from './gameStatsStore.js';
import { LocalFileStorage } from './storage.js';

const dirs: string[] = [];

async function createStorage() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wtp-stats-'));
  dirs.push(dir);
  return { dir, storage: new LocalFileStorage(dir) };
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('GameStatsStore', () => {
  it('serializes concurrent events, persists results and ignores duplicates', async () => {
    const { storage } = await createStorage();
    const stats = new GameStatsStore(storage);
    await Promise.all([
      stats.recordStart('game-1', 1_000, 2),
      stats.recordStart('game-2', 2_000, 1),
      stats.recordStart('game-1', 1_000, 2),
      stats.recordCategory('game-1', 1, 'Geografia'),
      stats.recordCategory('game-1', 1, 'Geografia'),
      stats.recordCategory('game-2', 1, 'Własne kategorie'),
      stats.recordCompletion('game-1', 3_000),
      stats.recordCompletion('game-1', 3_000)
    ]);

    const reloaded = new GameStatsStore(storage);
    await reloaded.recordCategory('game-1', 2, 'Historia');
    const result = await storage.getJson<any>('statistics/games.json');
    expect(result.gamesStarted).toBe(2);
    expect(result.gamesCompleted).toBe(1);
    expect(result.playersAtStartTotal).toBe(3);
    expect(result.categorySelections).toEqual({ Geografia: 1, Historia: 1, 'Własne kategorie': 1 });
    expect(result.games[0]).toMatchObject({
      id: 'game-1',
      playersAtStart: 2,
      completedAt: new Date(3_000).toISOString(),
      rounds: [{ round: 1, category: 'Geografia' }, { round: 2, category: 'Historia' }]
    });
    expect(result.games[1].completedAt).toBeNull();
  });

  it('does not overwrite a damaged file and permits later writes after an error', async () => {
    const { dir, storage } = await createStorage();
    const stats = new GameStatsStore(storage);
    await fs.mkdir(path.join(dir, 'statistics'));
    const file = path.join(dir, 'statistics', 'games.json');
    await fs.writeFile(file, '{invalid');
    await expect(stats.recordStart('game-1', 1_000, 1)).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe('{invalid');

    await fs.unlink(file);
    await stats.recordStart('game-2', 2_000, 1);
    const result = await storage.getJson<any>('statistics/games.json');
    expect(result.gamesStarted).toBe(1);
  });
});
