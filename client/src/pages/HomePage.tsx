import { Show, SignInButton, UserButton } from '@clerk/react';

interface HomePageProps {
  onNavigate: (path: string) => void;
}

const HAS_CLERK = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY);

export function HomePage({ onNavigate }: HomePageProps) {
  return (
    <main className="studio-stage home-container">
      <div className="stage-beams" aria-hidden="true" />
      {HAS_CLERK && (
        <div className="home-auth-corner">
          <Show when="signed-out">
            <SignInButton mode="modal">
              <button type="button" className="home-auth-btn">
                🔑 Zaloguj się
              </button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <UserButton />
          </Show>
        </div>
      )}
      <div className="home-hero">
        <div className="studio-eyebrow">★ TELEWIZYJNY QUIZ IMPREZOWY ★</div>
        <h1 className="brand-title">KTO TO WIE</h1>
        <p className="brand-sub">
          Zamień salon w studio teleturnieju. Odpal ekran główny na telewizorze, dołącz telefonami
          przez kod QR i rzucaj przeszkadzajkami w rywali!
        </p>

        <div className="home-cards">
          <button className="launcher-card launcher-tv" onClick={() => onNavigate('/tv')}>
            <span className="launcher-icon">📺</span>
            <span className="launcher-title">Ekran TV</span>
            <span className="launcher-desc">Otwórz główną scenę z kodem QR i pytaniami</span>
          </button>

          <button className="launcher-card launcher-phone" onClick={() => onNavigate('/join')}>
            <span className="launcher-icon">📱</span>
            <span className="launcher-title">Kontroler Telefon</span>
            <span className="launcher-desc">Wpisz kod pokoju, wybierz awatara i graj</span>
          </button>
        </div>

        <button className="btn-secondary home-decks-btn" onClick={() => onNavigate('/decks')}>
          ✨ Własne bazy pytań
        </button>
      </div>
    </main>
  );
}
