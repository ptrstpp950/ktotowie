import type { StorageProvider } from './storage.js';

const STATS_KEY = 'statistics/games.json';

interface GameRecord {
  id: string;
  startedAt: string;
  playersAtStart: number;
  completedAt: string | null;
  rounds: { round: number; category: string }[];
}

interface GameStats {
  version: 1;
  gamesStarted: number;
  gamesCompleted: number;
  playersAtStartTotal: number;
  categorySelections: Record<string, number>;
  games: GameRecord[];
}

function emptyStats(): GameStats {
  return {
    version: 1,
    gamesStarted: 0,
    gamesCompleted: 0,
    playersAtStartTotal: 0,
    categorySelections: {},
    games: []
  };
}

export class GameStatsStore {
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly storage: StorageProvider) {}

  private update(change: (stats: GameStats) => void): Promise<void> {
    const operation = this.pending.then(async () => {
      const stats = (await this.storage.getJson<GameStats>(STATS_KEY)) ?? emptyStats();
      if (stats.version !== 1 || !Array.isArray(stats.games)) {
        throw new Error('Unsupported or invalid game statistics file');
      }
      change(stats);
      await this.storage.putJson(STATS_KEY, stats);
    });
    this.pending = operation.catch(() => {});
    return operation;
  }

  recordStart(id: string, timestamp: number, players: number): Promise<void> {
    return this.update((stats) => {
      if (stats.games.some((game) => game.id === id)) return;
      stats.games.push({
        id,
        startedAt: new Date(timestamp).toISOString(),
        playersAtStart: players,
        completedAt: null,
        rounds: []
      });
      stats.gamesStarted++;
      stats.playersAtStartTotal += players;
    });
  }

  recordCategory(id: string, round: number, category: string): Promise<void> {
    return this.update((stats) => {
      const game = stats.games.find((item) => item.id === id);
      if (!game) throw new Error('Cannot record a category for an unknown game');
      if (game.rounds.some((item) => item.round === round)) return;
      game.rounds.push({ round, category });
      stats.categorySelections[category] = (stats.categorySelections[category] ?? 0) + 1;
    });
  }

  recordCompletion(id: string, timestamp: number): Promise<void> {
    return this.update((stats) => {
      const game = stats.games.find((item) => item.id === id);
      if (!game) throw new Error('Cannot complete an unknown game');
      if (game.completedAt) return;
      game.completedAt = new Date(timestamp).toISOString();
      stats.gamesCompleted++;
    });
  }
}
