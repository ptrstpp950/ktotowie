import { afterEach, describe, expect, it } from 'vitest';
import {
  _resetServerTelemetryForTests,
  initServerTelemetry,
  isServerTelemetryEnabled,
  trackServerEvent,
  trackServerException
} from './telemetry.js';

describe('server telemetry', () => {
  afterEach(() => {
    _resetServerTelemetryForTests();
  });

  it('stays disabled when connection string is missing and safely no-ops tracking calls', () => {
    expect(initServerTelemetry(undefined)).toBe(false);
    expect(isServerTelemetryEnabled()).toBe(false);
    expect(() => trackServerEvent('game_started', { players: 4 })).not.toThrow();
    expect(() => trackServerException(new Error('test error'), { route: '/api/decks' })).not.toThrow();
  });

  it('stays disabled when connection string is whitespace only', () => {
    expect(initServerTelemetry('   ')).toBe(false);
    expect(isServerTelemetryEnabled()).toBe(false);
  });
});
