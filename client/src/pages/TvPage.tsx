import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import QRCode from 'qrcode';
import {
  AVATARS,
  MAX_PLAYERS,
  MAX_ROUNDS,
  POWERUP_INFO,
  type CreateRoomAck,
  type CustomDeckSummary,
  type RoomStatePublic
} from '../../../shared/types';
import { getSocket } from '../lib/socket';
import { TimerBar } from '../components/TimerBar';
import { UnifiedAuthModalButton } from '../components/UnifiedEmailAuth';

const LETTERS = ['A', 'B', 'C', 'D'] as const;
const HAS_CLERK = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

interface TvAuthProps {
  isSignedIn: boolean;
  getToken: () => Promise<string | null>;
}

function getAvatar(avatarId: string) {
  return AVATARS.find((a) => a.id === avatarId) ?? AVATARS[0];
}

function TvPageWithClerk() {
  const { isSignedIn, getToken } = useAuth();
  return <TvPageContent isSignedIn={Boolean(isSignedIn)} getToken={getToken} />;
}

export function TvPage() {
  if (HAS_CLERK) {
    return <TvPageWithClerk />;
  }
  return <TvPageContent isSignedIn={false} getToken={async () => null} />;
}

function TvPageContent({ isSignedIn, getToken }: TvAuthProps) {
  const [room, setRoom] = useState<RoomStatePublic | null>(null);
  const [decks, setDecks] = useState<CustomDeckSummary[]>([]);
  const [deckError, setDeckError] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const roomCodeRef = useRef<string | null>(
    new URLSearchParams(window.location.search).get('room')?.trim().toUpperCase() || null
  );

  useEffect(() => {
    const socket = getSocket();

    const createNewRoom = () => {
      socket.emit('tv:create_room', (created: CreateRoomAck) => {
        if (created.ok && created.state) {
          roomCodeRef.current = created.state.code;
          setRoom(created.state);
          setError(null);
          window.history.replaceState({}, '', `/tv?room=${created.state.code}`);
        } else {
          setError(created.error ?? 'Nie udało się utworzyć pokoju.');
        }
      });
    };

    const attachOrCreateRoom = () => {
      const code = roomCodeRef.current;
      if (code) {
        socket.emit('tv:attach_room', code, (res: CreateRoomAck) => {
          if (res.ok && res.state) {
            roomCodeRef.current = res.state.code;
            setRoom(res.state);
            setError(null);
          } else {
            createNewRoom();
          }
        });
      } else {
        createNewRoom();
      }
    };

    const onState = (next: RoomStatePublic) => setRoom(next);
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (socket.connected) {
        if (roomCodeRef.current) attachOrCreateRoom();
      } else {
        socket.connect();
      }
    };

    socket.on('room:state', onState);
    socket.on('connect', attachOrCreateRoom);
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (socket.connected) {
      attachOrCreateRoom();
    }

    return () => {
      socket.off('room:state', onState);
      socket.off('connect', attachOrCreateRoom);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const effectiveJoinUrl = useMemo(() => {
    if (!room) return '';
    const { hostname, origin } = window.location;
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return `${origin}/join?room=${room.code}`;
    }
    return room.joinUrl;
  }, [room]);

  useEffect(() => {
    if (!effectiveJoinUrl) return;
    QRCode.toDataURL(effectiveJoinUrl, { width: 280, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [effectiveJoinUrl]);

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
        // Ignore deck list fetch errors so TV lobby remains usable
      }
    };
    void loadDecks();
    return () => {
      cancelled = true;
    };
  }, [room?.phase, isSignedIn, getToken]);

  const sortedPlayers = useMemo(() => {
    if (!room) return [];
    return [...room.players].sort((a, b) => b.score - a.score);
  }, [room]);

  if (error) {
    return <main className="home-container"><div className="error-banner">{error}</div></main>;
  }

  if (!room) {
    return <main className="home-container"><h2>Tworzenie pokoju na TV...</h2></main>;
  }

  const startGame = () => {
    getSocket().emit('room:start', room.code, (res: { ok: boolean; error?: string }) => {
      if (!res.ok && res.error) setError(res.error);
    });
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
      {
        code: room.code,
        include: !room.includeDefaultBank
      },
      (res?: { ok: boolean; error?: string }) => {
        if (res && !res.ok && res.error) {
          setDeckError(res.error);
        }
      }
    );
  };

  const addedDeckIds = new Set(room.addedDecks.map((d) => d.id));
  const addableDecks = decks.filter((d) => !addedDeckIds.has(d.id));
  const showDeckPoolPanel = HAS_CLERK || room.addedDecks.length > 0;

  const deckPoolPanel = showDeckPoolPanel ? (
    <div className="room-decks-panel">
      <div className="room-decks-header">
        <span>✨ Własne quizy w pokoju</span>
        {room.addedDecks.length > 0 && (
          <button
            type="button"
            className={`tv-default-bank-toggle ${room.includeDefaultBank ? 'active' : ''}`}
            onClick={toggleDefaultBank}
          >
            📚 Domyślne: {room.includeDefaultBank ? 'WŁ' : 'WYŁ'}
          </button>
        )}
      </div>

      {deckError && <div className="room-decks-error">{deckError}</div>}

      {room.addedDecks.length > 0 && (
        <div className="room-decks-chips">
          {room.addedDecks.map((deck) => (
            <span key={deck.id} className="room-deck-pill">
              <span>
                ✨ {deck.name} <small>({deck.addedByName})</small>
              </span>
              <button
                type="button"
                className="room-deck-remove"
                aria-label={`Usuń quiz ${deck.name}`}
                onClick={() => removeDeck(deck.id)}
              >
                ✕
              </button>
            </span>
          ))}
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
        <div className="room-decks-options">
          <div className="room-decks-option">
            <strong>📱 Z telefonu</strong>
            <span>Dołącz do pokoju, zaloguj się i dorzuć swój quiz w lobby.</span>
          </div>
          <div className="room-decks-option">
            <strong>📺 Na tym ekranie</strong>
            <UnifiedAuthModalButton className="room-decks-signin-btn">
              🔑 Zaloguj się tutaj
            </UnifiedAuthModalButton>
          </div>
        </div>
      )}

      {isSignedIn && decks.length === 0 && (
        <p className="room-decks-hint">
          Nie masz jeszcze własnych quizów. Stwórz je w{' '}
          <a href="/decks" target="_blank" rel="noopener noreferrer">
            Studio Pytań (/decks)
          </a>{' '}
          albo poproś innego gracza o dorzucenie quizu z telefonu.
        </p>
      )}

      {isSignedIn && addableDecks.length > 0 && (
        <p className="room-decks-hint">
          Kliknij quiz powyżej, aby dodać go do puli pokoju — inni gracze też mogą dorzucić swoje pytania z telefonu.
        </p>
      )}

      {isSignedIn && decks.length > 0 && addableDecks.length === 0 && (
        <p className="room-decks-hint">
          Wszystkie Twoje quizy są już w pokoju — inni gracze też mogą dorzucić swoje z telefonu.
        </p>
      )}
    </div>
  ) : null;

  const restart = () => {
    getSocket().emit('room:restart', room.code);
  };

  return (
    <main className="studio-stage tv-screen">
      <div className="stage-beams" aria-hidden="true" />
      <header className="tv-header">
        <div className="tv-brand-pill">
          <span className="tv-brand-star">★</span> KTO TO WIE
        </div>

        {room.round > 0 && (
          <div className="tv-rounds-indicator">
            <span className="tv-rounds-label">
              RUNDA {room.round} / {room.totalRounds}
            </span>
            <div className="round-dots">
              {Array.from({ length: room.totalRounds }).map((_, i) => (
                <span
                  key={i}
                  className={`round-dot ${i + 1 < room.round ? 'done' : i + 1 === room.round ? 'current' : ''}`}
                />
              ))}
            </div>
          </div>
        )}

        <div className="tv-code-pill">
          POKÓJ <span className="tv-room-code">{room.code}</span>
        </div>
      </header>

      {room.phase === 'LOBBY' && (
        <section className="tv-lobby-grid">
          <div className="tv-qr-card">
            <span className="join-step">KROK 1 · POŁĄCZ TELEFONY</span>
            <h1 className="tv-join-title">Czas na show!</h1>
            <p className="tv-join-description">Zeskanuj kod telefonem lub wpisz kod pokoju.</p>
            {qrDataUrl && <img className="tv-qr-img" src={qrDataUrl} alt="Kod QR do dołączenia" />}
            <span className="join-step">KOD POKOJU</span>
            <div className="tv-code-huge">{room.code}</div>
            <div className="tv-url-hint">{effectiveJoinUrl}</div>
            <a
              className="tv-url-hint"
              href={effectiveJoinUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--gold)', fontWeight: 700, textDecoration: 'underline' }}
            >
              Grasz bez TV na tym urządzeniu? Otwórz kontroler w nowej karcie →
            </a>
          </div>

          <div className="tv-players-panel">
            <h1 className="tv-phase-title" style={{ textAlign: 'left' }}>
              Zawodnicy w studiu ({room.players.length}/{MAX_PLAYERS})
            </h1>

            {room.players.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontSize: '1.2rem' }}>
                Czekam na pierwszego gracza... Zeskanuj QR telefonem w tej samej sieci Wi-Fi.
              </p>
            ) : (
              <div className="player-grid">
                {room.players.map((p) => {
                  const avatar = getAvatar(p.avatarId);
                  return (
                    <div key={p.id} className={`player-card ${p.connected ? 'ready' : 'offline'}`}>
                      <div className="avatar-circle" style={{ background: avatar.color }}>
                        {avatar.emoji}
                      </div>
                      <div className="player-name">{p.name}</div>
                      <div className="player-sub">{!p.connected ? 'Rozłączony' : p.isHost ? '👑 Host' : 'Gotowy'}</div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="tv-lobby-controls">
              <div className="rounds-picker">
                <label className="rounds-slider-label" htmlFor="tv-lobby-rounds">
                  Rundy: <strong className="rounds-slider-value">{room.totalRounds}</strong>
                </label>
                <div className="rounds-slider-wrap">
                  <span>1</span>
                  <input
                    id="tv-lobby-rounds"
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
            </div>

            {deckPoolPanel}

            <div className="categories-picker">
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

            <div>
              <button
                className="btn-primary"
                disabled={room.players.length === 0 || room.enabledCategoryIds.length === 0}
                onClick={startGame}
              >
                🚀 Rozpocznij grę
              </button>
            </div>
          </div>
        </section>
      )}

      {room.phase === 'VOTING' && (
        <section className="tv-center-stage">
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />
          <h1 className="tv-phase-title">🗳️ Głosowanie na kategorię!</h1>
          <div className="vote-cards">
            {room.votingOptions.map((cat) => {
              const totalVotes = Math.max(
                1,
                room.votingOptions.reduce((sum, c) => sum + c.voteCount, 0)
              );
              const pct = Math.round((cat.voteCount / totalVotes) * 100);
              return (
                <div key={cat.id} className={`vote-card ${cat.voteCount > 0 ? 'has-votes' : ''}`}>
                  <div className="vote-emoji">{cat.emoji}</div>
                  <div className="vote-name">{cat.name}</div>
                  <div className="vote-bar-track">
                    <div className="vote-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="vote-count">
                    {cat.voteCount} {cat.voteCount === 1 ? 'głos' : 'głosów'}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="tv-status-strip">
            {room.players.map((p) => (
              <div key={p.id} className={`status-pill ${p.hasVoted ? 'done' : ''}`}>
                <span>{getAvatar(p.avatarId).emoji}</span>
                <span>{p.name}</span>
                <span>{p.hasVoted ? '✅' : '⏳'}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {room.phase === 'POWERUP_SELECT' && (
        <section className="tv-center-stage">
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />
          <div className="tv-badge">Wybrana kategoria: {room.selectedCategory}</div>
          <h1 className="tv-phase-title">⚡ Czas na przeszkadzajki!</h1>
          <p style={{ color: 'var(--muted)', fontSize: '1.25rem', margin: 0 }}>
            Gracze wybierają na telefonach, komu rzucić Mróz, Szlam lub Bombę...
          </p>
          <div className="tv-status-strip">
            {room.players.map((p) => (
              <div key={p.id} className={`status-pill ${p.hasPickedPowerUp ? 'done' : ''}`}>
                <span>{getAvatar(p.avatarId).emoji}</span>
                <span>{p.name}</span>
                <span>{p.hasPickedPowerUp ? '🎯 Gotowy' : '🤔 Celuje...'}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {(room.phase === 'QUESTION' || room.phase === 'REVEAL') && room.currentQuestion && (
        <section className="tv-center-stage">
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />
          <div className="tv-badge">{room.currentQuestion.category}</div>
          <div className="tv-question-box">{room.currentQuestion.question}</div>

          <div className="tv-options-grid">
            {room.currentQuestion.options.map((opt, idx) => {
              const isReveal = room.phase === 'REVEAL';
              const isCorrect = isReveal && room.currentQuestion?.correctIndex === idx;
              const isDimmed = isReveal && !isCorrect;
              return (
                <div
                  key={idx}
                  className={`tv-option opt-${idx} ${isCorrect ? 'correct' : ''} ${isDimmed ? 'dimmed' : ''}`}
                >
                  <div className="opt-letter">{LETTERS[idx]}</div>
                  <div>{opt}</div>
                </div>
              );
            })}
          </div>

          <div className="tv-status-strip">
            {room.players.map((p) => {
              const hits = p.incomingPowerUps.map((pu) => POWERUP_INFO[pu.type].emoji).join('');
              return (
                <div
                  key={p.id}
                  className={`status-pill ${p.hasAnswered ? 'done' : ''} ${hits ? 'hit' : ''}`}
                >
                  <span>{getAvatar(p.avatarId).emoji}</span>
                  <span>{p.name}</span>
                  {hits && <span title="Trafiony przeszkadzajką">{hits}</span>}
                  {room.phase === 'QUESTION' ? (
                    <span>{p.hasAnswered ? '🔒' : '⏳'}</span>
                  ) : (
                    <span>
                      {p.lastAnswerCorrect ? `✅ +${p.lastRoundDelta}` : '❌'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {room.phase === 'PODIUM' && (
        <section className="tv-center-stage">
          <div className="studio-eyebrow">★ WIELKI FINAŁ ★</div>
          <h1 className="tv-phase-title">🏆 Podium Zwycięzców!</h1>

          <div className="podium-stage">
            {[1, 0, 2].map((rankIdx) => {
              const p = sortedPlayers[rankIdx];
              if (!p) return null;
              const avatar = getAvatar(p.avatarId);
              const place = rankIdx + 1;
              return (
                <div key={p.id} className={`podium-col place-${place}`}>
                  {place === 1 && <div className="podium-crown">👑</div>}
                  <div className="avatar-circle podium-avatar" style={{ background: avatar.color }}>
                    {avatar.emoji}
                  </div>
                  <div className="podium-name">{p.name}</div>
                  <div className="podium-score">{p.score} pkt</div>
                  <div className="podium-block">
                    <span>{place === 1 ? '🥇' : place === 2 ? '🥈' : '🥉'}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {sortedPlayers.length > 3 && (
            <div className="leaderboard-list" style={{ marginTop: 8 }}>
              {sortedPlayers.slice(3).map((p, i) => (
                <div key={p.id} className="leaderboard-row">
                  <div className="rank-num">{i + 4}.</div>
                  <span>{getAvatar(p.avatarId).emoji}</span>
                  <div className="player-name">{p.name}</div>
                  <div className="score-val">{p.score} pkt</div>
                </div>
              ))}
            </div>
          )}

          {deckPoolPanel}

          <div className="rounds-picker" style={{ justifyContent: 'center', marginTop: 8 }}>
            <label className="rounds-slider-label" htmlFor="tv-podium-rounds">
              Liczba rund: <strong className="rounds-slider-value">{room.totalRounds}</strong>
            </label>
            <div className="rounds-slider-wrap">
              <span>1</span>
              <input
                id="tv-podium-rounds"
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

          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button className="btn-primary" onClick={restart}>
              🔥 Zagraj jeszcze raz
            </button>
          </div>
        </section>
      )}

      {room.phase === 'LEADERBOARD' && (
        <section className="tv-center-stage">
          <TimerBar endsAt={room.phaseEndsAt} durationMs={room.phaseDurationMs} />
          <h1 className="tv-phase-title">📊 Wyniki po rundzie {room.round}</h1>
          <div className="leaderboard-list">
            {sortedPlayers.map((p, idx) => {
              const avatar = getAvatar(p.avatarId);
              return (
                <div key={p.id} className={`leaderboard-row ${idx === 0 ? 'first' : ''}`}>
                  <div className="rank-num">
                    {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}
                  </div>
                  <div
                    className="avatar-circle"
                    style={{ background: avatar.color, width: 52, height: 52, fontSize: '1.7rem' }}
                  >
                    {avatar.emoji}
                  </div>
                  <div>
                    <div className="player-name" style={{ textAlign: 'left' }}>
                      {p.name}
                    </div>
                    {p.streak >= 2 && (
                      <div className="player-sub">🔥 Seria x{p.streak}</div>
                    )}
                  </div>
                  <div className="score-val">
                    {p.score} pkt
                    {p.lastRoundDelta > 0 && (
                      <span className="delta-badge">+{p.lastRoundDelta}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
