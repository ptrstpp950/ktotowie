import { Show, UserButton } from '@clerk/react';
import { useRef } from 'react';
import { UnifiedAuthModalButton } from '../components/UnifiedEmailAuth';

interface HomePageProps {
  onNavigate: (path: string) => void;
}

const HAS_CLERK = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

const FAQ = [
  {
    question: 'Jak rozpocząć grę?',
    answer: 'Otwórz ekran TV, a następnie zeskanuj telefonem kod QR lub wpisz kod pokoju w kontrolerze. Pierwszy gracz albo ekran TV może rozpocząć rozgrywkę.'
  },
  {
    question: 'Czy mogę zagrać bez telewizora?',
    answer: 'Tak. Jako wspólny ekran wystarczy laptop lub tablet, a jeśli macie tylko telefony — jedna osoba otwiera ekran TV (/tv) w jednej karcie, żeby utworzyć pokój i spisać 4-znakowy kod, po czym dołącza w drugiej karcie na /join. Wszystkie pytania, odpowiedzi, timer i wyniki widać bezpośrednio na telefonach graczy.'
  },
  {
    question: 'Ile osób może grać?',
    answer: 'W jednym pokoju może grać do 10 osób. Każdy gracz dołącza na swoim telefonie.'
  },
  {
    question: 'Czy muszę zakładać konto?',
    answer: 'Nie, do gry na TV i telefonie konto nie jest potrzebne. Logowanie pozwala tworzyć i dodawać własne quizy, gdy jest skonfigurowane.'
  },
  {
    question: 'Czym są przeszkadzajki?',
    answer: 'To psikusy rzucane rywalom przed pytaniem: mróz zamraża odpowiedzi, szlam zasłania ekran, a bomby trzeba rozbroić.'
  },
  {
    question: 'Czy mogę grać własnymi pytaniami?',
    answer: 'Tak. Zalogowani gracze mogą tworzyć własne quizy w Studio Pytań (/decks) i dodawać je do wspólnej puli pokoju.'
  },
  {
    question: 'Czy mogę generować i dodawać pytania przez AI (Claude, ChatGPT, MCP)?',
    answer: 'Tak! Wystawiamy zdalny serwer MCP pod adresem https://ktotowie.pl/mcp z logowaniem OAuth 2.1. Wystarczy wkleić ten adres w Claude, ChatGPT, Cursorze lub Copilocie, zalogować się swoim mailem i poprosić AI o utworzenie quizu — pytania trafią prosto na Twoje konto.'
  },
  {
    question: 'Co zrobić, jeśli telefon nie może się połączyć?',
    answer: 'Sprawdź połączenie z internetem (przy uruchomieniu lokalnym — czy oba urządzenia są w tej samej sieci) i odśwież stronę. Możesz też otworzyć kontroler i wpisać kod pokoju ręcznie.'
  }
];

export function HomePage({ onNavigate }: HomePageProps) {
  const tvDialog = useRef<HTMLDialogElement>(null);
  const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const tvAddress = isLocalhost ? 'http://ADRES-KOMPUTERA:PORT/tv' : `${window.location.origin}/tv`;

  return (
    <main className="studio-stage home-page">
      <div className="stage-beams" aria-hidden="true" />
      <div className="home-shell">
        <header className="home-nav">
          <div className="home-logo">
            <span className="home-logo-icon" aria-hidden="true">★</span>
            <span>KTO TO WIE</span>
          </div>
          <div className="home-nav-actions">
            <button type="button" className="mcp-nav-link" onClick={() => onNavigate('/mcp')}>
              AI / MCP
            </button>
            <a href="#faq">FAQ</a>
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

        <section className="home-intro" aria-labelledby="home-title">
          <div className="home-intro-copy">
            <span className="home-kicker">★ RODZINNY TELETURNIEJ</span>
            <h1 id="home-title">Twój salon.<br /><span>Wielkie show!</span></h1>
            <p>
              Zbierz ekipę, chwyćcie telefony i sprawdźcie, kto wie najwięcej.
              Pytania, emocje i psikusy czekają!
            </p>
            <div className="home-intro-tags">
              <span>📺 Jeden ekran</span>
              <span>📱 Telefony w dłoń</span>
              <span>🎉 Do 10 graczy</span>
              <span>🤖 Własne quizy przez AI (MCP)</span>
            </div>
          </div>
          <div className="home-how">
            <span className="home-section-label">JAK ZACZĄĆ?</span>
            <h2>Trzy kroki do zabawy</h2>
            <ol>
              <li><span>1</span><div><strong>Uruchom ekran TV</strong><small>Na TV, laptopie, tablecie albo w drugiej karcie telefonu.</small></div></li>
              <li><span>2</span><div><strong>Dołącz telefonem</strong><small>Zeskanuj QR lub wpisz kod pokoju.</small></div></li>
              <li><span>3</span><div><strong>Grajcie razem!</strong><small>Wybierajcie kategorie i zdobywajcie punkty.</small></div></li>
            </ol>
          </div>
        </section>

        <section className="home-play" aria-labelledby="play-title">
          <div className="home-section-heading">
            <div><span className="home-section-label">GOTOWI?</span><h2 id="play-title">Wybierz, jak dołączasz</h2></div>
            <p>Ekran TV to scena, a telefon to Twój kontroler.</p>
          </div>
          <div className="home-launchers">
            <button type="button" className="home-launch home-launch-tv" onClick={() => tvDialog.current?.showModal()}>
              <span className="home-launch-icon" aria-hidden="true">📺</span>
              <span className="home-launch-content"><strong>Ekran TV</strong><small>Uruchom studio i utwórz pokój (TV, laptop lub telefon)</small></span>
              <span className="home-launch-arrow" aria-hidden="true">→</span>
            </button>
            <button type="button" className="home-launch home-launch-phone" onClick={() => onNavigate('/join')}>
              <span className="home-launch-icon" aria-hidden="true">📱</span>
              <span className="home-launch-content"><strong>Telefon gracza</strong><small>Wpisz kod i dołącz do gry</small></span>
              <span className="home-launch-arrow" aria-hidden="true">→</span>
            </button>
          </div>
          <button type="button" className="home-launch home-launch-decks" onClick={() => onNavigate('/decks')}>
            <span className="home-launch-icon" aria-hidden="true">✨</span>
            <span className="home-launch-content">
              <strong>Własne bazy pytań</strong>
              <small>Twórz quizy ręcznie lub przez AI (MCP)</small>
            </span>
            <span className="home-launch-arrow" aria-hidden="true">→</span>
          </button>
        </section>

        <section className="home-faq" id="faq" aria-labelledby="faq-title">
          <div className="home-faq-intro">
            <span className="home-section-label">WARTO WIEDZIEĆ</span>
            <h2 id="faq-title">Masz pytania?<br />Mamy odpowiedzi.</h2>
            <p>Wszystko, co potrzebne, żeby zacząć zabawę.</p>
          </div>
          <div className="home-faq-list">
            {FAQ.map(({ question, answer }) => (
              <details key={question}>
                <summary>{question}<span aria-hidden="true">+</span></summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
        <dialog ref={tvDialog} className="home-tv-dialog" aria-labelledby="tv-dialog-title">
          <div className="home-dialog-header">
            <span className="home-launch-icon" aria-hidden="true">📺</span>
            <button type="button" className="home-dialog-close" aria-label="Zamknij" onClick={() => tvDialog.current?.close()}>✕</button>
          </div>
          <span className="home-section-label">CZAS NA SHOW</span>
          <h2 id="tv-dialog-title">Jak wyświetlić grę na TV?</h2>
          <p>Wybierz sposób, który pasuje do Twojego ekranu:</p>
          <ol>
            <li><strong>Przeglądarka na telewizorze:</strong> otwórz na nim <code>{tvAddress}</code>.</li>
            <li><strong>Laptop, tablet lub komputer przy TV:</strong> otwórz grę na tym ekranie, podłącz go przez HDMI albo prześlij kartę w przeglądarce Chrome.</li>
            <li><strong>Bez TV (same telefony):</strong> otwórz <code>/tv</code> w jednej karcie, żeby utworzyć pokój i spisać 4-znakowy kod, a następnie dołącz w drugiej karcie na <code>/join</code>. Pytania, odpowiedzi i wyniki są widoczne na telefonach.</li>
          </ol>
          {isLocalhost && <p className="home-dialog-hint">Zastąp ADRES-KOMPUTERA i PORT adresem aplikacji dostępnym w sieci lokalnej. „localhost” na telewizorze oznacza sam telewizor.</p>}
          <button type="button" className="home-use-tv" onClick={() => { tvDialog.current?.close(); onNavigate('/tv'); }}>
            Użyj tego urządzenia jako TV <span aria-hidden="true">→</span>
          </button>
        </dialog>
        <footer className="home-footer">★ KTO TO WIE <span>Wiedza smakuje lepiej razem.</span></footer>
      </div>
    </main>
  );
}
