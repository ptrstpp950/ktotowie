import { useState } from 'react';
import { Show, UserButton } from '@clerk/react';
import { UnifiedAuthModalButton } from '../components/UnifiedEmailAuth';

interface McpGuidePageProps {
  onNavigate: (path: string) => void;
}

const HAS_CLERK = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

const EXAMPLE_PROMPTS = [
  'Stwórz w Kto to wie nowy quiz „Kino lat 90.” z 12 pytaniami o średnim poziomie trudności.',
  'Dopisz 10 pytań o polskich górach do mojego quizu rodzinnego w Kto to wie.',
  'Pokaż moje prywatne quizy w Kto to wie i sprawdź, ile mają pytań.'
];

const MCP_TOOLS = [
  { name: 'list_my_decks', desc: 'Wyświetla listę Twoich prywatnych baz pytań.' },
  { name: 'get_deck', desc: 'Pobiera pełną listę kategorii i pytań wybranej bazy.' },
  { name: 'create_deck', desc: 'Tworzy nowy prywatny quiz z kategoriami i pytaniami (A–D).' },
  { name: 'add_questions', desc: 'Dopisuje nowe pytania do istniejącej lub nowej kategorii.' },
  { name: 'delete_question', desc: 'Usuwa pojedyncze pytanie z bazy.' },
  { name: 'delete_deck', desc: 'Usuwa całą wybraną bazę pytań.' },
  { name: 'submit_deck_for_review', desc: 'Zgłasza Twoją bazę do weryfikacji przez admina.' }
];

export function McpGuidePage({ onNavigate }: McpGuidePageProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState<number | null>(null);
  const mcpUrl = `${window.location.origin}/mcp`;

  const copyUrl = () => {
    void navigator.clipboard?.writeText(mcpUrl).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    });
  };

  const quickSetupPrompt = `Dodaj zdalny serwer MCP ${mcpUrl} pod nazwą "kto-to-wie" (typ HTTP z OAuth 2.1), połącz się z nim i pomóż mi stworzyć pierwszy quiz.`;
  const [copiedSetupPrompt, setCopiedSetupPrompt] = useState(false);

  const copySetupPrompt = () => {
    void navigator.clipboard?.writeText(quickSetupPrompt).then(() => {
      setCopiedSetupPrompt(true);
      setTimeout(() => setCopiedSetupPrompt(false), 2000);
    });
  };

  const copyPrompt = (text: string, idx: number) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedPrompt(idx);
      setTimeout(() => setCopiedPrompt(null), 1800);
    });
  };

  const jsonSnippet = JSON.stringify(
    {
      mcpServers: {
        'kto-to-wie': {
          type: 'http',
          url: mcpUrl
        }
      }
    },
    null,
    2
  );

  return (
    <main className="studio-stage home-page mcp-guide-page">
      <div className="stage-beams" aria-hidden="true" />
      <div className="home-shell">
        <header className="home-nav">
          <button type="button" className="home-logo mcp-logo-btn" onClick={() => onNavigate('/')}>
            <span className="home-logo-icon" aria-hidden="true">★</span>
            <span>KTO TO WIE</span>
          </button>
          <div className="home-nav-actions">
            <button type="button" className="mcp-nav-link" onClick={() => onNavigate('/')}>
              Start
            </button>
            <button type="button" className="mcp-nav-link" onClick={() => onNavigate('/decks')}>
              Własne bazy
            </button>
            {HAS_CLERK && (
              <>
                <Show when="signed-out">
                  <UnifiedAuthModalButton className="home-login">
                    Zaloguj się
                  </UnifiedAuthModalButton>
                </Show>
                <Show when="signed-in">
                  <UserButton />
                </Show>
              </>
            )}
          </div>
        </header>

        <section className="home-intro mcp-guide-hero" aria-labelledby="mcp-title">
          <div className="home-intro-copy">
            <span className="home-kicker">★ SERWER MCP · OAUTH 2.1</span>
            <h1 id="mcp-title">
              Twórz quizy<br />
              <span>z pomocą AI!</span>
            </h1>
            <p>
              Podłącz Claude, ChatGPT, Cursor albo Copilota bezpośrednio do swojego konta w{' '}
              <strong>Kto to wie</strong>. Bez kopiowania tokenów — logujesz się zwykłym kodem z e-maila.
            </p>
            <div className="mcp-endpoint-box">
              <code className="mcp-endpoint-code">{mcpUrl}</code>
              <button type="button" className="mcp-endpoint-copy" onClick={copyUrl}>
                {copiedUrl ? 'Skopiowano!' : 'Kopiuj adres'}
              </button>
            </div>
          </div>

          <div className="home-how">
            <span className="home-section-label">JAK PODŁĄCZYĆ?</span>
            <h2>Trzy szybkie kroki</h2>
            <ol>
              <li>
                <span>1</span>
                <div>
                  <strong>Wklej adres serwera MCP</strong>
                  <small>Dodaj <code>{mcpUrl}</code> w ustawieniach MCP swojego czatu AI.</small>
                </div>
              </li>
              <li>
                <span>2</span>
                <div>
                  <strong>Zaloguj się przez OAuth 2.1</strong>
                  <small>Otworzy się okno logowania — wpisz e-mail i 6-cyfrowy kod (bez hasła).</small>
                </div>
              </li>
              <li>
                <span>3</span>
                <div>
                  <strong>Poproś AI o pytania!</strong>
                  <small>Nowe quizy od razu pojawią się w Studio Pytań i w Lobby gry.</small>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section className="home-play mcp-guide-section" aria-labelledby="clients-title">
          <div className="home-section-heading">
            <div>
              <span className="home-section-label">KONFIGURACJA</span>
              <h2 id="clients-title">Jak podłączyć AI?</h2>
            </div>
            <p>W narzędziach z agentem wystarczy jeden prompt — w przeglądarce wklej adres w ustawieniach.</p>
          </div>

          <button type="button" className="mcp-prompt-chip mcp-quick-setup" onClick={copySetupPrompt}>
            <div>
              <strong>⚡ Najszybciej (Copilot, Claude Code, Cursor): wklej ten prompt</strong>
              <span>„{quickSetupPrompt}”</span>
            </div>
            <small>{copiedSetupPrompt ? 'Skopiowano ✓' : 'Kopiuj prompt'}</small>
          </button>

          <div className="mcp-clients-grid">
            <article className="mcp-client-card mcp-client-card--mint">
              <strong>Claude (web / desktop)</strong>
              <p>
                Czat w przeglądarce nie zmienia sam swoich ustawień — wejdź w{' '}
                <strong>Settings → Connectors → Add custom connector</strong>, wklej{' '}
                <code>{mcpUrl}</code> i kliknij <em>Connect</em>.
              </p>
              <small>CLI: <code>claude mcp add --transport http kto-to-wie {mcpUrl}</code></small>
            </article>

            <article className="mcp-client-card mcp-client-card--gold">
              <strong>ChatGPT (web)</strong>
              <p>
                W <strong>Settings → Apps &amp; Connectors → Create</strong> podaj nazwę{' '}
                <em>Kto to wie</em>, adres <code>{mcpUrl}</code> i autoryzację <em>OAuth</em>.
              </p>
            </article>

            <article className="mcp-client-card mcp-client-card--sky">
              <strong>Cursor / VS Code / Copilot CLI</strong>
              <p>Wklej prompt wyżej albo dodaj ręcznie do pliku MCP:</p>
              <pre className="mcp-json-snippet">{jsonSnippet}</pre>
            </article>
          </div>
        </section>

        <section className="home-play mcp-guide-section" aria-labelledby="prompts-title">
          <div className="home-section-heading">
            <div>
              <span className="home-section-label">PRZYKŁADY</span>
              <h2 id="prompts-title">Co napisać do AI?</h2>
            </div>
            <p>Kliknij przykład, żeby go skopiować i wkleić w czacie.</p>
          </div>

          <div className="mcp-prompts-list">
            {EXAMPLE_PROMPTS.map((prompt, idx) => (
              <button
                key={prompt}
                type="button"
                className="mcp-prompt-chip"
                onClick={() => copyPrompt(prompt, idx)}
              >
                <span>„{prompt}”</span>
                <small>{copiedPrompt === idx ? 'Skopiowano ✓' : 'Kopiuj'}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="home-play mcp-guide-section" aria-labelledby="tools-title">
          <div className="home-section-heading">
            <div>
              <span className="home-section-label">NARZĘDZIA MCP</span>
              <h2 id="tools-title">Co potrafi serwer?</h2>
            </div>
            <p>Każde wywołanie ma dostęp wyłącznie do Twoich prywatnych baz pytań.</p>
          </div>

          <div className="mcp-tools-grid">
            {MCP_TOOLS.map((tool) => (
              <div key={tool.name} className="mcp-tool-item">
                <code>{tool.name}</code>
                <span>{tool.desc}</span>
              </div>
            ))}
          </div>

          <button type="button" className="home-launch home-launch-decks" onClick={() => onNavigate('/decks')}>
            <span className="home-launch-icon" aria-hidden="true">✨</span>
            <span className="home-launch-content">
              <strong>Przejdź do moich baz pytań</strong>
              <small>Zobacz i edytuj swoje quizy w Studio Pytań (/decks)</small>
            </span>
            <span className="home-launch-arrow" aria-hidden="true">→</span>
          </button>
        </section>

        <footer className="home-footer">
          ★ KTO TO WIE <span>Wiedza smakuje lepiej razem.</span>
        </footer>
      </div>
    </main>
  );
}
