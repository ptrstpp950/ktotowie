import React from 'react';
import ReactDOM from 'react-dom/client';
import { ClerkProvider } from '@clerk/react';
import { plPL } from '@clerk/localizations';
import { App } from './App';
import { initClientTelemetry } from './telemetry';
import './styles.css';
import './stitch.css';
import './home.css';
import './christmas.css';

initClientTelemetry(import.meta.env.VITE_APPINSIGHTS_CONNECTION_STRING);

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {publishableKey ? (
      <ClerkProvider
        publishableKey={publishableKey}
        localization={plPL}
        afterSignOutUrl="/"
      >
        <App />
      </ClerkProvider>
    ) : (
      <App />
    )}
  </React.StrictMode>
);
