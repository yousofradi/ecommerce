/**
 * CORS allowlist configuration.
 *
 * Allowed origins:
 *   - https://sundura.pages.dev (storefront production)
 *   - https://sundura-admin.pages.dev (admin production + Android WebView)
 *   - https://<preview>.sundura.pages.dev & https://<preview>.sundura-admin.pages.dev
 *   - http://localhost:* and http://127.0.0.1:* when NODE_ENV !== 'production'
 *   - Any comma-separated origins in process.env.ALLOWED_ORIGINS
 *   - Requests without an Origin header (React Native mobile-admin, server-to-server, health checks)
 */
const EXACT_ALLOWED_ORIGINS = new Set([
  'https://sundura.pages.dev',
  'https://sundura-admin.pages.dev'
]);

const PREVIEW_ORIGIN_PATTERNS = [
  /^https:\/\/[a-z0-9-]+\.sundura\.pages\.dev$/i,
  /^https:\/\/[a-z0-9-]+\.sundura-admin\.pages\.dev$/i
];

const LOCALHOST_PATTERN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function parseExtraOrigins(raw) {
  if (!raw || typeof raw !== 'string') return new Set();
  return new Set(
    raw
      .split(',')
      .map(s => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
}

function isOriginAllowed(origin, env = process.env) {
  if (!origin) return true; // Mobile apps (React Native), curl, server-to-server, health checks
  const normalized = String(origin).trim().replace(/\/+$/, '');
  if (EXACT_ALLOWED_ORIGINS.has(normalized)) return true;
  if (PREVIEW_ORIGIN_PATTERNS.some(re => re.test(normalized))) return true;

  const extra = parseExtraOrigins(env.ALLOWED_ORIGINS);
  if (extra.has(normalized)) return true;

  if (env.NODE_ENV !== 'production' && LOCALHOST_PATTERN.test(normalized)) {
    return true;
  }

  return false;
}

function buildCorsOptions(env = process.env) {
  return {
    origin(origin, callback) {
      if (isOriginAllowed(origin, env)) {
        return callback(null, true);
      }
      // Return false (not an Error) so Express omits Access-Control-Allow-Origin cleanly
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-key'],
    exposedHeaders: ['Content-Disposition'],
    credentials: true,
    maxAge: 86400
  };
}

module.exports = {
  isOriginAllowed,
  buildCorsOptions
};
