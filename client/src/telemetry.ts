import { ApplicationInsights } from '@microsoft/applicationinsights-web';

let appInsightsInstance: ApplicationInsights | null = null;

export function initClientTelemetry(connectionString: string | undefined | null): boolean {
  if (appInsightsInstance) {
    return true;
  }

  const trimmed = connectionString?.trim();
  if (!trimmed) {
    return false;
  }

  try {
    const instance = new ApplicationInsights({
      config: {
        connectionString: trimmed,
        enableAutoRouteTracking: true,
        enableUnhandledPromiseRejectionTracking: true,
        disableFetchTracking: false,
        enableCorsCorrelation: false
      }
    });
    instance.loadAppInsights();
    instance.addTelemetryInitializer((envelope) => {
      if (envelope.tags) {
        envelope.tags['ai.cloud.role'] = 'ktotowie-client';
      }
    });
    instance.trackPageView({ uri: window.location.pathname });
    appInsightsInstance = instance;
    return true;
  } catch {
    return false;
  }
}

export function trackClientPageView(uri: string): void {
  if (!appInsightsInstance) return;
  appInsightsInstance.trackPageView({ uri });
}
