import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeckStore,
  DeckValidationError,
  type CustomDeckInput,
  type DeckSubmissionRecord
} from './deckStore.js';
import { GameEngine } from './gameEngine.js';
import { QuestionStore } from './questionStore.js';
import { LocalFileStorage } from './storage.js';
import type { CustomDeck, RoomStatePublic } from '../shared/types.js';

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

function sampleDeckInput(overrides?: Partial<CustomDeckInput>): CustomDeckInput {
  return {
    name: 'Quiz Filmowy',
    description: 'Klasyki kina i seriale',
    categories: [
      {
        name: 'Kino Sci-Fi',
        emoji: '🚀',
        questions: [
          {
            question: 'Kto wyreżyserował „Diunę” (2021)?',
            options: ['Christopher Nolan', 'Denis Villeneuve', 'Ridley Scott', 'James Cameron'],
            correctIndex: 1
          },
          {
            question: 'Jak nazywa się statek Hana Solo?',
            options: ['Enterprise', 'Sokół Millennium', 'Nostromo', 'Serenity'],
            correctIndex: 1
          }
        ]
      }
    ],
    ...overrides
  };
}

function createDefaultStore(): QuestionStore {
  return new QuestionStore([
    {
      id: 'def-geo',
      name: 'Geografia',
      emoji: '🌍',
      questions: [
        {
          id: 'def-q1',
          category: 'Geografia',
          question: 'Stolica Polski?',
          options: ['Kraków', 'Warszawa', 'Gdańsk', 'Poznań'],
          correctIndex: 1
        }
      ]
    },
    {
      id: 'def-hist',
      name: 'Historia',
      emoji: '🏛️',
      questions: [
        {
          id: 'def-q2',
          category: 'Historia',
          question: 'Rok chrztu Polski?',
          options: ['966', '1000', '1025', '1410'],
          correctIndex: 0
        }
      ]
    }
  ]);
}

describe('DeckStore CRUD & validation', () => {
  it('creates, lists, reads, updates, and deletes decks under decks/<id>.json', async () => {
    const dir = await makeTestDir('deck-store');
    const storage = new LocalFileStorage(dir);
    let now = 1_700_000_000_000;
    const store = new DeckStore(storage, () => now);

    expect(await store.list()).toEqual([]);

    const created = await store.create(sampleDeckInput());
    expect(created.id).toMatch(/^[a-f0-9]{12}$/);
    expect(created.ownerId).toBe('local');
    expect(created.name).toBe('Quiz Filmowy');
    expect(created.categories).toHaveLength(1);
    expect(created.categories[0].id).toBeTruthy();
    expect(created.categories[0].questions[0].id).toBeTruthy();

    expect(await storage.listKeys('decks')).toEqual([`decks/${created.id}.json`]);

    const fetched = await store.get(created.id);
    expect(fetched).toEqual(created);

    const summaries = await store.list();
    expect(summaries).toEqual([
      {
        id: created.id,
        name: 'Quiz Filmowy',
        description: 'Klasyki kina i seriale',
        ownerId: 'local',
        submittedToAdminAt: null,
        categoryCount: 1,
        questionCount: 2,
        updatedAt: now
      }
    ]);

    now += 5_000;
    const updated = await store.update(
      created.id,
      sampleDeckInput({
        name: 'Quiz Filmowy v2',
        description: ''
      })
    );
    expect(updated).not.toBeNull();
    expect(updated!.id).toBe(created.id);
    expect(updated!.createdAt).toBe(created.createdAt);
    expect(updated!.updatedAt).toBe(now);
    expect(updated!.name).toBe('Quiz Filmowy v2');
    expect(updated!.description).toBeUndefined();

    expect(await store.update('nonexistent', sampleDeckInput())).toBeNull();
    expect(await store.get('../escape')).toBeNull();

    expect(await store.delete(created.id)).toBe(true);
    expect(await store.delete(created.id)).toBe(false);
    expect(await store.get(created.id)).toBeNull();
    expect(await store.list()).toEqual([]);
  });

  it('lists decks strictly by ownerId and supports submitToAdmin with submission record', async () => {
    const dir = await makeTestDir('deck-owner-submit');
    const storage = new LocalFileStorage(dir);
    let now = 1_700_000_000_000;
    const store = new DeckStore(storage, () => now);

    const aliceDeck = await store.create(
      sampleDeckInput({ name: 'Baza Alicji', ownerId: 'user_alice' })
    );
    now += 1_000;
    const bobDeck = await store.create(
      sampleDeckInput({ name: 'Baza Boba', ownerId: 'user_bob' })
    );
    now += 1_000;
    await store.create(sampleDeckInput({ name: 'Baza Lokalna' }));

    const aliceDecks = await store.listByOwner('user_alice');
    expect(aliceDecks.map((d) => d.id)).toEqual([aliceDeck.id]);
    expect(aliceDecks[0].submittedToAdminAt).toBeNull();

    const bobDecks = await store.listByOwner('user_bob');
    expect(bobDecks.map((d) => d.id)).toEqual([bobDeck.id]);

    expect(await store.listByOwner('user_nobody')).toEqual([]);

    // Non-owner or nonexistent deck cannot be submitted
    expect(await store.submitToAdmin(aliceDeck.id, 'user_bob')).toBeNull();
    expect(await store.submitToAdmin('missing-deck', 'user_alice')).toBeNull();
    expect(await storage.listKeys('deck-submissions')).toEqual([]);

    // Owner submits deck to admin
    now += 5_000;
    const submitted = await store.submitToAdmin(aliceDeck.id, 'user_alice');
    expect(submitted).not.toBeNull();
    expect(submitted!.submittedToAdminAt).toBe(now);

    const reloaded = await store.get(aliceDeck.id);
    expect(reloaded?.submittedToAdminAt).toBe(now);

    const updatedAliceList = await store.listByOwner('user_alice');
    expect(updatedAliceList[0].submittedToAdminAt).toBe(now);

    const submissionRecord = await storage.getJson<DeckSubmissionRecord>(
      `deck-submissions/${aliceDeck.id}.json`
    );
    expect(submissionRecord).toEqual({
      deckId: aliceDeck.id,
      deckName: 'Baza Alicji',
      ownerId: 'user_alice',
      categoryCount: 1,
      questionCount: 2,
      submittedAt: now
    });

    // Updating the deck preserves submittedToAdminAt
    now += 2_000;
    const edited = await store.update(
      aliceDeck.id,
      sampleDeckInput({ name: 'Baza Alicji v2', ownerId: 'user_alice' })
    );
    expect(edited?.submittedToAdminAt).toBe(submissionRecord!.submittedAt);
  });

  it('rejects invalid deck inputs with DeckValidationError', async () => {
    const dir = await makeTestDir('deck-validation');
    const store = new DeckStore(new LocalFileStorage(dir));

    await expect(store.create(sampleDeckInput({ name: '   ' }))).rejects.toThrow(DeckValidationError);
    await expect(store.create(sampleDeckInput({ categories: [] }))).rejects.toThrow(DeckValidationError);
    await expect(
      store.create(
        sampleDeckInput({
          categories: [{ name: '', emoji: '🚀', questions: sampleDeckInput().categories[0].questions }]
        })
      )
    ).rejects.toThrow(DeckValidationError);
    await expect(
      store.create(
        sampleDeckInput({
          categories: [{ name: 'Pusta', emoji: '🚀', questions: [] }]
        })
      )
    ).rejects.toThrow(DeckValidationError);
    await expect(
      store.create(
        sampleDeckInput({
          categories: [
            {
              name: 'Test',
              emoji: '🚀',
              questions: [{ question: '  ', options: ['A', 'B', 'C', 'D'], correctIndex: 0 }]
            }
          ]
        })
      )
    ).rejects.toThrow(DeckValidationError);
    await expect(
      store.create(
        sampleDeckInput({
          categories: [
            {
              name: 'Test',
              emoji: '🚀',
              questions: [{ question: 'Pytanie?', options: ['A', 'B', 'C'], correctIndex: 0 }]
            }
          ]
        })
      )
    ).rejects.toThrow(DeckValidationError);
    await expect(
      store.create(
        sampleDeckInput({
          categories: [
            {
              name: 'Test',
              emoji: '🚀',
              questions: [{ question: 'Pytanie?', options: ['A', ' ', 'C', 'D'], correctIndex: 0 }]
            }
          ]
        })
      )
    ).rejects.toThrow(DeckValidationError);
    await expect(
      store.create(
        sampleDeckInput({
          categories: [
            {
              name: 'Test',
              emoji: '🚀',
              questions: [{ question: 'Pytanie?', options: ['A', 'B', 'C', 'D'], correctIndex: 4 }]
            }
          ]
        })
      )
    ).rejects.toThrow(DeckValidationError);
  });
});

describe('GameEngine shared multi-player deck pool', () => {
  it('merges decks from multiple players with colliding category names, plays questions from both, toggles default bank, and restores snapshots', async () => {
    vi.useFakeTimers();
    const dir = await makeTestDir('engine-decks');
    const deckStore = new DeckStore(new LocalFileStorage(dir));

    const deckA = await deckStore.create(
      sampleDeckInput({
        name: 'Kino Alicji',
        ownerId: 'user_alice',
        categories: [
          {
            id: 'film',
            name: 'Film',
            emoji: '🎬',
            questions: [
              {
                id: 'q1',
                question: 'Kto wyreżyserował „Diunę” (2021)?',
                options: ['Christopher Nolan', 'Denis Villeneuve', 'Ridley Scott', 'James Cameron'],
                correctIndex: 1
              }
            ]
          }
        ]
      })
    );

    const deckB = await deckStore.create(
      sampleDeckInput({
        name: 'Kino Boba',
        ownerId: 'user_bob',
        categories: [
          {
            id: 'film',
            name: 'Film',
            emoji: '🍿',
            questions: [
              {
                id: 'q1',
                question: 'Jak nazywa się statek Hana Solo?',
                options: ['Enterprise', 'Sokół Millennium', 'Nostromo', 'Serenity'],
                correctIndex: 1
              }
            ]
          }
        ]
      })
    );

    let now = 1_700_000_000_000;
    let latestState: RoomStatePublic | null = null;
    const engine = new GameEngine(
      createDefaultStore(),
      {
        onStateChange: (_code, state) => {
          latestState = state;
        },
        buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
      },
      () => now
    );

    const initial = engine.createRoom('tv-socket');
    expect(initial.addedDecks).toEqual([]);
    expect(initial.includeDefaultBank).toBe(true);
    expect(initial.availableCategories.map((c) => c.id)).toEqual(['def-geo', 'def-hist']);

    // Cannot disable default bank when no custom decks are added
    expect(engine.setIncludeDefaultBank(initial.code, false)).toBeNull();

    engine.joinRoom(initial.code, 'p1-socket', 'p1', 'Alicja', 'wizard');
    engine.joinRoom(initial.code, 'p2-socket', 'p2', 'Bob', 'robot');
    expect(engine.canControlRoom(initial.code, 'tv-socket')).toBe(true);
    expect(engine.canControlRoom(initial.code, 'p1-socket')).toBe(true);
    expect(engine.canControlRoom(initial.code, 'p2-socket')).toBe(false);
    expect(engine.getPlayerBySocket(initial.code, 'p2-socket')?.id).toBe('p2');

    // Player 1 adds deckA, Player 2 adds deckB (both have category id "film" and name "Film")
    const afterA = engine.addDeckToRoom(initial.code, deckA, 'p1', 'Alicja');
    expect(afterA).not.toBeNull();
    // Deduplication by deck.id
    const afterADup = engine.addDeckToRoom(initial.code, deckA, 'p1', 'Alicja');
    expect(afterADup!.addedDecks).toHaveLength(1);

    const afterB = engine.addDeckToRoom(initial.code, deckB, 'p2', 'Bob');
    expect(afterB).not.toBeNull();
    expect(afterB!.addedDecks).toEqual([
      { id: deckA.id, name: 'Kino Alicji', addedByPlayerId: 'p1', addedByName: 'Alicja' },
      { id: deckB.id, name: 'Kino Boba', addedByPlayerId: 'p2', addedByName: 'Bob' }
    ]);

    const catIdA = `deck:${deckA.id}:film`;
    const catIdB = `deck:${deckB.id}:film`;
    expect(afterB!.availableCategories.map((c) => c.id)).toEqual([
      'def-geo',
      'def-hist',
      catIdA,
      catIdB
    ]);
    expect(afterB!.enabledCategoryIds).toEqual(['def-geo', 'def-hist', catIdA, catIdB]);

    // Permissions for removing decks: TV, Host (p1), and deck author (p2 for deckB)
    expect(engine.canRemoveDeck(initial.code, 'tv-socket', deckB.id)).toBe(true);
    expect(engine.canRemoveDeck(initial.code, 'p1-socket', deckB.id)).toBe(true);
    expect(engine.canRemoveDeck(initial.code, 'p2-socket', deckB.id)).toBe(true);
    expect(engine.canRemoveDeck(initial.code, 'p2-socket', deckA.id)).toBe(false);

    // Disable default bank -> only players' custom decks remain
    const customOnly = engine.setIncludeDefaultBank(initial.code, false);
    expect(customOnly).not.toBeNull();
    expect(customOnly!.includeDefaultBank).toBe(false);
    expect(customOnly!.availableCategories.map((c) => c.id)).toEqual([catIdA, catIdB]);
    expect(customOnly!.enabledCategoryIds).toEqual([catIdA, catIdB]);

    // Snapshot export & restore preserves addedDecks and includeDefaultBank
    const snapshots = engine.exportSnapshots();
    expect(snapshots[0].addedDecks).toEqual(afterB!.addedDecks);
    expect(snapshots[0].includeDefaultBank).toBe(false);

    const deckMap = new Map<string, CustomDeck>([
      [deckA.id, deckA],
      [deckB.id, deckB]
    ]);
    const restoredEngine = new GameEngine(createDefaultStore(), {
      onStateChange: () => {},
      buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
    });
    restoredEngine.restoreSnapshots(snapshots, (id) => deckMap.get(id) ?? null);
    const restoredState = restoredEngine.getRoomState(initial.code)!;
    expect(restoredState.includeDefaultBank).toBe(false);
    expect(restoredState.addedDecks).toEqual(afterB!.addedDecks);
    expect(restoredState.availableCategories.map((c) => c.id)).toEqual([catIdA, catIdB]);

    // If all custom decks are missing on restore, default bank is auto-re-enabled
    const fallbackEngine = new GameEngine(createDefaultStore(), {
      onStateChange: () => {},
      buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
    });
    fallbackEngine.restoreSnapshots(snapshots, () => null);
    const fallbackState = fallbackEngine.getRoomState(initial.code)!;
    expect(fallbackState.addedDecks).toEqual([]);
    expect(fallbackState.includeDefaultBank).toBe(true);
    expect(fallbackState.availableCategories.map((c) => c.id)).toEqual(['def-geo', 'def-hist']);

    // Play a 2-round game drawing questions from both colliding "Film" categories
    engine.setTotalRounds(initial.code, 2);
    expect(engine.startGame(initial.code).ok).toBe(true);
    expect(latestState!.phase).toBe('VOTING');
    expect(latestState!.votingOptions.map((c) => c.id).sort()).toEqual([catIdA, catIdB].sort());

    // Round 1: both vote for deckA's Film category (no power-up phase on round 1 of 2)
    expect(engine.submitVote(initial.code, 'p1', catIdA)).toBe(true);
    expect(engine.submitVote(initial.code, 'p2', catIdA)).toBe(true);
    expect(latestState!.phase).toBe('QUESTION');
    expect(latestState!.currentQuestion?.id).toBe(`deck:${deckA.id}:q1`);
    expect(latestState!.currentQuestion?.question).toContain('Diunę');

    // Cannot mutate decks mid-game
    expect(engine.addDeckToRoom(initial.code, deckA, 'p1', 'Alicja')).toBeNull();
    expect(engine.removeDeckFromRoom(initial.code, deckA.id)).toBeNull();
    expect(engine.setIncludeDefaultBank(initial.code, true)).toBeNull();

    now += 1_000;
    expect(engine.submitAnswer(initial.code, 'p1', 1)).toBe(true);
    expect(engine.submitAnswer(initial.code, 'p2', 1)).toBe(true);
    expect(latestState!.phase).toBe('REVEAL');

    vi.advanceTimersByTime(5_500);
    expect(latestState!.phase).toBe('LEADERBOARD');

    // Round 2: lastCategoryId excludes catIdA, so catIdB is auto-selected -> POWERUP_SELECT -> QUESTION
    vi.advanceTimersByTime(5_500);
    expect(latestState!.round).toBe(2);
    expect(latestState!.phase).toBe('POWERUP_SELECT');
    expect(engine.submitPowerUpTarget(initial.code, 'p1', 'p2')).toBe(true);
    expect(engine.submitPowerUpTarget(initial.code, 'p2', 'p1')).toBe(true);
    expect(latestState!.phase).toBe('QUESTION');
    expect(latestState!.currentQuestion?.id).toBe(`deck:${deckB.id}:q1`);
    expect(latestState!.currentQuestion?.question).toContain('Hana Solo');

    now += 1_000;
    expect(engine.submitAnswer(initial.code, 'p1', 1)).toBe(true);
    expect(engine.submitAnswer(initial.code, 'p2', 0)).toBe(true);
    vi.advanceTimersByTime(5_500);
    expect(latestState!.phase).toBe('PODIUM');

    // Removing decks in PODIUM: removing deckA keeps deckB and includeDefaultBank=false
    const afterRemoveA = engine.removeDeckFromRoom(initial.code, deckA.id);
    expect(afterRemoveA).not.toBeNull();
    expect(afterRemoveA!.addedDecks.map((d) => d.id)).toEqual([deckB.id]);
    expect(afterRemoveA!.includeDefaultBank).toBe(false);
    expect(afterRemoveA!.availableCategories.map((c) => c.id)).toEqual([catIdB]);

    // Removing the last custom deck auto-re-enables includeDefaultBank=true
    const afterRemoveB = engine.removeDeckFromRoom(initial.code, deckB.id);
    expect(afterRemoveB).not.toBeNull();
    expect(afterRemoveB!.addedDecks).toEqual([]);
    expect(afterRemoveB!.includeDefaultBank).toBe(true);
    expect(afterRemoveB!.availableCategories.map((c) => c.id)).toEqual(['def-geo', 'def-hist']);
    expect(afterRemoveB!.enabledCategoryIds).toEqual(['def-geo', 'def-hist']);
  });

  it('recognizes the TV socket and allows TV to add and manage decks', async () => {
    const dir = await makeTestDir('engine-tv-deck');
    const deckStore = new DeckStore(new LocalFileStorage(dir));
    const tvDeck = await deckStore.create(
      {
        name: 'Quiz z TV',
        categories: [
          {
            id: 'tv-cat',
            name: 'Telewizja',
            emoji: '📺',
            questions: [
              {
                id: 'q1',
                question: 'Przykładowe pytanie z TV?',
                options: ['A', 'B', 'C', 'D'],
                correctIndex: 0
              }
            ]
          }
        ]
      },
      'user_tv'
    );

    const engine = new GameEngine(createDefaultStore(), {
      onStateChange: () => {},
      buildJoinUrl: (code) => `http://localhost:5173/join?room=${code}`
    });

    const room = engine.createRoom('tv-socket');
    engine.joinRoom(room.code, 'p1-socket', 'p1', 'Host', 'fox');
    engine.joinRoom(room.code, 'p2-socket', 'p2', 'Gość', 'panda');

    expect(engine.isTvSocket(room.code, 'tv-socket')).toBe(true);
    expect(engine.isTvSocket(room.code, 'p1-socket')).toBe(false);
    expect(engine.isTvSocket('UNKNOWN', 'tv-socket')).toBe(false);

    const afterTvAdd = engine.addDeckToRoom(room.code, tvDeck, 'tv', 'TV');
    expect(afterTvAdd).not.toBeNull();
    expect(afterTvAdd!.addedDecks).toEqual([
      { id: tvDeck.id, name: 'Quiz z TV', addedByPlayerId: 'tv', addedByName: 'TV' }
    ]);
    expect(afterTvAdd!.enabledCategoryIds).toContain(`deck:${tvDeck.id}:tv-cat`);

    // TV and Host can remove a TV-added deck; non-host players cannot
    expect(engine.canRemoveDeck(room.code, 'tv-socket', tvDeck.id)).toBe(true);
    expect(engine.canRemoveDeck(room.code, 'p1-socket', tvDeck.id)).toBe(true);
    expect(engine.canRemoveDeck(room.code, 'p2-socket', tvDeck.id)).toBe(false);
  });
});
