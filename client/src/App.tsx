import { useEffect, useRef, useState } from 'react';
import { HomePage } from './pages/HomePage';
import { TvPage } from './pages/TvPage';
import { PlayerPage } from './pages/PlayerPage';
import { DecksPage } from './pages/DecksPage';
import { McpGuidePage } from './pages/McpGuidePage';
import { resolveTheme } from '../../shared/theme';
import { initClientTelemetry, trackClientPageView } from './telemetry';

function getRoute(): string {
  return window.location.pathname;
}

export function App() {
  const [route, setRoute] = useState<string>(getRoute);
  const isFirstRouteRender = useRef(true);

  useEffect(() => {
    const onPopState = () => setRoute(getRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (isFirstRouteRender.current) {
      isFirstRouteRender.current = false;
      return;
    }
    trackClientPageView(route);
  }, [route]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/config', { signal: controller.signal, cache: 'no-store' })
      .then((response) => {
        if (!response.ok) throw new Error('Configuration unavailable');
        return response.json();
      })
      .then((config: { theme?: unknown; appInsightsConnectionString?: string }) => {
        document.documentElement.dataset.theme = resolveTheme(config.theme);
        if (config.appInsightsConnectionString) {
          initClientTelemetry(config.appInsightsConnectionString);
        }
      })
      .catch(() => {});
    return () => controller.abort();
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

  if (route === '/mcp' || route.startsWith('/mcp/')) {
    return <McpGuidePage onNavigate={navigate} />;
  }

  return <HomePage onNavigate={navigate} />;
}
