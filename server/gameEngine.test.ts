import { describe, expect, it, vi } from 'vitest';
import { GameEngine } from './gameEngine.js';
import { QuestionStore } from './questionStore.js';
import type { RoomStatePublic } from '../shared/types.js';

function createTestStore(): QuestionStore {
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

describe('GameEngine', () => {
  it('emits game statistics once per game and resumes tracking after restoring a room', () => {
    vi.useFakeTimers();
    const started = vi.fn();
    const category = vi.fn();
    const completed = vi.fn();
    const callbacks = {
      onStateChange: vi.fn(),
      buildJoinUrl: (code: string) => `http://localhost/join?room=${code}`,
      onGameStarted: started,
      onCategoryPlayed: category,
      onGameCompleted: completed
    };
    const engine = new GameEngine(createTestStore(), callbacks, () => 1_000);
    const { code } = engine.createRoom('tv');
    expect(engine.startGame(code).ok).toBe(false);
    expect(started).not.toHaveBeenCalled();
    engine.joinRoom(code, 's1', 'p1', 'Gracz', 'wizard');
    engine.setTotalRounds(code, 1);
    engine.setEnabledCategories(code, ['cat-a']);
    engine.startGame(code);

    expect(started).toHaveBeenCalledTimes(1);
    const gameId = started.mock.calls[0][0];
    expect(started).toHaveBeenCalledWith(gameId, 1_000, 1);
    expect(category).toHaveBeenCalledWith(gameId, 1, 'cat-a');
    const snapshot = engine.exportSnapshots()[0];
    expect(snapshot.statisticsGameId).toBe(gameId);
    vi.clearAllTimers();

    const restored = new GameEngine(createTestStore(), callbacks, () => 2_000);
    restored.restoreSnapshots([snapshot]);
    expect(started).toHaveBeenCalledTimes(1);
    expect(category).toHaveBeenCalledTimes(1);
    restored.joinRoom(code, 's2', 'p1', 'Gracz', 'wizard');
    restored.submitAnswer(code, 'p1', 1);
    vi.advanceTimersByTime(5_000);
    expect(completed).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledWith(gameId, 2_000);

    restored.startGame(code);
    expect(started).toHaveBeenCalledTimes(2);
    expect(started.mock.calls[1][0]).not.toBe(gameId);
    restored.restartToLobby(code);
    vi.advanceTimersByTime(60_000);
    expect(completed).toHaveBeenCalledTimes(1);
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('runs a full 2-player round with voting, power-ups, and speed scoring', () => {
    vi.useFakeTimers();
    let currentTime = 1_000;
    let latestState: RoomStatePublic | null = null;
    const categoryPlayed = vi.fn();

    const engine = new GameEngine(
      createTestStore(),
      {
        onStateChange: (_code, state) => {
          latestState = state;
        },
        buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`,
        onCategoryPlayed: categoryPlayed
      },
      () => currentTime
    );

    const created = engine.createRoom('tv-1');
    const code = created.code;
    engine.setTotalRounds(code, 1);

    const p1 = engine.joinRoom(code, 's1', 'p1', 'Ania', 'wizard');
    const p2 = engine.joinRoom(code, 's2', 'p2', 'Tomek', 'ninja');
    expect(p1.ok).toBe(true);
    expect(p2.ok).toBe(true);

    expect(engine.startGame(code).ok).toBe(true);
    expect(latestState!.phase).toBe('VOTING');

    const chosenCat = latestState!.votingOptions[0].id;
    engine.submitVote(code, 'p1', chosenCat);
    engine.submitVote(code, 'p2', chosenCat);

    expect(latestState!.phase).toBe('POWERUP_SELECT');

    // Both target each other
    engine.submitPowerUpTarget(code, 'p1', 'p2');
    engine.submitPowerUpTarget(code, 'p2', 'p1');

    expect(latestState!.phase).toBe('QUESTION');
    expect(categoryPlayed).toHaveBeenCalledOnce();
    expect(categoryPlayed.mock.calls[0][2]).toBe(chosenCat);
    const victimP2 = latestState!.players.find((p) => p.id === 'p2')!;
    expect(victimP2.incomingPowerUps).toHaveLength(1);
    expect(victimP2.incomingPowerUps[0].fromPlayerId).toBe('p1');

    // p1 answers fast & correctly, p2 answers wrong
    currentTime += 2_000;
    engine.submitAnswer(code, 'p1', 1);
    currentTime += 4_000;
    engine.submitAnswer(code, 'p2', 0);

    expect(latestState!.phase).toBe('REVEAL');
    const scoredP1 = latestState!.players.find((p) => p.id === 'p1')!;
    const scoredP2 = latestState!.players.find((p) => p.id === 'p2')!;
    expect(scoredP1.lastAnswerCorrect).toBe(true);
    expect(scoredP1.score).toBeGreaterThan(800);
    expect(scoredP2.lastAnswerCorrect).toBe(false);
    expect(scoredP2.score).toBe(0);

    // After reveal timeout on final round -> PODIUM
    vi.advanceTimersByTime(5_500);
    expect(latestState!.phase).toBe('PODIUM');

    // Allow changing rounds on PODIUM and starting a rematch
    expect(engine.setTotalRounds(code, 2)?.totalRounds).toBe(2);
    expect(engine.startGame(code).ok).toBe(true);
    expect(latestState!.phase).toBe('VOTING');
    expect(latestState!.round).toBe(1);
    expect(latestState!.players.every((p) => p.score === 0)).toBe(true);

    vi.useRealTimers();
  });

  it('skips power-up phase for solo player and supports reconnect during active game', () => {
    vi.useFakeTimers();
    let latestState: RoomStatePublic | null = null;
    const engine = new GameEngine(createTestStore(), {
      onStateChange: (_code, state) => {
        latestState = state;
      },
      buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
    });

    const { code } = engine.createRoom('tv-1');
    engine.joinRoom(code, 's1', 'p1', 'Solo', 'robot');
    engine.startGame(code);

    const catOption = latestState!.votingOptions[0];
    engine.submitVote(code, 'p1', catOption.id);
    expect(latestState!.phase).toBe('QUESTION');

    // Simulate disconnect and reconnect
    engine.handleDisconnect('s1');
    expect(latestState!.players[0].connected).toBe(false);

    const rejoined = engine.joinRoom(code, 's1-new', 'p1', 'Solo', 'robot');
    expect(rejoined.ok).toBe(true);
    expect(latestState!.players[0].connected).toBe(true);

    // Finish round 1 and check that round 2 excludes the previous category
    // (with only 2 categories in test store, the single remaining one is auto-selected -> QUESTION)
    engine.submitAnswer(code, 'p1', 1);
    vi.advanceTimersByTime(11_000); // REVEAL (5s) + LEADERBOARD (5s) -> round 2
    expect(latestState!.round).toBe(2);
    expect(latestState!.phase).toBe('QUESTION');
    expect(latestState!.selectedCategory).not.toBe(catOption.name);

    vi.useRealTimers();
  });

  it('filters categories via setEnabledCategories and skips voting when only one category is enabled', () => {
    vi.useFakeTimers();
    let latestState: RoomStatePublic | null = null;
    const engine = new GameEngine(createTestStore(), {
      onStateChange: (_code, state) => {
        latestState = state;
      },
      buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
    });

    const { code } = engine.createRoom('tv-1');
    engine.joinRoom(code, 's1', 'p1', 'Host', 'wizard');

    // Empty selection is rejected
    expect(engine.setEnabledCategories(code, [])).toBeNull();

    // Selecting a single category skips VOTING and goes straight to QUESTION (solo)
    const updated = engine.setEnabledCategories(code, ['cat-b']);
    expect(updated?.enabledCategoryIds).toEqual(['cat-b']);

    expect(engine.startGame(code).ok).toBe(true);
    expect(latestState!.phase).toBe('QUESTION');
    expect(latestState!.selectedCategory).toBe('Historia');

    vi.useRealTimers();
  });

  it('loads the production Polish question bank with 10 categories and 1000 valid questions', () => {
    const store = QuestionStore.loadDefault();
    const categories = store.getCategories();
    expect(categories).toHaveLength(10);
    const total = categories.reduce((acc, c) => acc + c.questions.length, 0);
    expect(total).toBe(1000);
    for (const c of categories) {
      expect(c.questions).toHaveLength(100);
      for (const q of c.questions) {
        expect(q.options).toHaveLength(4);
        expect(q.correctIndex).toBeGreaterThanOrEqual(0);
        expect(q.correctIndex).toBeLessThanOrEqual(3);
      }
    }
  });
});
