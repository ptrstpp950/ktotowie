import 'dotenv/config';
import {
  initServerTelemetry,
  isServerTelemetryEnabled,
  trackServerEvent
} from './telemetry.js';
initServerTelemetry();
import express from 'express';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { clerkMiddleware, getAuth, verifyToken } from '@clerk/express';
import { Server } from 'socket.io';
import { DeckStore, DeckValidationError } from './deckStore.js';
import { httpsRedirectMiddleware } from './httpsRedirect.js';
import { createMcpRouter } from './mcpServer.js';
import { GameEngine } from './gameEngine.js';
import { QuestionStore } from './questionStore.js';
import { SessionStore } from './sessionStore.js';
import { GameStatsStore } from './gameStatsStore.js';
import { AzureBlobStorage, createStorageProvider } from './storage.js';
import { resolveTheme } from '../shared/theme.js';
import type {
  CreateRoomAck,
  CustomDeck,
  JoinRoomAck,
  JoinRoomPayload,
  RoomStatePublic
} from '../shared/types.js';

const PORT = Number(process.env.PORT ?? 3001);
const IS_PROD = process.env.NODE_ENV === 'production';
const PUBLIC_PORT = IS_PROD ? PORT : Number(process.env.CLIENT_PORT ?? 5173);
const APP_THEME = resolveTheme(process.env.APP_THEME);
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

function getLanIp(): string {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        return entry.address;
      }
    }
  }
  return 'localhost';
}

const lanIp = process.env.PUBLIC_HOST || getLanIp();
const clerkPublishableKey =
  process.env.CLERK_PUBLISHABLE_KEY || process.env.VITE_CLERK_PUBLISHABLE_KEY;
const clerkSecretKey = process.env.CLERK_SECRET_KEY;

const app = express();
app.set('trust proxy', 1);
app.use(httpsRedirectMiddleware);
app.use(express.json({ limit: '2mb' }));
app.use(
  clerkMiddleware({
    ...(clerkPublishableKey ? { publishableKey: clerkPublishableKey } : {}),
    ...(clerkSecretKey ? { secretKey: clerkSecretKey } : {})
  })
);

function getRequestUserId(req: express.Request): string | null {
  try {
    return getAuth(req).userId ?? null;
  } catch {
    return null;
  }
}

async function verifySocketToken(token: string | null | undefined): Promise<string | null> {
  if (!token || !process.env.CLERK_SECRET_KEY) return null;
  try {
    const payload = await verifyToken(token, {
      secretKey: process.env.CLERK_SECRET_KEY
    });
    return typeof payload.sub === 'string' && payload.sub.length > 0 ? payload.sub : null;
  } catch {
    return null;
  }
}

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*'
  }
});

const questionStore = QuestionStore.loadDefault();
const { storage, description: storageDescription } = createStorageProvider({
  connectionString: process.env.AZURE_STORAGE_CONNECTION_STRING,
  containerName: process.env.AZURE_STORAGE_CONTAINER,
  localBaseDir: path.resolve(process.cwd(), 'data')
});
const sessionStore = new SessionStore(storage);
const deckStore = new DeckStore(storage);
const gameStats = new GameStatsStore(storage);
const defaultCategoryNames = new Map(questionStore.getCategories().map((c) => [c.id, c.name]));

function logStatsFailure(err: unknown): void {
  console.error('[gameStats] Failed to save statistics:', err);
}

const engine = new GameEngine(questionStore, {
  onStateChange: (roomCode, state) => {
    io.to(roomCode).emit('room:state', state);
  },
  buildJoinUrl: (roomCode) => `http://${lanIp}:${PUBLIC_PORT}/join?room=${roomCode}`,
  onGameStarted: (id, timestamp, playerCount) => {
    trackServerEvent('game_started', { gameId: id, playerCount });
    void gameStats.recordStart(id, timestamp, playerCount).catch(logStatsFailure);
  },
  onCategoryPlayed: (id, round, categoryId) => {
    const category = defaultCategoryNames.get(categoryId) ?? 'Własne kategorie';
    void gameStats.recordCategory(id, round, category).catch(logStatsFailure);
  },
  onGameCompleted: (id, timestamp) => {
    trackServerEvent('game_completed', { gameId: id });
    void gameStats.recordCompletion(id, timestamp).catch(logStatsFailure);
  },
  onRoomPersist: (snapshot) => {
    void sessionStore.save(snapshot).catch((err) => {
      console.error(`[sessionStore] Failed to persist room ${snapshot.code}:`, err);
    });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    lanIp,
    categories: questionStore.getCategories().map((c) => ({
      id: c.id,
      name: c.name,
      emoji: c.emoji,
      count: c.questions.length
    }))
  });
});

app.get('/api/config', (_req, res) => {
  const appInsightsConnectionString =
    process.env.APPLICATIONINSIGHTS_CONNECTION_STRING?.trim() || null;
  res.set('Cache-Control', 'no-store').json({
    theme: APP_THEME,
    ...(appInsightsConnectionString ? { appInsightsConnectionString } : {})
  });
});

app.use(
  createMcpRouter({
    deckStore,
    clerkPublishableKey
  })
);

app.get('/api/decks', async (req, res) => {
  try {
    const userId = getRequestUserId(req);
    if (!userId) {
      res.json({ decks: [] });
      return;
    }
    const decks = await deckStore.listByOwner(userId);
    res.json({ decks });
  } catch (err) {
    console.error('[api] GET /api/decks failed:', err);
    res.status(500).json({ error: 'Nie udało się pobrać listy baz pytań.' });
  }
});

app.get('/api/decks/:id', async (req, res) => {
  try {
    const userId = getRequestUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Zaloguj się, aby wczytać bazę pytań.' });
      return;
    }
    const deck = await deckStore.get(req.params.id);
    if (!deck) {
      res.status(404).json({ error: 'Nie znaleziono bazy pytań.' });
      return;
    }
    if (deck.ownerId !== userId) {
      res.status(403).json({ error: 'Brak dostępu do tej bazy pytań.' });
      return;
    }
    res.json({ deck });
  } catch (err) {
    console.error('[api] GET /api/decks/:id failed:', err);
    res.status(500).json({ error: 'Nie udało się wczytać bazy pytań.' });
  }
});

app.post('/api/decks', async (req, res) => {
  try {
    const userId = getRequestUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Zaloguj się, aby utworzyć bazę pytań.' });
      return;
    }
    const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
    const deck = await deckStore.create({
      ...body,
      ownerId: userId
    });
    res.status(201).json({ deck });
  } catch (err) {
    if (err instanceof DeckValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('[api] POST /api/decks failed:', err);
    res.status(500).json({ error: 'Nie udało się utworzyć bazy pytań.' });
  }
});

app.put('/api/decks/:id', async (req, res) => {
  try {
    const userId = getRequestUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Zaloguj się, aby edytować bazę pytań.' });
      return;
    }
    const existing = await deckStore.get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Nie znaleziono bazy pytań.' });
      return;
    }
    if (existing.ownerId !== userId) {
      res.status(403).json({ error: 'Możesz edytować tylko własne bazy pytań.' });
      return;
    }
    const body = typeof req.body === 'object' && req.body !== null ? req.body : {};
    const deck = await deckStore.update(req.params.id, {
      ...body,
      ownerId: userId
    });
    res.json({ deck });
  } catch (err) {
    if (err instanceof DeckValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('[api] PUT /api/decks/:id failed:', err);
    res.status(500).json({ error: 'Nie udało się zaktualizować bazy pytań.' });
  }
});

app.delete('/api/decks/:id', async (req, res) => {
  try {
    const userId = getRequestUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Zaloguj się, aby usunąć bazę pytań.' });
      return;
    }
    const existing = await deckStore.get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Nie znaleziono bazy pytań.' });
      return;
    }
    if (existing.ownerId !== userId) {
      res.status(403).json({ error: 'Możesz usuwać tylko własne bazy pytań.' });
      return;
    }
    await deckStore.delete(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('[api] DELETE /api/decks/:id failed:', err);
    res.status(500).json({ error: 'Nie udało się usunąć bazy pytań.' });
  }
});

app.post('/api/decks/:id/submit', async (req, res) => {
  try {
    const userId = getRequestUserId(req);
    if (!userId) {
      res.status(401).json({ error: 'Zaloguj się, aby zgłosić bazę pytań.' });
      return;
    }
    const existing = await deckStore.get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Nie znaleziono bazy pytań.' });
      return;
    }
    if (existing.ownerId !== userId) {
      res.status(403).json({ error: 'Możesz zgłosić tylko własną bazę pytań.' });
      return;
    }
    const deck = await deckStore.submitToAdmin(req.params.id, userId);
    if (!deck) {
      res.status(404).json({ error: 'Nie znaleziono bazy pytań.' });
      return;
    }
    res.json({ ok: true, deck });
  } catch (err) {
    console.error('[api] POST /api/decks/:id/submit failed:', err);
    res.status(500).json({ error: 'Nie udało się zgłosić bazy pytań do admina.' });
  }
});

if (IS_PROD) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

io.on('connection', (socket) => {
  socket.on('tv:create_room', (ack?: (res: CreateRoomAck) => void) => {
    const state = engine.createRoom(socket.id);
    socket.join(state.code);
    ack?.({ ok: true, state });
  });

  socket.on('tv:attach_room', (roomCode: string, ack?: (res: CreateRoomAck) => void) => {
    const state = engine.attachTv(roomCode, socket.id);
    if (!state) {
      ack?.({ ok: false, error: 'Pokój nie istnieje.' });
      return;
    }
    socket.join(state.code);
    ack?.({ ok: true, state });
  });

  socket.on('room:set_rounds', ({ roomCode, totalRounds }: { roomCode: string; totalRounds: number }) => {
    engine.setTotalRounds(roomCode, totalRounds);
  });

  socket.on(
    'room:set_categories',
    ({ roomCode, categoryIds }: { roomCode: string; categoryIds: string[] }) => {
      engine.setEnabledCategories(roomCode, categoryIds);
    }
  );

  socket.on(
    'room:add_deck',
    async (
      payload: { code: string; deckId: string; token?: string | null },
      ack?: (res: { ok: boolean; error?: string; state?: RoomStatePublic }) => void
    ) => {
      if (!payload?.code || !payload?.deckId) {
        ack?.({ ok: false, error: 'Brak kodu pokoju lub identyfikatora bazy pytań.' });
        return;
      }
      const player = engine.getPlayerBySocket(payload.code, socket.id);
      const isTv = !player && engine.isTvSocket(payload.code, socket.id);
      if (!player && !isTv) {
        ack?.({ ok: false, error: 'Musisz być graczem lub ekranem TV w tym pokoju, aby dorzucić quiz.' });
        return;
      }
      try {
        const userId = await verifySocketToken(payload.token);
        if (!userId) {
          ack?.({ ok: false, error: 'Zaloguj się, aby dorzucić własną bazę pytań.' });
          return;
        }
        const deck = await deckStore.get(payload.deckId);
        if (!deck) {
          ack?.({ ok: false, error: 'Wybrana baza pytań nie istnieje.' });
          return;
        }
        if (deck.ownerId !== userId) {
          ack?.({ ok: false, error: 'Brak dostępu do wybranej prywatnej bazy pytań.' });
          return;
        }
        const addedById = player ? player.id : 'tv';
        const addedByName = player ? player.name : 'TV';
        const state = engine.addDeckToRoom(payload.code, deck, addedById, addedByName);
        if (!state) {
          ack?.({ ok: false, error: 'Nie można dorzucić quizu w tej fazie gry.' });
          return;
        }
        ack?.({ ok: true, state });
      } catch (err) {
        console.error('[server] room:add_deck failed:', err);
        ack?.({ ok: false, error: 'Błąd podczas ładowania bazy pytań.' });
      }
    }
  );

  socket.on(
    'room:remove_deck',
    (
      payload: { code: string; deckId: string },
      ack?: (res: { ok: boolean; error?: string; state?: RoomStatePublic }) => void
    ) => {
      if (!payload?.code || !payload?.deckId) {
        ack?.({ ok: false, error: 'Brak kodu pokoju lub identyfikatora bazy pytań.' });
        return;
      }
      if (!engine.canRemoveDeck(payload.code, socket.id, payload.deckId)) {
        ack?.({ ok: false, error: 'Tylko TV, Host lub autor może usunąć ten quiz z pokoju.' });
        return;
      }
      const state = engine.removeDeckFromRoom(payload.code, payload.deckId);
      if (!state) {
        ack?.({ ok: false, error: 'Nie można usunąć quizu w tej fazie gry.' });
        return;
      }
      ack?.({ ok: true, state });
    }
  );

  socket.on(
    'room:set_default_bank',
    (
      payload: { code: string; include: boolean },
      ack?: (res: { ok: boolean; error?: string; state?: RoomStatePublic }) => void
    ) => {
      if (!payload?.code || typeof payload?.include !== 'boolean') {
        ack?.({ ok: false, error: 'Nieprawidłowe parametry ustawienia domyślnej bazy.' });
        return;
      }
      if (!engine.canControlRoom(payload.code, socket.id)) {
        ack?.({ ok: false, error: 'Tylko TV lub Host może przełączyć domyślną bazę pytań.' });
        return;
      }
      const state = engine.setIncludeDefaultBank(payload.code, payload.include);
      if (!state) {
        ack?.({
          ok: false,
          error: 'Nie można wyłączyć domyślnej bazy, gdy w pokoju nie ma quizów graczy.'
        });
        return;
      }
      ack?.({ ok: true, state });
    }
  );

  socket.on('room:start', (roomCode: string, ack?: (res: { ok: boolean; error?: string }) => void) => {
    const result = engine.startGame(roomCode);
    ack?.(result);
  });

  socket.on('room:restart', (roomCode: string) => {
    engine.restartToLobby(roomCode);
  });

  socket.on('player:join', (payload: JoinRoomPayload, ack?: (res: JoinRoomAck) => void) => {
    const result = engine.joinRoom(
      payload.roomCode,
      socket.id,
      payload.playerId,
      payload.name,
      payload.avatarId
    );
    if (!result.ok) {
      ack?.({ ok: false, error: result.error });
      return;
    }
    socket.join(result.state.code);
    ack?.({ ok: true, playerId: result.playerId, state: result.state });
  });

  socket.on(
    'player:vote',
    ({ roomCode, playerId, categoryId }: { roomCode: string; playerId: string; categoryId: string }) => {
      engine.submitVote(roomCode, playerId, categoryId);
    }
  );

  socket.on(
    'player:powerup',
    ({
      roomCode,
      playerId,
      targetPlayerId
    }: {
      roomCode: string;
      playerId: string;
      targetPlayerId: string | null;
    }) => {
      engine.submitPowerUpTarget(roomCode, playerId, targetPlayerId);
    }
  );

  socket.on(
    'player:answer',
    ({
      roomCode,
      playerId,
      answerIndex
    }: {
      roomCode: string;
      playerId: string;
      answerIndex: number;
    }) => {
      engine.submitAnswer(roomCode, playerId, answerIndex);
    }
  );

  socket.on('disconnect', () => {
    engine.handleDisconnect(socket.id);
  });
});

async function bootstrap(): Promise<void> {
  console.log(`[storage] Backend: ${storageDescription}`);
  console.log(
    `[telemetry] Application Insights: ${isServerTelemetryEnabled() ? 'enabled' : 'disabled'}`
  );
  try {
    if (storage instanceof AzureBlobStorage) {
      await storage.ensureContainer();
    }
    const recentSnapshots = await sessionStore.loadRecent();
    const resolvedDecks = new Map<string, CustomDeck>();
    for (const snap of recentSnapshots) {
      for (const ref of snap.addedDecks ?? []) {
        if (ref.id && !resolvedDecks.has(ref.id)) {
          const deck = await deckStore.get(ref.id);
          if (deck) {
            resolvedDecks.set(deck.id, deck);
          }
        }
      }
    }
    engine.restoreSnapshots(recentSnapshots, (deckId) => resolvedDecks.get(deckId) ?? null);
    if (recentSnapshots.length > 0) {
      console.log(`[server] Przywrócono ${recentSnapshots.length} zapisanych pokoi.`);
    }
    const cleaned = await sessionStore.cleanupExpired();
    if (cleaned > 0) {
      console.log(`[server] Usunięto ${cleaned} wygasłych sesji.`);
    }
  } catch (err) {
    console.error('[sessionStore] Startup load/cleanup failed:', err);
  }

  const cleanupTimer = setInterval(() => {
    void sessionStore.cleanupExpired().catch((err) => {
      console.error('[sessionStore] Periodic cleanup failed:', err);
    });
  }, CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] Kto to wie uruchomiona na http://${lanIp}:${PORT}`);
    console.log(`[server] Widok TV: http://${lanIp}:${PUBLIC_PORT}/tv`);
    console.log(`[server] Widok Telefon: http://${lanIp}:${PUBLIC_PORT}/join`);
  });
}

void bootstrap();
