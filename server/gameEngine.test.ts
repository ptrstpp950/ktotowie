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
  it('runs a full 2-player round with voting, power-ups, and speed scoring', () => {
    vi.useFakeTimers();
    let currentTime = 1_000;
    let latestState: RoomStatePublic | null = null;

    const engine = new GameEngine(
      createTestStore(),
      {
        onStateChange: (_code, state) => {
          latestState = state;
        },
        buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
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

  it('loads the production Polish question bank with 10 categories and 200 valid questions', () => {
    const store = QuestionStore.loadDefault();
    const categories = store.getCategories();
    expect(categories).toHaveLength(10);
    const total = categories.reduce((acc, c) => acc + c.questions.length, 0);
    expect(total).toBe(200);
    for (const c of categories) {
      expect(c.questions).toHaveLength(20);
      for (const q of c.questions) {
        expect(q.options).toHaveLength(4);
        expect(q.correctIndex).toBeGreaterThanOrEqual(0);
        expect(q.correctIndex).toBeLessThanOrEqual(3);
      }
    }
  });
});
