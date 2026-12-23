import { useEffect, useState } from 'react';
import { HomePage } from './pages/HomePage';
import { TvPage } from './pages/TvPage';
import { PlayerPage } from './pages/PlayerPage';
import { DecksPage } from './pages/DecksPage';

function getRoute(): string {
  return window.location.pathname;
}

export function App() {
  const [route, setRoute] = useState<string>(getRoute);

  useEffect(() => {
    const onPopState = () => setRoute(getRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setRoute(getRoute());
  };

  if (route.startsWith('/tv')) {
    return <TvPage />;
  }

  if (route.startsWith('/join')) {
    return <PlayerPage />;
  }

  if (route.startsWith('/decks')) {
    return <DecksPage onNavigate={navigate} />;
  }

  return <HomePage onNavigate={navigate} />;
}
