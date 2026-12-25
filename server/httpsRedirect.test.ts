import { describe, it, expect, vi } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { httpsRedirectMiddleware } from './httpsRedirect.js';

function createMockReq(headers: Record<string, string>, opts?: { method?: string; originalUrl?: string }): Request {
  const normalized = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    method: opts?.method ?? 'GET',
    originalUrl: opts?.originalUrl ?? '/join?room=ABCD',
    get: (name: string) => normalized.get(name.toLowerCase())
  } as unknown as Request;
}

function createMockRes() {
  const res = {
    redirect: vi.fn(),
    setHeader: vi.fn()
  };
  return res as unknown as Response & {
    redirect: ReturnType<typeof vi.fn>;
    setHeader: ReturnType<typeof vi.fn>;
  };
}

describe('httpsRedirectMiddleware', () => {
  it('redirects proxied HTTP GET requests to HTTPS with 301', () => {
    const req = createMockReq({ host: 'ktotowie.pl', 'x-forwarded-proto': 'http' });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    httpsRedirectMiddleware(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith(301, 'https://ktotowie.pl/join?room=ABCD');
    expect(next).not.toHaveBeenCalled();
  });

  it('uses 308 for non-GET proxied HTTP requests', () => {
    const req = createMockReq(
      { host: 'ktotowie.pl', 'cf-visitor': '{"scheme":"http"}' },
      { method: 'POST', originalUrl: '/api/decks' }
    );
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    httpsRedirectMiddleware(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith(308, 'https://ktotowie.pl/api/decks');
    expect(next).not.toHaveBeenCalled();
  });

  it('sets HSTS header and continues for proxied HTTPS requests', () => {
    const req = createMockReq({ host: 'ktotowie.pl', 'x-forwarded-proto': 'https' });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    httpsRedirectMiddleware(req, res, next);

    expect(res.setHeader).toHaveBeenCalledWith(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains'
    );
    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it('does not redirect direct local or LAN requests without proxy headers', () => {
    const req = createMockReq({ host: '192.168.1.10:3001' });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    httpsRedirectMiddleware(req, res, next);

    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  it('does not redirect localhost even when x-forwarded-proto is http', () => {
    const req = createMockReq({ host: '127.0.0.1:3001', 'x-forwarded-proto': 'http' });
    const res = createMockRes();
    const next = vi.fn() as unknown as NextFunction;

    httpsRedirectMiddleware(req, res, next);

    expect(res.redirect).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});
