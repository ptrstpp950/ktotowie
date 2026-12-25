import type { Request, Response, NextFunction } from 'express';

const LOCAL_HOST_PATTERN = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const VALID_HOST_PATTERN = /^[^\s/\\]+$/;
const HSTS_HEADER = 'max-age=31536000; includeSubDomains';

function getForwardedProto(req: Request): string | null {
  const xfp = req.get('x-forwarded-proto');
  if (xfp) {
    const first = xfp.split(',')[0]?.trim().toLowerCase();
    if (first === 'http' || first === 'https') return first;
  }

  const cfVisitor = req.get('cf-visitor');
  if (cfVisitor) {
    try {
      const parsed = JSON.parse(cfVisitor) as { scheme?: unknown };
      if (parsed.scheme === 'http' || parsed.scheme === 'https') {
        return parsed.scheme;
      }
    } catch {
      // Ignore malformed CF-Visitor header
    }
  }

  return null;
}

export function httpsRedirectMiddleware(req: Request, res: Response, next: NextFunction): void {
  const proto = getForwardedProto(req);
  if (!proto) {
    next();
    return;
  }

  const host = req.get('host')?.trim();
  if (!host || LOCAL_HOST_PATTERN.test(host) || !VALID_HOST_PATTERN.test(host)) {
    next();
    return;
  }

  if (proto === 'http') {
    const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
    res.redirect(status, `https://${host}${req.originalUrl}`);
    return;
  }

  res.setHeader('Strict-Transport-Security', HSTS_HEADER);
  next();
}
