import { useCallback, useEffect, useState } from 'react';
import {
  Show,
  useAuth,
  UserButton,
  useUser
} from '@clerk/react';
import type { CustomDeck, CustomDeckSummary } from '../../../shared/types';
import { UnifiedEmailAuthForm } from '../components/UnifiedEmailAuth';

interface DecksPageProps {
  onNavigate: (path: string) => void;
}

const HAS_CLERK = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

interface EditableQuestion {
  localKey: string;
  id?: string;
  question: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
}

interface EditableCategory {
  localKey: string;
  id?: string;
  name: string;
  emoji: string;
  questions: EditableQuestion[];
}

const LETTERS = ['A', 'B', 'C', 'D'] as const;
const EMOJI_PRESETS = ['📚', '🎬', '🎵', '⚽', '🌍', '🧪', '🎮', '🍕', '🏛️', '🚀', '🐾', '💡'];

function makeLocalKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyQuestion(): EditableQuestion {
  return {
    localKey: makeLocalKey(),
    question: '',
    options: ['', '', '', ''],
    correctIndex: 0
  };
}

function createEmptyCategory(): EditableCategory {
  return {
    localKey: makeLocalKey(),
    name: '',
    emoji: '📚',
    questions: [createEmptyQuestion()]
  };
}

function validateForm(name: string, categories: EditableCategory[]): string | null {
  if (!name.trim()) {
    return 'Podaj nazwę bazy pytań.';
  }
  if (categories.length === 0) {
    return 'Dodaj co najmniej jedną kategorię.';
  }
  for (let cIdx = 0; cIdx < categories.length; cIdx++) {
    const cat = categories[cIdx];
    const catLabel = cat.name.trim() || `#${cIdx + 1}`;
    if (!cat.name.trim()) {
      return `Kategoria #${cIdx + 1} musi mieć nazwę.`;
    }
    if (cat.questions.length === 0) {
      return `Kategoria „${catLabel}” musi zawierać co najmniej 1 pytanie.`;
    }
    for (let qIdx = 0; qIdx < cat.questions.length; qIdx++) {
      const q = cat.questions[qIdx];
      if (!q.question.trim()) {
        return `Wpisz treść pytania #${qIdx + 1} w kategorii „${catLabel}”.`;
      }
      for (let oIdx = 0; oIdx < 4; oIdx++) {
        if (!q.options[oIdx].trim()) {
          return `Wpisz odpowiedź ${LETTERS[oIdx]} w pytaniu #${qIdx + 1} (kategoria „${catLabel}”).`;
        }
      }
    }
  }
  return null;
}

export function DecksPage({ onNavigate }: DecksPageProps) {
  if (!HAS_CLERK) {
    return (
      <main className="studio-stage decks-page">
        <div className="stage-beams" aria-hidden="true" />
        <div className="decks-shell">
          <header className="decks-header">
            <button
              type="button"
              className="btn-secondary decks-back-btn"
              onClick={() => onNavigate('/')}
            >
              ← Strona główna
            </button>
            <div className="decks-title-group">
              <div className="studio-eyebrow">★ STUDIO PYTAŃ ★</div>
              <h1 className="decks-title">Własne bazy pytań</h1>
            </div>
          </header>
          <section className="auth-card-wrap">
            <div className="card auth-card">
              <div className="auth-card-icon">⚙️</div>
              <h2 className="auth-card-title">Logowanie nie jest skonfigurowane</h2>
              <p className="auth-card-subtitle">
                Aby tworzyć i zapisywać własne bazy pytań, ustaw zmienną{' '}
                <code>VITE_CLERK_PUBLISHABLE_KEY</code>. Gra na TV i telefonach działa bez logowania.
              </p>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return <DecksPageWithClerk onNavigate={onNavigate} />;
}

function DecksPageWithClerk({ onNavigate }: DecksPageProps) {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();

  const [decks, setDecks] = useState<CustomDeckSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<'list' | 'edit'>('list');
  const [editingId, setEditingId] = useState<string | null>(null);

  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formCategories, setFormCategories] = useState<EditableCategory[]>([createEmptyCategory()]);

  const [saving, setSaving] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [mcpCopied, setMcpCopied] = useState(false);

  const mcpUrl = `${window.location.origin}/mcp`;
  const handleCopyMcpUrl = () => {
    void navigator.clipboard?.writeText(mcpUrl).then(() => {
      setMcpCopied(true);
      setTimeout(() => setMcpCopied(false), 2000);
    });
  };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const getAuthHeaders = useCallback(
    async (extra?: Record<string, string>): Promise<HeadersInit> => {
      const token = await getToken();
      return {
        ...(extra ?? {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      };
    },
    [getToken]
  );

  const loadDecks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/decks', { headers });
      const data = (await res.json()) as { decks?: CustomDeckSummary[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? 'Nie udało się pobrać listy baz.');
      }
      setDecks(data.decks ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd połączenia z serwerem.');
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    if (!isLoaded) return;
    if (isSignedIn) {
      void loadDecks();
    } else {
      setDecks([]);
      setMode('list');
      setEditingId(null);
    }
  }, [isLoaded, isSignedIn, loadDecks]);

  const openNewEditor = () => {
    setEditingId(null);
    setFormName('');
    setFormDescription('');
    setFormCategories([createEmptyCategory()]);
    setError(null);
    setNotice(null);
    setMode('edit');
  };

  const openEditDeck = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/decks/${encodeURIComponent(id)}`, { headers });
      const data = (await res.json()) as { deck?: CustomDeck; error?: string };
      if (!res.ok || !data.deck) {
        throw new Error(data.error ?? 'Nie udało się wczytać bazy pytań.');
      }
      const deck = data.deck;
      setEditingId(deck.id);
      setFormName(deck.name);
      setFormDescription(deck.description ?? '');
      setFormCategories(
        deck.categories.map((cat) => ({
          localKey: makeLocalKey(),
          id: cat.id,
          name: cat.name,
          emoji: cat.emoji || '📚',
          questions: cat.questions.map((q) => ({
            localKey: makeLocalKey(),
            id: q.id,
            question: q.question,
            options: [...q.options] as [string, string, string, string],
            correctIndex: q.correctIndex
          }))
        }))
      );
      setMode('edit');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wczytać bazy pytań.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/decks/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? 'Nie udało się usunąć bazy pytań.');
      }
      setConfirmDeleteId(null);
      setNotice('Baza pytań została usunięta.');
      await loadDecks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć bazy pytań.');
    }
  };

  const handleSubmitToAdmin = async (id: string) => {
    setError(null);
    setNotice(null);
    setSubmittingId(id);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/decks/${encodeURIComponent(id)}/submit`, {
        method: 'POST',
        headers
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        deck?: CustomDeck;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error ?? 'Nie udało się zgłosić bazy do admina.');
      }
      const submittedAt = data.deck?.submittedToAdminAt ?? Date.now();
      setDecks((prev) =>
        prev.map((d) => (d.id === id ? { ...d, submittedToAdminAt: submittedAt } : d))
      );
      setNotice('Baza została zgłoszona do admina.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zgłosić bazy do admina.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const validationError = validateForm(formName, formCategories);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: formName.trim(),
        description: formDescription.trim() || undefined,
        categories: formCategories.map((cat) => ({
          ...(cat.id ? { id: cat.id } : {}),
          name: cat.name.trim(),
          emoji: cat.emoji.trim() || '📚',
          questions: cat.questions.map((q) => ({
            ...(q.id ? { id: q.id } : {}),
            question: q.question.trim(),
            options: q.options.map((o) => o.trim()),
            correctIndex: q.correctIndex
          }))
        }))
      };

      const url = editingId ? `/api/decks/${encodeURIComponent(editingId)}` : '/api/decks';
      const method = editingId ? 'PUT' : 'POST';
      const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(payload)
      });
      const data = (await res.json()) as { deck?: CustomDeck; error?: string };
      if (!res.ok || !data.deck) {
        throw new Error(data.error ?? 'Nie udało się zapisać bazy pytań.');
      }

      setNotice(
        editingId
          ? `Zapisano zmiany w bazie „${data.deck.name}”.`
          : `Utworzono nową bazę „${data.deck.name}”.`
      );
      setMode('list');
      setEditingId(null);
      await loadDecks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Błąd zapisu bazy pytań.');
    } finally {
      setSaving(false);
    }
  };

  const updateCategory = (catKey: string, updater: (cat: EditableCategory) => EditableCategory) => {
    setFormCategories((prev) => prev.map((c) => (c.localKey === catKey ? updater(c) : c)));
  };

  const removeCategory = (catKey: string) => {
    setFormCategories((prev) => (prev.length > 1 ? prev.filter((c) => c.localKey !== catKey) : prev));
  };

  const addQuestion = (catKey: string) => {
    updateCategory(catKey, (cat) => ({
      ...cat,
      questions: [...cat.questions, createEmptyQuestion()]
    }));
  };

  const removeQuestion = (catKey: string, qKey: string) => {
    updateCategory(catKey, (cat) => ({
      ...cat,
      questions: cat.questions.length > 1 ? cat.questions.filter((q) => q.localKey !== qKey) : cat.questions
    }));
  };

  const updateQuestion = (
    catKey: string,
    qKey: string,
    updater: (q: EditableQuestion) => EditableQuestion
  ) => {
    updateCategory(catKey, (cat) => ({
      ...cat,
      questions: cat.questions.map((q) => (q.localKey === qKey ? updater(q) : q))
    }));
  };

  const totalDraftQuestions = formCategories.reduce((sum, c) => sum + c.questions.length, 0);
  const userLabel =
    user?.primaryEmailAddress?.emailAddress ??
    user?.fullName ??
    user?.username ??
    'Twórca';

  return (
    <main className="studio-stage decks-page">
      <div className="stage-beams" aria-hidden="true" />
      <div className="decks-shell">
        <header className="decks-header">
          <button
            type="button"
            className="btn-secondary decks-back-btn"
            onClick={() => (mode === 'edit' ? setMode('list') : onNavigate('/'))}
          >
            {mode === 'edit' ? '← Lista baz' : '← Strona główna'}
          </button>

          <div className="decks-title-group">
            <div className="studio-eyebrow">★ STUDIO PYTAŃ ★</div>
            <h1 className="decks-title">
              {!isSignedIn
                ? 'Studio Pytań'
                : mode === 'list'
                  ? 'Własne bazy pytań'
                  : editingId
                    ? 'Edytuj bazę pytań'
                    : 'Nowa baza pytań'}
            </h1>
          </div>

          <Show when="signed-in">
            <div className="decks-user-bar">
              <span className="decks-user-badge" title={userLabel}>
                👤 {userLabel}
              </span>
              <UserButton />
              {mode === 'list' && (
                <button type="button" className="btn-primary decks-new-btn" onClick={openNewEditor}>
                  ➕ Nowa baza pytań
                </button>
              )}
            </div>
          </Show>
        </header>

        {notice && <div className="success-banner">✅ {notice}</div>}
        {error && <div className="error-banner">⚠️ {error}</div>}

        {!isLoaded ? (
          <div className="card decks-empty">Sprawdzanie sesji...</div>
        ) : (
          <>
            <Show when="signed-out">
              <section className="auth-card-wrap">
                <div className="card auth-card">
                  <div className="auth-card-icon">✨</div>
                  <h2 className="auth-card-title">Zaloguj się jako twórca baz pytań</h2>
                  <p className="auth-card-subtitle">
                    Gracze na telewizorze i telefonach <strong>nie potrzebują konta</strong> —
                    dołączają kodem pokoju lub QR. Zaloguj się, aby tworzyć własne zestawy pytań
                    ręcznie lub automatycznie przez <strong>AI (MCP: {mcpUrl})</strong>.
                  </p>
                  <div className="auth-actions">
                    <UnifiedEmailAuthForm />
                  </div>
                </div>
              </section>
            </Show>

            <Show when="signed-in">
              {mode === 'list' ? (
                <section className="decks-list-section">
                  <div className="card mcp-promo-card">
                    <div className="mcp-promo-head">
                      <div>
                        <span className="mcp-promo-badge">🤖 NOWOŚĆ · MCP + OAuth 2.1</span>
                        <h2 className="mcp-promo-title">Dodawaj pytania przez AI (Claude, ChatGPT, Cursor, Copilot)</h2>
                        <p className="mcp-promo-desc">
                          Podłącz swój ulubiony czat AI bezpośrednio do swojego konta w <strong>Kto to wie</strong>.
                          Wklej poniższy adres serwera MCP, zaloguj się mailem i poproś np.:
                          <em> „Utwórz quiz o filmach lat 90. z 15 pytaniami”</em> — pojawi się tutaj automatycznie.
                        </p>
                      </div>
                    </div>
                    <div className="mcp-url-row">
                      <code className="mcp-url-code">{mcpUrl}</code>
                      <button type="button" className="btn-secondary mcp-copy-btn" onClick={handleCopyMcpUrl}>
                        {mcpCopied ? '✅ Skopiowano!' : '📋 Kopiuj adres MCP'}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary mcp-copy-btn"
                        onClick={() => onNavigate('/mcp')}
                      >
                        📖 Instrukcja →
                      </button>
                    </div>
                    <p className="mcp-promo-tools">
                      Dostępne narzędzia: <code>list_my_decks</code> · <code>create_deck</code> ·{' '}
                      <code>add_questions</code> · <code>get_deck</code> · <code>delete_question</code> ·{' '}
                      <code>delete_deck</code> · <code>submit_deck_for_review</code>
                    </p>
                  </div>

                  {loading ? (
                    <div className="card decks-empty">Ładowanie baz pytań...</div>
                  ) : decks.length === 0 ? (
                    <div className="card decks-empty">
                      <div style={{ fontSize: '3rem' }}>✨</div>
                      <h2 style={{ margin: 0 }}>Brak własnych baz pytań</h2>
                      <p style={{ color: 'var(--muted)', margin: 0, maxWidth: 460 }}>
                        Stwórz własny zestaw pytań na urodziny, wieczór ze znajomymi lub firmową integrację,
                        a potem wybierz go w lobby na TV lub telefonie Hosta.
                      </p>
                      <button type="button" className="btn-primary" onClick={openNewEditor}>
                        ➕ Stwórz pierwszą bazę
                      </button>
                    </div>
                  ) : (
                    <div className="decks-grid">
                      {decks.map((deck) => (
                        <article key={deck.id} className="card deck-card">
                          <div className="deck-card-head">
                            <h2 className="deck-card-name">{deck.name}</h2>
                            <div className="deck-stats">
                              <span className="deck-stat-pill">🗂️ {deck.categoryCount} kat.</span>
                              <span className="deck-stat-pill">❓ {deck.questionCount} pyt.</span>
                            </div>
                          </div>

                          {deck.description && <p className="deck-card-desc">{deck.description}</p>}

                          <div className="deck-card-actions">
                            <button
                              type="button"
                              className="btn-secondary deck-action-btn"
                              onClick={() => void openEditDeck(deck.id)}
                            >
                              ✏️ Edytuj
                            </button>

                            {deck.submittedToAdminAt ? (
                              <button
                                type="button"
                                className="deck-submitted-btn"
                                disabled
                              >
                                ✅ Zgłoszono do admina
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="deck-submit-btn"
                                disabled={submittingId === deck.id}
                                onClick={() => void handleSubmitToAdmin(deck.id)}
                              >
                                {submittingId === deck.id ? 'Wysyłanie...' : '📨 Zgłoś do admina'}
                              </button>
                            )}

                            {confirmDeleteId === deck.id ? (
                              <div className="deck-confirm-row">
                                <button
                                  type="button"
                                  className="deck-danger-btn"
                                  onClick={() => void handleDelete(deck.id)}
                                >
                                  Potwierdź usunięcie
                                </button>
                                <button
                                  type="button"
                                  className="btn-secondary deck-action-btn"
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  Anuluj
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="deck-danger-btn"
                                onClick={() => setConfirmDeleteId(deck.id)}
                              >
                                🗑️ Usuń
                              </button>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              ) : (
          <form className="deck-editor-form" onSubmit={handleSave}>
            <section className="card">
              <div className="deck-editor-meta">
                <label className="deck-field">
                  <span className="deck-label">Nazwa bazy pytań *</span>
                  <input
                    className="input-field"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="np. Quiz urodzinowy Kasi"
                    maxLength={80}
                  />
                </label>

                <label className="deck-field">
                  <span className="deck-label">Opis (opcjonalnie)</span>
                  <input
                    className="input-field"
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    placeholder="Krótki opis tematyki pytań..."
                    maxLength={160}
                  />
                </label>
              </div>

              <div className="deck-draft-summary">
                Kategorie: <strong>{formCategories.length}</strong> · Pytania:{' '}
                <strong>{totalDraftQuestions}</strong>
              </div>
            </section>

            {formCategories.map((cat, cIdx) => (
              <section key={cat.localKey} className="card deck-category-card">
                <div className="deck-category-head">
                  <span className="deck-cat-badge">Kategoria #{cIdx + 1}</span>
                  <button
                    type="button"
                    className="deck-remove-btn"
                    disabled={formCategories.length <= 1}
                    onClick={() => removeCategory(cat.localKey)}
                  >
                    ✕ Usuń kategorię
                  </button>
                </div>

                <div className="deck-category-fields">
                  <label className="deck-field deck-emoji-field">
                    <span className="deck-label">Emoji</span>
                    <input
                      className="input-field deck-emoji-input"
                      value={cat.emoji}
                      onChange={(e) =>
                        updateCategory(cat.localKey, (curr) => ({ ...curr, emoji: e.target.value }))
                      }
                      maxLength={8}
                    />
                  </label>

                  <label className="deck-field" style={{ flex: 1 }}>
                    <span className="deck-label">Nazwa kategorii *</span>
                    <input
                      className="input-field"
                      value={cat.name}
                      onChange={(e) =>
                        updateCategory(cat.localKey, (curr) => ({ ...curr, name: e.target.value }))
                      }
                      placeholder="np. Filmy lat 90."
                      maxLength={60}
                    />
                  </label>
                </div>

                <div className="emoji-preset-row">
                  {EMOJI_PRESETS.map((em) => (
                    <button
                      type="button"
                      key={em}
                      className={`emoji-preset-btn ${cat.emoji === em ? 'active' : ''}`}
                      onClick={() =>
                        updateCategory(cat.localKey, (curr) => ({ ...curr, emoji: em }))
                      }
                    >
                      {em}
                    </button>
                  ))}
                </div>

                <div className="deck-questions-list">
                  {cat.questions.map((q, qIdx) => (
                    <div key={q.localKey} className="deck-question-box">
                      <div className="deck-question-head">
                        <span className="deck-q-label">Pytanie #{qIdx + 1}</span>
                        <button
                          type="button"
                          className="deck-remove-btn"
                          disabled={cat.questions.length <= 1}
                          onClick={() => removeQuestion(cat.localKey, q.localKey)}
                        >
                          ✕ Usuń
                        </button>
                      </div>

                      <input
                        className="input-field"
                        value={q.question}
                        onChange={(e) =>
                          updateQuestion(cat.localKey, q.localKey, (curr) => ({
                            ...curr,
                            question: e.target.value
                          }))
                        }
                        placeholder="Wpisz treść pytania..."
                      />

                      <div className="deck-options-grid">
                        {LETTERS.map((letter, oIdx) => {
                          const isCorrect = q.correctIndex === oIdx;
                          return (
                            <div
                              key={letter}
                              className={`deck-option-row ${isCorrect ? 'is-correct' : ''}`}
                            >
                              <button
                                type="button"
                                className={`deck-correct-btn ${isCorrect ? 'active' : ''}`}
                                title="Oznacz jako poprawną odpowiedź"
                                onClick={() =>
                                  updateQuestion(cat.localKey, q.localKey, (curr) => ({
                                    ...curr,
                                    correctIndex: oIdx as 0 | 1 | 2 | 3
                                  }))
                                }
                              >
                                {isCorrect ? `✓ ${letter}` : letter}
                              </button>
                              <input
                                className="input-field deck-option-input"
                                value={q.options[oIdx]}
                                onChange={(e) =>
                                  updateQuestion(cat.localKey, q.localKey, (curr) => {
                                    const nextOpts = [...curr.options] as [
                                      string,
                                      string,
                                      string,
                                      string
                                    ];
                                    nextOpts[oIdx] = e.target.value;
                                    return { ...curr, options: nextOpts };
                                  })
                                }
                                placeholder={`Odpowiedź ${letter}`}
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  className="btn-secondary deck-add-btn"
                  onClick={() => addQuestion(cat.localKey)}
                >
                  ➕ Dodaj pytanie do tej kategorii
                </button>
              </section>
            ))}

            <div className="deck-editor-footer">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setFormCategories((prev) => [...prev, createEmptyCategory()])}
              >
                ➕ Dodaj kategorię
              </button>

              <div className="deck-editor-submit-group">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={saving}
                  onClick={() => setMode('list')}
                >
                  Anuluj
                </button>
                <button type="submit" className="btn-primary" disabled={saving}>
                  {saving ? 'Zapisywanie...' : '💾 Zapisz bazę'}
                </button>
              </div>
            </div>
          </form>
              )}
            </Show>
          </>
        )}
      </div>
    </main>
  );
}
