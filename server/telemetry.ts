import appInsights from 'applicationinsights';

let initialized = false;
let enabled = false;

export function initServerTelemetry(
  connectionString: string | undefined = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING
): boolean {
  if (initialized) {
    return enabled;
  }
  initialized = true;

  const trimmed = connectionString?.trim();
  if (!trimmed) {
    enabled = false;
    return false;
  }

  try {
    appInsights
      .setup(trimmed)
      .setAutoCollectRequests(true)
      .setAutoCollectPerformance(true, false)
      .setAutoCollectExceptions(true)
      .setAutoCollectDependencies(true)
      .setAutoCollectConsole(true, true)
      .setSendLiveMetrics(false)
      .start();

    if (appInsights.defaultClient) {
      appInsights.defaultClient.context.tags[appInsights.defaultClient.context.keys.cloudRole] =
        'ktotowie-server';
    }
    enabled = true;
    return true;
  } catch (err) {
    console.error('[telemetry] Failed to initialize Application Insights:', err);
    enabled = false;
    return false;
  }
}

export function isServerTelemetryEnabled(): boolean {
  return enabled;
}

export function trackServerEvent(
  name: string,
  properties?: Record<string, string | number | boolean>
): void {
  if (!enabled || !appInsights.defaultClient) return;
  const stringProps = properties
    ? Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, String(v)]))
    : undefined;
  appInsights.defaultClient.trackEvent({ name, properties: stringProps });
}

export function trackServerException(
  error: unknown,
  properties?: Record<string, string | number | boolean>
): void {
  if (!enabled || !appInsights.defaultClient) return;
  const exception = error instanceof Error ? error : new Error(String(error));
  const stringProps = properties
    ? Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, String(v)]))
    : undefined;
  appInsights.defaultClient.trackException({ exception, properties: stringProps });
}

export function _resetServerTelemetryForTests(): void {
  initialized = false;
  enabled = false;
}
