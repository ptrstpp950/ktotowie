import { randomUUID } from 'node:crypto';
import type {
  CategoryOption,
  CustomDeck,
  GamePhase,
  PlayerPublic,
  PowerUpType,
  QuestionItem,
  RoomDeckRef,
  RoomStatePublic
} from '../shared/types.js';
import { AVATARS } from '../shared/types.js';
import { QuestionStore } from './questionStore.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const POWERUP_TYPES: PowerUpType[] = ['freeze', 'slime', 'bomb'];

export const PHASE_DURATIONS_MS = {
  VOTING: 12_000,
  POWERUP_SELECT: 10_000,
  QUESTION: 20_000,
  REVEAL: 5_000,
  LEADERBOARD: 5_000
} as const;

interface PlayerInternal {
  id: string;
  socketId: string | null;
  name: string;
  avatarId: string;
  score: number;
  streak: number;
  connected: boolean;
  isHost: boolean;
  votedCategoryId: string | null;
  assignedPowerUp: PowerUpType | null;
  powerUpTargetId: string | null;
  incomingPowerUps: { type: PowerUpType; fromPlayerId: string; fromName: string }[];
  answerIndex: number | null;
  answerTimeMs: number | null;
  lastRoundDelta: number;
  lastAnswerCorrect: boolean | null;
}

interface RoomInternal {
  code: string;
  hostSocketId: string | null;
  phase: GamePhase;
  round: number;
  totalRounds: number;
  phaseStartedAt: number | null;
  phaseEndsAt: number | null;
  phaseDurationMs: number;
  players: Map<string, PlayerInternal>;
  enabledCategoryIds: Set<string>;
  votingCategories: { id: string; name: string; emoji: string }[];
  selectedCategoryId: string | null;
  selectedCategoryName: string | null;
  lastCategoryId: string | null;
  currentQuestion: QuestionItem | null;
  statisticsGameId: string | null;
  usedQuestionIds: Set<string>;
  questionStore: QuestionStore;
  includeDefaultBank: boolean;
  addedDecks: { meta: RoomDeckRef; deck: CustomDeck }[];
  timer: ReturnType<typeof setTimeout> | null;
  createdAt: number;
  updatedAt: number;
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  avatarId: string;
  score: number;
  streak: number;
  isHost: boolean;
  votedCategoryId: string | null;
  assignedPowerUp: PowerUpType | null;
  powerUpTargetId: string | null;
  incomingPowerUps: { type: PowerUpType; fromPlayerId: string; fromName: string }[];
  answerIndex: number | null;
  answerTimeMs: number | null;
  lastRoundDelta: number;
  lastAnswerCorrect: boolean | null;
}

export interface RoomSnapshot {
  code: string;
  phase: GamePhase;
  round: number;
  totalRounds: number;
  players: PlayerSnapshot[];
  enabledCategoryIds: string[];
  usedQuestionIds: string[];
  lastCategoryId: string | null;
  selectedCategoryId: string | null;
  selectedCategoryName: string | null;
  votingCategories: { id: string; name: string; emoji: string }[];
  currentQuestion: QuestionItem | null;
  statisticsGameId?: string | null;
  addedDecks?: RoomDeckRef[];
  includeDefaultBank?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EngineCallbacks {
  onStateChange: (roomCode: string, state: RoomStatePublic) => void;
  buildJoinUrl: (roomCode: string) => string;
  onRoomPersist?: (snapshot: RoomSnapshot) => void;
  onGameStarted?: (id: string, timestamp: number, playerCount: number) => void;
  onCategoryPlayed?: (id: string, round: number, categoryId: string) => void;
  onGameCompleted?: (id: string, timestamp: number) => void;
}

export class GameEngine {
  private rooms = new Map<string, RoomInternal>();
  private socketToPlayer = new Map<string, { roomCode: string; playerId: string }>();
  private socketToTvRoom = new Map<string, string>();
  private questionStore: QuestionStore;
  private callbacks: EngineCallbacks;
  private now: () => number;

  constructor(
    questionStore: QuestionStore,
    callbacks: EngineCallbacks,
    now: () => number = () => Date.now()
  ) {
    this.questionStore = questionStore;
    this.callbacks = callbacks;
    this.now = now;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Could not generate unique room code');
  }

  createRoom(tvSocketId: string): RoomStatePublic {
    const code = this.generateRoomCode();
    const timestamp = this.now();
    const room: RoomInternal = {
      code,
      hostSocketId: tvSocketId,
      phase: 'LOBBY',
      round: 0,
      totalRounds: 3,
      phaseStartedAt: null,
      phaseEndsAt: null,
      phaseDurationMs: 0,
      players: new Map(),
      enabledCategoryIds: new Set(this.questionStore.getCategories().map((c) => c.id)),
      votingCategories: [],
      selectedCategoryId: null,
      selectedCategoryName: null,
      lastCategoryId: null,
      currentQuestion: null,
      statisticsGameId: null,
      usedQuestionIds: new Set(),
      questionStore: QuestionStore.compose(this.questionStore, []),
      includeDefaultBank: true,
      addedDecks: [],
      timer: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.rooms.set(code, room);
    this.socketToTvRoom.set(tvSocketId, code);
    this.persistRoom(room);
    return this.getPublicState(room);
  }

  exportSnapshots(): RoomSnapshot[] {
    return [...this.rooms.values()].map((room) => this.toSnapshot(room));
  }

  restoreSnapshots(
    snapshots: RoomSnapshot[],
    resolveDeck?: (deckId: string) => CustomDeck | null
  ): void {
    for (const snapshot of snapshots) {
      const code = snapshot.code.trim().toUpperCase();
      if (!code) continue;

      const existing = this.rooms.get(code);
      if (existing) {
        this.clearTimer(existing);
      }

      const restoredAddedDecks: { meta: RoomDeckRef; deck: CustomDeck }[] = [];
      const seenDeckIds = new Set<string>();
      for (const ref of snapshot.addedDecks ?? []) {
        if (!ref?.id || seenDeckIds.has(ref.id)) continue;
        const deck = resolveDeck ? resolveDeck(ref.id) : null;
        if (deck) {
          seenDeckIds.add(ref.id);
          restoredAddedDecks.push({
            meta: {
              id: deck.id,
              name: deck.name,
              addedByPlayerId: ref.addedByPlayerId,
              addedByName: ref.addedByName
            },
            deck
          });
        }
      }

      let includeDefaultBank = snapshot.includeDefaultBank ?? true;
      if (!includeDefaultBank && restoredAddedDecks.length === 0) {
        includeDefaultBank = true;
      }

      let roomQuestionStore = QuestionStore.compose(
        includeDefaultBank ? this.questionStore : null,
        restoredAddedDecks.map((d) => d.deck)
      );
      if (roomQuestionStore.getCategories().length === 0) {
        includeDefaultBank = true;
        roomQuestionStore = QuestionStore.compose(
          this.questionStore,
          restoredAddedDecks.map((d) => d.deck)
        );
      }

      const validCategoryIds = new Set(roomQuestionStore.getCategories().map((c) => c.id));
      const filteredCategories = snapshot.enabledCategoryIds.filter((id) => validCategoryIds.has(id));
      const enabledCategoryIds = new Set(
        filteredCategories.length > 0 ? filteredCategories : [...validCategoryIds]
      );

      const players = new Map<string, PlayerInternal>();
      for (const p of snapshot.players) {
        players.set(p.id, {
          id: p.id,
          socketId: null,
          name: p.name,
          avatarId: p.avatarId,
          score: p.score,
          streak: p.streak,
          connected: false,
          isHost: p.isHost,
          votedCategoryId: p.votedCategoryId,
          assignedPowerUp: p.assignedPowerUp,
          powerUpTargetId: p.powerUpTargetId,
          incomingPowerUps: p.incomingPowerUps.map((item) => ({ ...item })),
          answerIndex: p.answerIndex,
          answerTimeMs: p.answerTimeMs,
          lastRoundDelta: p.lastRoundDelta,
          lastAnswerCorrect: p.lastAnswerCorrect
        });
      }

      const room: RoomInternal = {
        code,
        hostSocketId: null,
        phase: snapshot.phase,
        round: snapshot.round,
        totalRounds: snapshot.totalRounds,
        phaseStartedAt: null,
        phaseEndsAt: null,
        phaseDurationMs: 0,
        players,
        enabledCategoryIds,
        votingCategories: snapshot.votingCategories.map((c) => ({ ...c })),
        selectedCategoryId: snapshot.selectedCategoryId,
        selectedCategoryName: snapshot.selectedCategoryName,
        lastCategoryId: snapshot.lastCategoryId,
        currentQuestion: snapshot.currentQuestion
          ? {
              ...snapshot.currentQuestion,
              options: [...snapshot.currentQuestion.options] as [string, string, string, string]
            }
          : null,
        statisticsGameId: snapshot.statisticsGameId ?? null,
        usedQuestionIds: new Set(snapshot.usedQuestionIds),
        questionStore: roomQuestionStore,
        includeDefaultBank,
        addedDecks: restoredAddedDecks,
        timer: null,
        createdAt: snapshot.createdAt,
        updatedAt: snapshot.updatedAt
      };

      this.rooms.set(code, room);
      this.resumeRestoredPhaseTimer(room);
    }
  }

  attachTv(roomCode: string, tvSocketId: string): RoomStatePublic | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return null;
    room.hostSocketId = tvSocketId;
    this.socketToTvRoom.set(tvSocketId, room.code);
    return this.getPublicState(room);
  }

  getRoomState(roomCode: string): RoomStatePublic | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return null;
    return this.getPublicState(room);
  }

  joinRoom(
    roomCode: string,
    socketId: string,
    playerId: string,
    name: string,
    avatarId: string
  ): { ok: true; state: RoomStatePublic; playerId: string } | { ok: false; error: string } {
    const normalizedCode = roomCode.trim().toUpperCase();
    const room = this.rooms.get(normalizedCode);
    if (!room) {
      return { ok: false, error: 'Nie znaleziono pokoju o takim kodzie.' };
    }

    const trimmedName = name.trim().slice(0, 18);
    if (!trimmedName) {
      return { ok: false, error: 'Podaj swój nick.' };
    }

    const validAvatar = AVATARS.some((a) => a.id === avatarId) ? avatarId : AVATARS[0].id;
    const existing = room.players.get(playerId);

    if (existing) {
      existing.socketId = socketId;
      existing.connected = true;
      existing.name = trimmedName;
      existing.avatarId = validAvatar;
      this.socketToPlayer.set(socketId, { roomCode: room.code, playerId });
      const state = this.getPublicState(room);
      this.callbacks.onStateChange(room.code, state);
      this.persistRoom(room);
      return { ok: true, state, playerId };
    }

    if (room.phase !== 'LOBBY') {
      return { ok: false, error: 'Gra już trwa. Poczekaj na następną rozgrywkę.' };
    }

    if (room.players.size >= 8) {
      return { ok: false, error: 'Pokój jest pełny (maks. 8 graczy).' };
    }

    const isHost = room.players.size === 0;
    const player: PlayerInternal = {
      id: playerId,
      socketId,
      name: trimmedName,
      avatarId: validAvatar,
      score: 0,
      streak: 0,
      connected: true,
      isHost,
      votedCategoryId: null,
      assignedPowerUp: null,
      powerUpTargetId: null,
      incomingPowerUps: [],
      answerIndex: null,
      answerTimeMs: null,
      lastRoundDelta: 0,
      lastAnswerCorrect: null
    };

    room.players.set(playerId, player);
    this.socketToPlayer.set(socketId, { roomCode: room.code, playerId });
    const state = this.getPublicState(room);
    this.callbacks.onStateChange(room.code, state);
    this.persistRoom(room);
    return { ok: true, state, playerId };
  }

  handleDisconnect(socketId: string): void {
    const playerRef = this.socketToPlayer.get(socketId);
    if (playerRef) {
      this.socketToPlayer.delete(socketId);
      const room = this.rooms.get(playerRef.roomCode);
      const player = room?.players.get(playerRef.playerId);
      if (room && player && player.socketId === socketId) {
        player.connected = false;
        player.socketId = null;
        this.callbacks.onStateChange(room.code, this.getPublicState(room));
      }
    }

    const tvRoom = this.socketToTvRoom.get(socketId);
    if (tvRoom) {
      this.socketToTvRoom.delete(socketId);
      const room = this.rooms.get(tvRoom);
      if (room && room.hostSocketId === socketId) {
        room.hostSocketId = null;
      }
    }
  }

  setTotalRounds(roomCode: string, totalRounds: number): RoomStatePublic | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room || (room.phase !== 'LOBBY' && room.phase !== 'PODIUM')) return null;
    room.totalRounds = Math.max(1, Math.min(10, Math.floor(totalRounds)));
    const state = this.getPublicState(room);
    this.callbacks.onStateChange(room.code, state);
    this.persistRoom(room);
    return state;
  }

  private getRoomQuestionStore(room: RoomInternal): QuestionStore {
    return room.questionStore;
  }

  private rebuildRoomQuestionStore(room: RoomInternal): void {
    room.questionStore = QuestionStore.compose(
      room.includeDefaultBank ? this.questionStore : null,
      room.addedDecks.map((d) => d.deck)
    );
  }

  canControlRoom(roomCode: string, socketId: string): boolean {
    const room = this.rooms.get(roomCode.trim().toUpperCase());
    if (!room) return false;
    if (room.hostSocketId === socketId) return true;
    for (const player of room.players.values()) {
      if (player.isHost && player.socketId === socketId) {
        return true;
      }
    }
    return false;
  }

  getPlayerBySocket(
    roomCode: string,
    socketId: string
  ): { id: string; name: string; isHost: boolean } | null {
    const room = this.rooms.get(roomCode.trim().toUpperCase());
    if (!room) return null;
    for (const player of room.players.values()) {
      if (player.socketId === socketId) {
        return { id: player.id, name: player.name, isHost: player.isHost };
      }
    }
    return null;
  }

  canRemoveDeck(roomCode: string, socketId: string, deckId: string): boolean {
    const room = this.rooms.get(roomCode.trim().toUpperCase());
    if (!room) return false;
    if (this.canControlRoom(room.code, socketId)) return true;
    const entry = room.addedDecks.find((d) => d.meta.id === deckId);
    if (!entry) return false;
    const caller = this.getPlayerBySocket(room.code, socketId);
    return Boolean(caller && caller.id === entry.meta.addedByPlayerId);
  }

  addDeckToRoom(
    code: string,
    deck: CustomDeck,
    addedByPlayerId: string,
    addedByName: string
  ): RoomStatePublic | null {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room || (room.phase !== 'LOBBY' && room.phase !== 'PODIUM')) return null;

    if (room.addedDecks.some((d) => d.meta.id === deck.id)) {
      return this.getPublicState(room);
    }

    room.addedDecks.push({
      meta: {
        id: deck.id,
        name: deck.name,
        addedByPlayerId,
        addedByName
      },
      deck
    });
    this.rebuildRoomQuestionStore(room);

    for (const cat of deck.categories) {
      room.enabledCategoryIds.add(`deck:${deck.id}:${cat.id}`);
    }

    const state = this.getPublicState(room);
    this.callbacks.onStateChange(room.code, state);
    this.persistRoom(room);
    return state;
  }

  removeDeckFromRoom(code: string, deckId: string): RoomStatePublic | null {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room || (room.phase !== 'LOBBY' && room.phase !== 'PODIUM')) return null;

    const index = room.addedDecks.findIndex((d) => d.meta.id === deckId);
    if (index === -1) {
      return this.getPublicState(room);
    }

    room.addedDecks.splice(index, 1);

    if (!room.includeDefaultBank && room.addedDecks.length === 0) {
      room.includeDefaultBank = true;
    }

    this.rebuildRoomQuestionStore(room);

    if (room.questionStore.getCategories().length === 0 && !room.includeDefaultBank) {
      room.includeDefaultBank = true;
      this.rebuildRoomQuestionStore(room);
    }

    const validIds = new Set(room.questionStore.getCategories().map((c) => c.id));
    for (const id of [...room.enabledCategoryIds]) {
      if (!validIds.has(id)) {
        room.enabledCategoryIds.delete(id);
      }
    }
    if (room.enabledCategoryIds.size === 0) {
      for (const id of validIds) {
        room.enabledCategoryIds.add(id);
      }
    }
    if (room.lastCategoryId && !validIds.has(room.lastCategoryId)) {
      room.lastCategoryId = null;
    }

    const state = this.getPublicState(room);
    this.callbacks.onStateChange(room.code, state);
    this.persistRoom(room);
    return state;
  }

  setIncludeDefaultBank(code: string, include: boolean): RoomStatePublic | null {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room || (room.phase !== 'LOBBY' && room.phase !== 'PODIUM')) return null;

    if (!include && room.addedDecks.length === 0) {
      return null;
    }

    if (room.includeDefaultBank === include) {
      return this.getPublicState(room);
    }

    room.includeDefaultBank = include;
    this.rebuildRoomQuestionStore(room);

    const defaultCategoryIds = this.questionStore.getCategories().map((c) => c.id);
    if (include) {
      for (const id of defaultCategoryIds) {
        room.enabledCategoryIds.add(id);
      }
    } else {
      for (const id of defaultCategoryIds) {
        room.enabledCategoryIds.delete(id);
      }
    }

    const validIds = new Set(room.questionStore.getCategories().map((c) => c.id));
    for (const id of [...room.enabledCategoryIds]) {
      if (!validIds.has(id)) {
        room.enabledCategoryIds.delete(id);
      }
    }
    if (room.enabledCategoryIds.size === 0) {
      for (const id of validIds) {
        room.enabledCategoryIds.add(id);
      }
    }
    if (room.lastCategoryId && !validIds.has(room.lastCategoryId)) {
      room.lastCategoryId = null;
    }

    const state = this.getPublicState(room);
    this.callbacks.onStateChange(room.code, state);
    this.persistRoom(room);
    return state;
  }

  setEnabledCategories(roomCode: string, categoryIds: string[]): RoomStatePublic | null {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room || (room.phase !== 'LOBBY' && room.phase !== 'PODIUM')) return null;
    const validIds = new Set(this.getRoomQuestionStore(room).getCategories().map((c) => c.id));
    const filtered = categoryIds.filter((id) => validIds.has(id));
    if (filtered.length === 0) return null;
    room.enabledCategoryIds = new Set(filtered);
    const state = this.getPublicState(room);
    this.callbacks.onStateChange(room.code, state);
    this.persistRoom(room);
    return state;
  }

  startGame(roomCode: string): { ok: boolean; error?: string } {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return { ok: false, error: 'Pokój nie istnieje.' };
    if (room.players.size === 0) {
      return { ok: false, error: 'Potrzebny jest co najmniej 1 gracz.' };
    }

    room.statisticsGameId = randomUUID();
    this.callbacks.onGameStarted?.(room.statisticsGameId, this.now(), room.players.size);
    room.round = 0;
    room.lastCategoryId = null;
    room.usedQuestionIds.clear();
    for (const p of room.players.values()) {
      p.score = 0;
      p.streak = 0;
      p.lastRoundDelta = 0;
      p.lastAnswerCorrect = null;
    }

    this.startNextRound(room);
    return { ok: true };
  }

  restartToLobby(roomCode: string): void {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room) return;
    this.clearTimer(room);
    room.phase = 'LOBBY';
    room.round = 0;
    room.phaseStartedAt = null;
    room.phaseEndsAt = null;
    room.phaseDurationMs = 0;
    room.votingCategories = [];
    room.selectedCategoryId = null;
    room.selectedCategoryName = null;
    room.lastCategoryId = null;
    room.currentQuestion = null;
    room.statisticsGameId = null;
    room.usedQuestionIds.clear();
    for (const p of room.players.values()) {
      p.score = 0;
      p.streak = 0;
      p.votedCategoryId = null;
      p.assignedPowerUp = null;
      p.powerUpTargetId = null;
      p.incomingPowerUps = [];
      p.answerIndex = null;
      p.answerTimeMs = null;
      p.lastRoundDelta = 0;
      p.lastAnswerCorrect = null;
    }
    this.callbacks.onStateChange(room.code, this.getPublicState(room));
    this.persistRoom(room);
  }

  submitVote(roomCode: string, playerId: string, categoryId: string): boolean {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room || room.phase !== 'VOTING') return false;
    const player = room.players.get(playerId);
    if (!player) return false;
    if (!room.votingCategories.some((c) => c.id === categoryId)) return false;

    player.votedCategoryId = categoryId;
    this.callbacks.onStateChange(room.code, this.getPublicState(room));

    if (this.allConnectedPlayersSatisfy(room, (p) => p.votedCategoryId !== null)) {
      this.finishVoting(room);
    }
    return true;
  }

  submitPowerUpTarget(roomCode: string, playerId: string, targetPlayerId: string): boolean {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room || room.phase !== 'POWERUP_SELECT') return false;
    const player = room.players.get(playerId);
    const target = room.players.get(targetPlayerId);
    if (!player || !target || player.id === target.id || !player.assignedPowerUp) {
      return false;
    }

    player.powerUpTargetId = target.id;
    this.callbacks.onStateChange(room.code, this.getPublicState(room));

    if (this.allConnectedPlayersSatisfy(room, (p) => p.powerUpTargetId !== null)) {
      this.finishPowerUpSelection(room);
    }
    return true;
  }

  submitAnswer(roomCode: string, playerId: string, answerIndex: number): boolean {
    const room = this.rooms.get(roomCode.toUpperCase());
    if (!room || room.phase !== 'QUESTION' || room.phaseStartedAt === null) return false;
    const player = room.players.get(playerId);
    if (!player || player.answerIndex !== null) return false;
    if (answerIndex < 0 || answerIndex > 3) return false;

    player.answerIndex = answerIndex;
    player.answerTimeMs = Math.max(0, this.now() - room.phaseStartedAt);
    this.callbacks.onStateChange(room.code, this.getPublicState(room));

    if (this.allConnectedPlayersSatisfy(room, (p) => p.answerIndex !== null)) {
      this.finishQuestion(room);
    }
    return true;
  }

  private startNextRound(room: RoomInternal): void {
    room.round += 1;
    room.selectedCategoryId = null;
    room.selectedCategoryName = null;
    room.currentQuestion = null;

    for (const p of room.players.values()) {
      p.votedCategoryId = null;
      p.assignedPowerUp = null;
      p.powerUpTargetId = null;
      p.incomingPowerUps = [];
      p.answerIndex = null;
      p.answerTimeMs = null;
      p.lastRoundDelta = 0;
      p.lastAnswerCorrect = null;
    }

    room.votingCategories = this.getRoomQuestionStore(room)
      .pickVotingCategories(3, room.lastCategoryId, [...room.enabledCategoryIds])
      .map((c) => ({
        id: c.id,
        name: c.name,
        emoji: c.emoji
      }));

    if (room.votingCategories.length === 1) {
      const onlyCat = room.votingCategories[0];
      room.selectedCategoryId = onlyCat.id;
      room.selectedCategoryName = onlyCat.name;
      room.lastCategoryId = onlyCat.id;
      if (room.players.size >= 2) {
        for (const p of room.players.values()) {
          p.assignedPowerUp = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
          p.powerUpTargetId = null;
        }
        this.enterPhase(room, 'POWERUP_SELECT', PHASE_DURATIONS_MS.POWERUP_SELECT, () => {
          this.finishPowerUpSelection(room);
        });
      } else {
        this.startQuestion(room);
      }
      return;
    }

    this.enterPhase(room, 'VOTING', PHASE_DURATIONS_MS.VOTING, () => {
      this.finishVoting(room);
    });
  }

  private finishVoting(room: RoomInternal): void {
    if (room.phase !== 'VOTING') return;
    this.clearTimer(room);

    const tally = new Map<string, number>();
    for (const c of room.votingCategories) tally.set(c.id, 0);
    for (const p of room.players.values()) {
      if (p.votedCategoryId && tally.has(p.votedCategoryId)) {
        tally.set(p.votedCategoryId, (tally.get(p.votedCategoryId) ?? 0) + 1);
      }
    }

    let maxVotes = -1;
    let leaders: string[] = [];
    for (const [catId, count] of tally.entries()) {
      if (count > maxVotes) {
        maxVotes = count;
        leaders = [catId];
      } else if (count === maxVotes) {
        leaders.push(catId);
      }
    }

    const winnerId = leaders[Math.floor(Math.random() * leaders.length)] ?? room.votingCategories[0]?.id;
    const winnerCat = room.votingCategories.find((c) => c.id === winnerId) ?? room.votingCategories[0];
    room.selectedCategoryId = winnerCat.id;
    room.selectedCategoryName = winnerCat.name;
    room.lastCategoryId = winnerCat.id;

    // Power-ups require at least 2 players to target an opponent
    if (room.players.size >= 2) {
      for (const p of room.players.values()) {
        p.assignedPowerUp = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
        p.powerUpTargetId = null;
      }
      this.enterPhase(room, 'POWERUP_SELECT', PHASE_DURATIONS_MS.POWERUP_SELECT, () => {
        this.finishPowerUpSelection(room);
      });
    } else {
      this.startQuestion(room);
    }
  }

  private finishPowerUpSelection(room: RoomInternal): void {
    if (room.phase !== 'POWERUP_SELECT') return;
    this.clearTimer(room);

    for (const p of room.players.values()) {
      p.incomingPowerUps = [];
    }

    for (const attacker of room.players.values()) {
      if (attacker.assignedPowerUp && attacker.powerUpTargetId) {
        const victim = room.players.get(attacker.powerUpTargetId);
        if (victim && victim.id !== attacker.id) {
          victim.incomingPowerUps.push({
            type: attacker.assignedPowerUp,
            fromPlayerId: attacker.id,
            fromName: attacker.name
          });
        }
      }
    }

    this.startQuestion(room);
  }

  private startQuestion(room: RoomInternal): void {
    const categoryId = room.selectedCategoryId ?? room.votingCategories[0]?.id ?? '';
    const question = this.getRoomQuestionStore(room).pickQuestion(categoryId, room.usedQuestionIds);
    if (!question) {
      this.enterPhase(room, 'PODIUM', 0, null);
      return;
    }

    room.currentQuestion = question;
    if (room.statisticsGameId) {
      this.callbacks.onCategoryPlayed?.(room.statisticsGameId, room.round, categoryId);
    }
    for (const p of room.players.values()) {
      p.answerIndex = null;
      p.answerTimeMs = null;
    }

    this.enterPhase(room, 'QUESTION', PHASE_DURATIONS_MS.QUESTION, () => {
      this.finishQuestion(room);
    });
  }

  private finishQuestion(room: RoomInternal): void {
    if (room.phase !== 'QUESTION' || !room.currentQuestion) return;
    this.clearTimer(room);

    const correctIdx = room.currentQuestion.correctIndex;
    const duration = PHASE_DURATIONS_MS.QUESTION;

    for (const p of room.players.values()) {
      const isCorrect = p.answerIndex === correctIdx;
      p.lastAnswerCorrect = isCorrect;
      if (isCorrect) {
        const elapsed = Math.min(duration, p.answerTimeMs ?? duration);
        const speedRatio = Math.max(0, 1 - elapsed / duration);
        const speedBonus = Math.round(speedRatio * 500);
        const streakBonus = p.streak * 100;
        const points = 500 + speedBonus + streakBonus;
        p.score += points;
        p.streak += 1;
        p.lastRoundDelta = points;
      } else {
        p.streak = 0;
        p.lastRoundDelta = 0;
      }
    }

    this.enterPhase(room, 'REVEAL', PHASE_DURATIONS_MS.REVEAL, () => {
      this.finishReveal(room);
    });
  }

  private finishReveal(room: RoomInternal): void {
    if (room.phase !== 'REVEAL') return;
    this.clearTimer(room);

    if (room.round >= room.totalRounds) {
      if (room.statisticsGameId) {
        this.callbacks.onGameCompleted?.(room.statisticsGameId, this.now());
      }
      this.enterPhase(room, 'PODIUM', 0, null);
    } else {
      this.enterPhase(room, 'LEADERBOARD', PHASE_DURATIONS_MS.LEADERBOARD, () => {
        this.startNextRound(room);
      });
    }
  }

  private enterPhase(
    room: RoomInternal,
    phase: GamePhase,
    durationMs: number,
    onTimeout: (() => void) | null
  ): void {
    this.clearTimer(room);
    room.phase = phase;
    this.schedulePhaseTimer(room, durationMs, onTimeout);
    this.callbacks.onStateChange(room.code, this.getPublicState(room));
    this.persistRoom(room);
  }

  private schedulePhaseTimer(
    room: RoomInternal,
    durationMs: number,
    onTimeout: (() => void) | null
  ): void {
    this.clearTimer(room);
    room.phaseDurationMs = durationMs;
    if (durationMs > 0) {
      const start = this.now();
      room.phaseStartedAt = start;
      room.phaseEndsAt = start + durationMs;
      if (onTimeout) {
        room.timer = setTimeout(onTimeout, durationMs);
      }
    } else {
      room.phaseStartedAt = null;
      room.phaseEndsAt = null;
    }
  }

  private resumeRestoredPhaseTimer(room: RoomInternal): void {
    switch (room.phase) {
      case 'VOTING':
        this.schedulePhaseTimer(room, PHASE_DURATIONS_MS.VOTING, () => {
          this.finishVoting(room);
        });
        break;
      case 'POWERUP_SELECT':
        this.schedulePhaseTimer(room, PHASE_DURATIONS_MS.POWERUP_SELECT, () => {
          this.finishPowerUpSelection(room);
        });
        break;
      case 'QUESTION':
        if (room.currentQuestion) {
          this.schedulePhaseTimer(room, PHASE_DURATIONS_MS.QUESTION, () => {
            this.finishQuestion(room);
          });
        } else {
          this.startQuestion(room);
        }
        break;
      case 'REVEAL':
        this.schedulePhaseTimer(room, PHASE_DURATIONS_MS.REVEAL, () => {
          this.finishReveal(room);
        });
        break;
      case 'LEADERBOARD':
        this.schedulePhaseTimer(room, PHASE_DURATIONS_MS.LEADERBOARD, () => {
          this.startNextRound(room);
        });
        break;
      case 'LOBBY':
      case 'PODIUM':
        this.schedulePhaseTimer(room, 0, null);
        break;
    }
  }

  private persistRoom(room: RoomInternal): void {
    room.updatedAt = this.now();
    this.callbacks.onRoomPersist?.(this.toSnapshot(room));
  }

  private toSnapshot(room: RoomInternal): RoomSnapshot {
    const players: PlayerSnapshot[] = [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      avatarId: p.avatarId,
      score: p.score,
      streak: p.streak,
      isHost: p.isHost,
      votedCategoryId: p.votedCategoryId,
      assignedPowerUp: p.assignedPowerUp,
      powerUpTargetId: p.powerUpTargetId,
      incomingPowerUps: p.incomingPowerUps.map((item) => ({ ...item })),
      answerIndex: p.answerIndex,
      answerTimeMs: p.answerTimeMs,
      lastRoundDelta: p.lastRoundDelta,
      lastAnswerCorrect: p.lastAnswerCorrect
    }));

    return {
      code: room.code,
      phase: room.phase,
      round: room.round,
      totalRounds: room.totalRounds,
      players,
      enabledCategoryIds: [...room.enabledCategoryIds],
      usedQuestionIds: [...room.usedQuestionIds],
      lastCategoryId: room.lastCategoryId,
      selectedCategoryId: room.selectedCategoryId,
      selectedCategoryName: room.selectedCategoryName,
      votingCategories: room.votingCategories.map((c) => ({ ...c })),
      currentQuestion: room.currentQuestion
        ? {
            ...room.currentQuestion,
            options: [...room.currentQuestion.options] as [string, string, string, string]
          }
        : null,
      statisticsGameId: room.statisticsGameId,
      addedDecks: room.addedDecks.map((d) => ({ ...d.meta })),
      includeDefaultBank: room.includeDefaultBank,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt
    };
  }

  private clearTimer(room: RoomInternal): void {
    if (room.timer) {
      clearTimeout(room.timer);
      room.timer = null;
    }
  }

  private allConnectedPlayersSatisfy(
    room: RoomInternal,
    predicate: (player: PlayerInternal) => boolean
  ): boolean {
    const connected = [...room.players.values()].filter((p) => p.connected);
    if (connected.length === 0) return false;
    return connected.every(predicate);
  }

  private getPublicState(room: RoomInternal): RoomStatePublic {
    const voteCounts = new Map<string, number>();
    for (const p of room.players.values()) {
      if (p.votedCategoryId) {
        voteCounts.set(p.votedCategoryId, (voteCounts.get(p.votedCategoryId) ?? 0) + 1);
      }
    }

    const votingOptions: CategoryOption[] = room.votingCategories.map((c) => ({
      id: c.id,
      name: c.name,
      emoji: c.emoji,
      voteCount: voteCounts.get(c.id) ?? 0
    }));

    const showCorrect = room.phase === 'REVEAL' || room.phase === 'LEADERBOARD';

    const players: PlayerPublic[] = [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      avatarId: p.avatarId,
      score: p.score,
      streak: p.streak,
      connected: p.connected,
      isHost: p.isHost,
      hasVoted: p.votedCategoryId !== null,
      hasPickedPowerUp: p.powerUpTargetId !== null,
      hasAnswered: p.answerIndex !== null,
      assignedPowerUp: p.assignedPowerUp,
      incomingPowerUps: p.incomingPowerUps,
      lastRoundDelta: p.lastRoundDelta,
      lastAnswerCorrect: showCorrect ? p.lastAnswerCorrect : null,
      lastAnswerIndex: showCorrect ? p.answerIndex : null
    }));

    return {
      code: room.code,
      phase: room.phase,
      round: room.round,
      totalRounds: room.totalRounds,
      phaseEndsAt: room.phaseEndsAt,
      phaseDurationMs: room.phaseDurationMs,
      players,
      availableCategories: this.getRoomQuestionStore(room).getCategories().map((c) => ({
        id: c.id,
        name: c.name,
        emoji: c.emoji
      })),
      enabledCategoryIds: [...room.enabledCategoryIds],
      votingOptions,
      selectedCategory: room.selectedCategoryName,
      currentQuestion: room.currentQuestion
        ? {
            id: room.currentQuestion.id,
            category: room.currentQuestion.category,
            question: room.currentQuestion.question,
            options: room.currentQuestion.options,
            ...(showCorrect ? { correctIndex: room.currentQuestion.correctIndex } : {})
          }
        : null,
      joinUrl: this.callbacks.buildJoinUrl(room.code),
      addedDecks: room.addedDecks.map((d) => ({ ...d.meta })),
      includeDefaultBank: room.includeDefaultBank
    };
  }
}
