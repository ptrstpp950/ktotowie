import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import { UnifiedAuthModalButton } from '../components/UnifiedEmailAuth';
import {
  AVATARS,
  MAX_PLAYERS,
  MAX_ROUNDS,
  POWERUP_INFO,
  type CustomDeckSummary,
  type JoinRoomAck,
  type RoomStatePublic
} from '../../../shared/types';
import { getSocket } from '../lib/socket';
import { TimerBar } from '../components/TimerBar';

const LETTERS = ['A', 'B', 'C', 'D'] as const;
const HAS_CLERK = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);
const ACTIVE_ROOM_KEY = 'wtp_active_room';

interface JoinedSession {
  roomCode: string;
  name: string;
  avatarId: string;
}

interface PlayerAuthProps {
  isSignedIn: boolean;
  getToken: () => Promise<string | null>;
}

function getOrCreatePlayerId(): string {
  const key = 'wtp_player_id';
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const fresh =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `p-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.setItem(key, fresh);
  return fresh;
}

function getAvatar(avatarId: string) {
  return AVATARS.find((a) => a.id === avatarId) ?? AVATARS[0];
}

function PlayerPageWithClerk() {
  const { isSignedIn, getToken } = useAuth();
  return <PlayerPageContent isSignedIn={Boolean(isSignedIn)} getToken={getToken} />;
}

export function PlayerPage() {
  if (HAS_CLERK) {
    return <PlayerPageWithClerk />;
  }
  return <PlayerPageContent isSignedIn={false} getToken={async () => null} />;
}

function PlayerPageContent({ isSignedIn, getToken }: PlayerAuthProps) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const urlRoomCode = useMemo(() => (params.get('room') ?? '').trim().toUpperCase(), [params]);
  const [playerId] = useState(getOrCreatePlayerId);
  const [roomCode, setRoomCode] = useState(
    () => urlRoomCode || (sessionStorage.getItem(ACTIVE_ROOM_KEY) ?? '').trim().toUpperCase()
  );
  const [name, setName] = useState(() => localStorage.getItem('wtp_player_name') ?? '');
  const [avatarId, setAvatarId] = useState(
    () => localStorage.getItem('wtp_player_avatar') ?? AVATARS[0].id
  );
  const [room, setRoom] = useState<RoomStatePublic | null>(null);
  const [decks, setDecks] = useState<CustomDeckSummary[]>([]);
  const [deckError, setDeckError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const joinedSessionRef = useRef<JoinedSession | null>(null);
  const rejoinInFlightRef = useRef(false);

  // Interactive power-up states reset on each new question
  const [iceHits, setIceHits] = useState<number[]>([0, 0, 0, 0]);
  const [slimeBlobs, setSlimeBlobs] = useState<boolean[]>([]);
  const [bombsLeft, setBombsLeft] = useState<boolean[]>([]);

  const me = useMemo(
    () => room?.players.find((p) => p.id === playerId) ?? null,
    [room, playerId]
  );

  const emitJoin = useCallback(
    (session: JoinedSession, opts?: { silentError?: boolean; force?: boolean }) => {
      if (rejoinInFlightRef.current && !opts?.force) return;
      rejoinInFlightRef.current = true;
      getSocket().emit(
        'player:join',
        {
          roomCode: session.roomCode,
          playerId,
          name: session.name,
          avatarId: session.avatarId
        },
        (res: JoinRoomAck) => {
          rejoinInFlightRef.current = false;
          if (res.ok && res.state) {
            joinedSessionRef.current = {
              roomCode: res.state.code,
              name: session.name,
              avatarId: session.avatarId
            };
            sessionStorage.setItem(ACTIVE_ROOM_KEY, res.state.code);
            window.history.replaceState({}, '', `/join?room=${encodeURIComponent(res.state.code)}`);
            setRoomCode(res.state.code);
            setRoom(res.state);
            setError(null);
          } else {
            joinedSessionRef.current = null;
            sessionStorage.removeItem(ACTIVE_ROOM_KEY);
            setRoom(null);
            if (!opts?.silentError) {
              setError(res.error ?? 'Nie udało się dołączyć do pokoju.');
            }
          }
        }
      );
    },
    [playerId]
  );

  useEffect(() => {
    const socket = getSocket();
    let silentNextConnect = false;
    const onState = (next: RoomStatePublic) => setRoom(next);
    const onDisconnect = () => {
      rejoinInFlightRef.current = false;
    };
    const rejoinIfActive = () => {
      const session = joinedSessionRef.current;
      if (!session) return;
      if (socket.connected) {
        emitJoin(session);
      } else {
        rejoinInFlightRef.current = false;
        socket.connect();
      }
    };
    const onConnect = () => {
      rejoinInFlightRef.current = false;
      const session = joinedSessionRef.current;
      if (session) {
        const silentError = silentNextConnect;
        silentNextConnect = false;
        emitJoin(session, { silentError, force: true });
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        rejoinIfActive();
      }
    };
    const onPageShow = () => {
      rejoinIfActive();
    };

    socket.on('room:state', onState);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);

    // Auto-rejoin if the mobile browser reloaded the tab while the player was in a room
    const savedActiveRoom = (sessionStorage.getItem(ACTIVE_ROOM_KEY) ?? '').trim().toUpperCase();
    const savedName = (localStorage.getItem('wtp_player_name') ?? '').trim();
    const savedAvatar = localStorage.getItem('wtp_player_avatar') ?? AVATARS[0].id;
    const targetRoom = urlRoomCode || savedActiveRoom;
    if (savedActiveRoom && targetRoom === savedActiveRoom && savedName && !joinedSessionRef.current) {
      const session: JoinedSession = {
        roomCode: savedActiveRoom,
        name: savedName,
        avatarId: savedAvatar
      };
      joinedSessionRef.current = session;
      if (socket.connected) {
        emitJoin(session, { silentError: true });
      } else {
        silentNextConnect = true;
      }
    }

    return () => {
      socket.off('room:state', onState);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [emitJoin, urlRoomCode]);

  // Reset power-up obstacles when a new question starts
  const questionId = room?.currentQuestion?.id;
  useEffect(() => {
    if (!room || room.phase !== 'QUESTION' || !me) return;
    const types = new Set(me.incomingPowerUps.map((p) => p.type));
    setIceHits(types.has('freeze') ? [3, 3, 3, 3] : [0, 0, 0, 0]);
    setSlimeBlobs(types.has('slime') ? [true, true, true, true] : []);
    setBombsLeft(types.has('bomb') ? [true, true, true] : []);
  }, [questionId, room?.phase]);

  useEffect(() => {
    if (room?.phase !== 'LOBBY' && room?.phase !== 'PODIUM') return;
    if (!isSignedIn) {
      setDecks([]);
      return;
    }
    let cancelled = false;
    const loadDecks = async () => {
      try {
        const token = await getToken();
        const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch('/api/decks', { headers });
        if (!res.ok) return;
        const data = (await res.json()) as { decks?: CustomDeckSummary[] };
        if (!cancelled) setDecks(data.decks ?? []);
      } catch {
        // Ignore deck list fetch errors so lobby remains usable
      }
    };
    void loadDecks();
    return () => {
      cancelled = true;
    };
  }, [room?.phase, isSignedIn, getToken]);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanedCode = roomCode.trim().toUpperCase();
    const cleanedName = name.trim();
    if (!cleanedCode || !cleanedName) {
      setError('Wpisz kod pokoju oraz swój nick.');
      return;
    }

    localStorage.setItem('wtp_player_name', cleanedName);
    localStorage.setItem('wtp_player_avatar', avatarId);

    emitJoin({ roomCode: cleanedCode, name: cleanedName, avatarId });
  };

  if (!room || !me) {
    return (
      <main className="studio-stage phone-screen">
        <div className="stage-beams" aria-hidden="true" />
        <div className="studio-eyebrow" style={{ textAlign: 'center' }}>★ KTO TO WIE · KONTROLER GRACZA ★</div>
        <h1 className="brand-title" style={{ fontSize: '2.1rem', textAlign: 'center' }}>
          Wejdź do studia!
        </h1>

        <form className="card" onSubmit={handleJoin}>
          <p className="join-intro">Wpisz kod i imię, a potem wybierz swojego awatara.</p>
          {error && <div className="error-banner">{error}</div>}

          <label>
            <div style={{ marginBottom: 6, fontWeight: 700 }}>Kod pokoju z TV</div>
            <input
              className="input-field code-input"
              maxLength={4}
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="ABCD"
              autoComplete="off"
            />
          </label>

          <label>
            <div style={{ marginBottom: 6, fontWeight: 700 }}>Twój nick</div>
            <input
              className="input-field"
              maxLength={18}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="np. Kasia"
              autoComplete="off"
            />
          </label>

          <div>
            <div style={{ marginBottom: 8, fontWeight: 700 }}>Wybierz awatara</div>
            <div className="avatar-picker">
              {AVATARS.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className={`avatar-btn ${avatarId === a.id ? 'selected' : ''}`}
                  onClick={() => setAvatarId(a.id)}
                >
                  <span>{a.emoji}</span>
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button type="submit" className="btn-primary" style={{ width: '100%' }}>
            🎮 Dołącz!
          </button>
          <p className="join-intro" style={{ textAlign: 'center', fontSize: '0.88rem', marginTop: 12 }}>
            Grasz bez TV? Otwórz{' '}
            <a href="/tv" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold)', fontWeight: 700 }}>
              ekran TV w nowej karcie
            </a>
            , spisz kod pokoju i wróć tutaj.
          </p>
        </form>
      </main>
    );
  }

  const myAvatar = getAvatar(me.avatarId);
  const opponents = room.players.filter((p) => p.id !== me.id);
  const myPlace = [...room.players].sort((a, b) => b.score - a.score).findIndex((p) => p.id === me.id) + 1;
  const hasSlime = slimeBlobs.some(Boolean);
  const hasBombs = bombsLeft.some(Boolean);

  const vote = (categoryId: string) => {
    getSocket().emit('player:vote', { roomCode: room.code, playerId, categoryId });
  };

  const throwPowerUp = (targetPlayerId: string | null) => {
    getSocket().emit('player:powerup', { roomCode: room.code, playerId, targetPlayerId });
  };

  const answer = (idx: number) => {
    if (me.hasAnswered || hasSlime || hasBombs) return;
    if (iceHits[idx] > 0) {
      setIceHits((prev) => prev.map((v, i) => (i === idx ? Math.max(0, v - 1) : v)));
      return;
    }
    getSocket().emit('player:answer', { roomCode: room.code, playerId, answerIndex: idx });
  };

  const startGame = () => {
    getSocket().emit('room:start', room.code);
  };

  const setRounds = (count: number) => {
    getSocket().emit('room:set_rounds', { roomCode: room.code, totalRounds: count });
  };

  const toggleCategory = (categoryId: string) => {
    const enabled = new Set(room.enabledCategoryIds);
    if (enabled.has(categoryId)) {
      enabled.delete(categoryId);
    } else {
      enabled.add(categoryId);
    }
    getSocket().emit('room:set_categories', {
      roomCode: room.code,
      categoryIds: [...enabled]
    });
  };

  const selectAllCategories = () => {
    getSocket().emit('room:set_categories', {
      roomCode: room.code,
      categoryIds: room.availableCategories.map((c) => c.id)
    });
  };

  const deselectAllCategories = () => {
    getSocket().emit('room:set_categories', {
      roomCode: room.code,
      categoryIds: []
    });
  };

  const addDeck = async (deckId: string) => {
    setDeckError(null);
    const token = isSignedIn ? await getToken() : null;
    getSocket().emit(
      'room:add_deck',
      { code: room.code, deckId, token },
      (res?: { ok: boolean; error?: string }) => {
        if (res && !res.ok && res.error) {
          setDeckError(res.error);
        }
      }
    );
  };

  const removeDeck = (deckId: string) => {
    setDeckError(null);
    getSocket().emit(
      'room:remove_deck',
      { code: room.code, deckId },
      (res?: { ok: boolean; error?: string }) => {
        if (res && !res.ok && res.error) {
          setDeckError(res.error);
        }
      }
    );
  };

  const toggleDefaultBank = () => {
    setDeckError(null);
    getSocket().emit(
      'room:set_default_bank',
      { code: room.code, include: !room.includeDefaultBank },
      (res?: { ok: boolean; error?: string }) => {
        if (res && !res.ok && res.error) {
          setDeckError(res.error);
        }
      }
    );
  };

  const addedDeckIds = new Set(room.addedDecks.map((d) => d.id));
  const addableDecks = decks.filter((d) => !addedDeckIds.has(d.id));
  const showDeckPoolPanel =
    room.addedDecks.length > 0 || (isSignedIn && addableDecks.length > 0) || (!isSignedIn && HAS_CLERK);

  const deckPoolPanel = showDeckPoolPanel ? (
    <div className="room-decks-panel">
      <div className="room-decks-header">
        <span>✨ Quizy graczy w pokoju</span>
        {me.isHost && room.addedDecks.length > 0 && (
          <button
            type="button"
            className={`default-bank-toggle ${room.includeDefaultBank ? 'active' : ''}`}
            onClick={toggleDefaultBank}
          >
            📚 Domyślne 200 pytań: {room.includeDefaultBank ? 'WŁ' : 'WYŁ'}
          </button>
        )}
      </div>

      {deckError && <div className="room-decks-error">{deckError}</div>}

      {room.addedDecks.length > 0 && (
        <div className="room-decks-chips">
          {room.addedDecks.map((d) => {
            const canRemove = me.isHost || d.addedByPlayerId === me.id;
            return (
              <span key={d.id} className="room-deck-pill">
                <span>
                  ✨ {d.name} <small>({d.addedByName})</small>
                </span>
                {canRemove && (
                  <button
                    type="button"
                    className="room-deck-remove"
                    aria-label={`Usuń quiz ${d.name}`}
                    onClick={() => removeDeck(d.id)}
                  >
                    ✕
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {isSignedIn && addableDecks.length > 0 && (
        <div className="room-decks-add-list">
          {addableDecks.map((d) => (
            <button
              type="button"
              key={d.id}
              className="room-deck-add-chip"
              onClick={() => void addDeck(d.id)}
            >
              ➕ Dorzuć: {d.name} ({d.questionCount})
            </button>
          ))}
        </div>
      )}

      {!isSignedIn && HAS_CLERK && (
        <UnifiedAuthModalButton className="room-decks-signin-btn">
          🔑 Zaloguj się, aby dorzucić swój quiz
        </UnifiedAuthModalButton>
      )}
    </div>
  ) : null;

  const restartToLobby = () => {
    getSocket().emit('room:restart', room.code);
  };

  return (
    <main className="studio-stage phone-screen">
      <div className="stage-beams" aria-hidden="true" />
      <div className="phone-topbar">
        <span className="phone-player-chip">
          <span className="phone-mini-avatar" style={{ background: myAvatar.color }}>
            {myAvatar.emoji}
          </span>
          <span>{me.name}</span>
        </span>
        <span className="phone-score-pill">⭐ {me.score} pkt</span>
      </div>

      {room.phase === 'LOBBY' && (
        <div className="card" style={{ textAlign: 'center', marginTop: 12 }}>
          <div style={{ fontSize: '3.2rem' }}>{myAvatar.emoji}</div>
          <h2 style={{ margin: 0 }}>Jesteś w pokoju {room.code}!</h2>
          <p style={{ color: 'var(--muted)', margin: 0 }}>
            Graczy w lobby: {room.players.length}/{MAX_PLAYERS}. Patrz na ekran telewizora.
          </p>
          {deckPoolPanel}
          {me.isHost && (
            <>
              <div className="rounds-picker" style={{ justifyContent: 'center' }}>
                <label className="rounds-slider-label" htmlFor="phone-lobby-rounds">
                  Liczba rund: <strong className="rounds-slider-value">{room.totalRounds}</strong>
                </label>
                <div className="rounds-slider-wrap">
                  <span>1</span>
                  <input
                    id="phone-lobby-rounds"
                    type="range"
                    className="rounds-slider"
                    min={1}
                    max={MAX_ROUNDS}
                    value={room.totalRounds}
                    onChange={(e) => setRounds(Number(e.target.value))}
                  />
                  <span>{MAX_ROUNDS}</span>
                </div>
              </div>
              <div className="categories-picker" style={{ textAlign: 'left' }}>
                <div className="categories-picker-header">
                  <span>
                    Kategorie ({room.enabledCategoryIds.length}/{room.availableCategories.length}):
                  </span>
                  <div className="categories-picker-actions">
                    {room.enabledCategoryIds.length < room.availableCategories.length && (
                      <button type="button" className="cat-all-btn" onClick={selectAllCategories}>
                        Zaznacz wszystkie
                      </button>
                    )}
                    {room.enabledCategoryIds.length > 0 && (
                      <button type="button" className="cat-all-btn" onClick={deselectAllCategories}>
                        Odznacz wszystkie
                      </button>
                    )}
                  </div>
                </div>
                <div className="category-chips">
                  {room.availableCategories.map((cat) => {
                    const active = room.enabledCategoryIds.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        className={`cat-chip ${active ? 'active' : ''}`}
                        onClick={() => toggleCategory(cat.id)}
                      >
                        <span>{cat.emoji}</span>
                        <span>{cat.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <button
                className="btn-primary"
                disabled={room.enabledCategoryIds.length === 0}
                onClick={startGame}
              >
                🚀 Rozpocznij grę
              </button>
            </>
          )}
        </div>
      )}

      {room.phase === 'VOTING' && (
        <>
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />
          <h2 style={{ margin: 0 }}>🗳️ Wybierz kategorię</h2>
          {me.hasVoted ? (
            <div className="card" style={{ textAlign: 'center' }}>
              <h3>✅ Głos oddany!</h3>
              <p style={{ color: 'var(--muted)', margin: 0 }}>Czekamy na pozostałych graczy...</p>
            </div>
          ) : (
            <div className="phone-vote-list">
              {room.votingOptions.map((cat) => (
                <button key={cat.id} className="phone-choice-btn" onClick={() => vote(cat.id)}>
                  <span style={{ fontSize: '2rem' }}>{cat.emoji}</span>
                  <span>{cat.name}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {room.phase === 'POWERUP_SELECT' && me.assignedPowerUp && (
        <>
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />
          <div className="card">
            <div style={{ fontSize: '1.25rem', fontWeight: 900 }}>
              {POWERUP_INFO[me.assignedPowerUp].emoji} Twoja przeszkadzajka:{' '}
              {POWERUP_INFO[me.assignedPowerUp].name}
            </div>
            <div style={{ color: 'var(--muted)' }}>
              {POWERUP_INFO[me.assignedPowerUp].description}
            </div>
          </div>

          {me.hasPickedPowerUp ? (
            <div className="card" style={{ textAlign: 'center' }}>
              <h3>✅ Wybór zapisany!</h3>
              <p style={{ color: 'var(--muted)', margin: 0 }}>Przygotuj się na pytanie...</p>
            </div>
          ) : (
            <>
              <h3 style={{ margin: '4px 0' }}>Komu ją rzucasz?</h3>
              <div className="phone-target-list">
                {opponents.map((opp) => {
                  const av = getAvatar(opp.avatarId);
                  return (
                    <button
                      key={opp.id}
                      className="phone-choice-btn"
                      onClick={() => throwPowerUp(opp.id)}
                    >
                      <span style={{ fontSize: '1.8rem' }}>{av.emoji}</span>
                      <span>{opp.name}</span>
                      <span style={{ marginLeft: 'auto', color: 'var(--gold)' }}>
                        {opp.score} pkt
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="phone-choice-btn phone-choice-skip"
                  onClick={() => throwPowerUp(null)}
                >
                  <span style={{ fontSize: '1.6rem' }}>🕊️</span>
                  <span>Nie rzucaj przeszkadzajki</span>
                </button>
              </div>
            </>
          )}
        </>
      )}

      {room.phase === 'QUESTION' && room.currentQuestion && (
        <>
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />

          {me.incomingPowerUps.length > 0 && (
            <div className="attack-banner">
              Trafiono Cię:{' '}
              {me.incomingPowerUps
                .map((pu) => `${POWERUP_INFO[pu.type].emoji} ${POWERUP_INFO[pu.type].name} (${pu.fromName})`)
                .join(', ')}
            </div>
          )}

          {me.hasAnswered ? (
            <div className="card" style={{ textAlign: 'center', marginTop: 12 }}>
              <div style={{ fontSize: '3rem' }}>🔒</div>
              <h2 style={{ margin: 0 }}>Odpowiedź zapisana!</h2>
              <p style={{ color: 'var(--muted)', margin: 0 }}>Spójrz na TV — czekamy na wynik.</p>
            </div>
          ) : (
            <div className="phone-answer-wrap">
              <div className="phone-question">
                <span className="phone-question-category">{room.currentQuestion.category}</span>
                {room.currentQuestion.question}
              </div>

              {hasBombs && (
                <div className="powerup-blocker">
                  <h3 style={{ margin: 0 }}>💣 Rozbrój bomby, żeby odpowiedzieć!</h3>
                  <div className="bomb-grid">
                    {bombsLeft.map(
                      (active, idx) =>
                        active && (
                          <button
                            key={idx}
                            className="bomb-btn"
                            onClick={() =>
                              setBombsLeft((prev) => prev.map((b, i) => (i === idx ? false : b)))
                            }
                          >
                            💣
                          </button>
                        )
                    )}
                  </div>
                </div>
              )}

              {!hasBombs && hasSlime && (
                <div className="powerup-blocker">
                  <h3 style={{ margin: 0 }}>🟢 Zetrzyj szlam z ekranu!</h3>
                  <div className="slime-grid">
                    {slimeBlobs.map((active, idx) =>
                      active ? (
                        <button
                          key={idx}
                          className="slime-blob"
                          onClick={() =>
                            setSlimeBlobs((prev) => prev.map((s, i) => (i === idx ? false : s)))
                          }
                        >
                          ZETRZYJ!
                        </button>
                      ) : (
                        <div key={idx} />
                      )
                    )}
                  </div>
                </div>
              )}

              {room.currentQuestion.options.map((opt, idx) => (
                <button
                  key={idx}
                  className={`phone-answer-btn opt-${idx}`}
                  onClick={() => answer(idx)}
                >
                  <div className="opt-letter">{LETTERS[idx]}</div>
                  <span>{opt}</span>
                  {iceHits[idx] > 0 && (
                    <div className="ice-overlay">
                      ❄️ Rozbij lód! ({iceHits[idx]})
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {room.phase === 'REVEAL' && (
        <div className="card" style={{ textAlign: 'center', marginTop: 16 }}>
          <div style={{ fontSize: '3.5rem' }}>{me.lastAnswerCorrect ? '🎉' : '😬'}</div>
          <h2 style={{ margin: 0 }}>
            {me.lastAnswerCorrect ? `Brawo! +${me.lastRoundDelta} pkt` : 'Tym razem pudło!'}
          </h2>
          {me.streak >= 2 && <div style={{ color: 'var(--gold)', fontWeight: 800 }}>🔥 Seria x{me.streak}</div>}
        </div>
      )}

      {(room.phase === 'LEADERBOARD' || room.phase === 'PODIUM') && (
        <div className="card" style={{ textAlign: 'center', marginTop: 16 }}>
          <div style={{ fontSize: '3rem' }}>{myAvatar.emoji}</div>
          <h2 style={{ margin: 0 }}>
            {room.phase === 'PODIUM' ? 'Koniec gry!' : `Wyniki po rundzie ${room.round}`}
          </h2>
          <div className="phone-rank">{myPlace}. miejsce!</div>
          <p style={{ color: 'var(--gold)', fontSize: '1.4rem', fontWeight: 900, margin: 0 }}>
            Twój wynik: {me.score} pkt
          </p>
          <div className="phone-results-details">
            <span>W tej rundzie <strong>+{me.lastRoundDelta} pkt</strong></span>
            <span>Seria <strong>{me.streak} poprawnych</strong></span>
          </div>
          {room.phase === 'PODIUM' && deckPoolPanel}
          {room.phase === 'PODIUM' && me.isHost && (
            <>
              <div className="rounds-picker" style={{ justifyContent: 'center', marginTop: 6 }}>
                <label className="rounds-slider-label" htmlFor="phone-podium-rounds">
                  Liczba rund na rewanż:{' '}
                  <strong className="rounds-slider-value">{room.totalRounds}</strong>
                </label>
                <div className="rounds-slider-wrap">
                  <span>1</span>
                  <input
                    id="phone-podium-rounds"
                    type="range"
                    className="rounds-slider"
                    min={1}
                    max={MAX_ROUNDS}
                    value={room.totalRounds}
                    onChange={(e) => setRounds(Number(e.target.value))}
                  />
                  <span>{MAX_ROUNDS}</span>
                </div>
              </div>
              <button className="btn-primary" onClick={restartToLobby}>
                🔥 Zagraj jeszcze raz
              </button>
            </>
          )}
        </div>
      )}
    </main>
  );
}
