/**
 * CryptoAndExposure.spec.js
 * OWASP 2025 A04 - Cryptographic Failures.
 * - JWT signing-secret strength (offline HS256 check against a weak-secret list; no server load).
 * - Sensitive data in URLs (query strings) and in redirect Location headers.
 *
 * Password hashing and encryption-at-rest are server-internal and cannot be verified from
 * outside; they are intentionally not asserted here (they need a backend/code review).
 */

const crypto = require('crypto');
const { test, expect, request } = require('@playwright/test');
const { TARGET_URL } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

// A small list of weak/guessable HS256 secrets. If the token verifies against any of these,
// the signing key is trivially forgeable.
const WEAK_SECRETS = [
  'secret', 'secret123', 'password', 'changeme', 'jwt', 'jwtsecret', 'jwt_secret',
  'hercules', 'hercules-backend', 'dev', 'test', 'admin', '123456', 'supersecret',
  'your-256-bit-secret', 'key', 'mysecret',
];

function verifiesWith(token, secret) {
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64')
    .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig)) ;
}

test.describe('A04 - JWT signing secret strength (offline)', () => {
  test('JWT-SECRET-01: a real token is not signed with a weak/guessable secret', () => {
    const token = process.env.TENANT_A_TOKEN;
    test.skip(!token, 'Set TENANT_A_TOKEN (a real HS256 token from a disposable account) to test secret strength.');
    const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64').toString());
    test.skip(header.alg !== 'HS256', `Token uses ${header.alg}, not HS256 — weak-secret test does not apply.`);

    for (const s of WEAK_SECRETS) {
      let ok = false;
      try { ok = verifiesWith(token, s); } catch (_) { ok = false; }
      expect(ok, `JWT is signed with a weak secret: "${s}"`).toBeFalsy();
    }
  });
});

test.describe('A04 - Sensitive data exposure in URLs', () => {
  test('URL-01: auth endpoints do not accept credentials/tokens via the query string', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL, maxRedirects: 0 });
    // Supplying secrets in the query string risks logging/referrer leakage; the server should
    // not authenticate from them.
    const r = await ctx.post(`${EP.AUTH.PASSWORD_LOGIN}?password=hunter2&token=abc123`, {
      data: { email: 'url_probe@example.com' },
    });
    const body = await r.text();
    expect(body).not.toMatch(/"(token|accessToken|isLoggedIn)"\s*:/i);
    await ctx.dispose();
  });

  test('URL-02: redirects do not place tokens in the Location header', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL, maxRedirects: 0 });
    const r = await ctx.get('/');
    const loc = r.headers()['location'] || '';
    expect(loc, 'Token-like value in a redirect Location').not.toMatch(/(access_token|id_token|jwt|bearer|[a-z0-9_-]{20,}\.[a-z0-9_-]{20,}\.)/i);
    await ctx.dispose();
  });
});
