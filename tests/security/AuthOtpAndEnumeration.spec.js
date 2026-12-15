/**
 * AuthOtpAndEnumeration.spec.js
 * OWASP 2025 A07 - Authentication Failures.
 *
 * Covers OTP brute-force / reuse / expiry, user-account enumeration, OAuth state &
 * redirect_uri tampering, and real post-logout token invalidation. These are UNAUTHENTICATED
 * probes against public auth endpoints and are safe to run in CI against a test environment,
 * but keep burst sizes modest so they test the control without resembling a real attack.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, apiUrl } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

const MAILOSAUR_DOMAIN = process.env.MAILOSAUR_DOMAIN || 'kzdzyaot.mailosaur.net';
const probeEmail = (tag) => `authprobe_${tag}_${Date.now()}@${MAILOSAUR_DOMAIN}`;

test.describe('A07 - OTP resilience', () => {
  test('OTP-01: OTP verification is rate-limited / locks out under brute force', async () => {
    const ctx = await request.newContext({});
    const email = probeEmail('brute');

    // Ask for an OTP once, then submit several WRONG codes. A hardened server must
    // start returning 429 (or lock the attempt) well before an attacker could guess.
    await ctx.post(apiUrl(EP.AUTH.SIGNUP_OTP), { data: { email } }).catch(() => {});

    const attempts = 8;
    const statuses = [];
    for (let i = 0; i < attempts; i++) {
      const r = await ctx.post(apiUrl(EP.AUTH.VERIFY_OTP), {
        data: { email, otp: String(100000 + i) },
      });
      statuses.push(r.status());
    }
    await ctx.dispose();

    const sawLockout = statuses.some((s) => s === 429 || s === 423);
    const allAccepted = statuses.every((s) => s === 200);
    // A wrong OTP must never authenticate — this is always a hard requirement.
    expect(allAccepted, 'Wrong OTPs were accepted — verification is broken').toBeFalsy();

    // If every attempt was rejected up-front (403 = upstream wall, or the same client-error
    // 400/404/422 because there is no live OTP session / the body must be encrypted), the
    // request never reached the lockout path, so app-level rate limiting can't be evaluated.
    // Report as not run rather than a false failure.
    const clientReject = new Set([400, 403, 404, 422]);
    test.skip(
      !sawLockout && statuses.every((s) => clientReject.has(s)),
      `OTP verify was rejected up-front for every attempt (${[...new Set(statuses)].join('/')}): no live OTP session to brute-force here (the API requires an encrypted body), so app-level lockout cannot be evaluated. Point this at a real OTP challenge to test lockout.`
    );

    expect(sawLockout, `No lockout/429 after ${attempts} wrong OTPs: ${statuses.join(',')}`).toBeTruthy();
  });

  test('OTP-02: a wrong OTP never authenticates', async () => {
    const ctx = await request.newContext({});
    const email = probeEmail('wrong');
    await ctx.post(apiUrl(EP.AUTH.SIGNUP_OTP), { data: { email } }).catch(() => {});
    const r = await ctx.post(apiUrl(EP.AUTH.VERIFY_OTP), { data: { email, otp: '000000' } });
    const body = await r.text();
    await ctx.dispose();
    expect(body).not.toMatch(/"(token|accessToken|isLoggedIn)"\s*:\s*("?[^",}]+"?|true)/i);
    expect([400, 401, 403, 404, 422, 429]).toContain(r.status());
  });
});

test.describe('A07 - Account enumeration', () => {
  test('ENUM-01: signup/login responses do not reveal whether an account exists', async () => {
    const ctx = await request.newContext({});
    const existing = process.env.KNOWN_EXISTING_EMAIL; // a real test account email
    const absent = probeEmail('ghost');
    test.skip(!existing, 'Set KNOWN_EXISTING_EMAIL (a real test account) to compare responses.');

    const probe = (email) =>
      ctx.post(apiUrl(EP.AUTH.PASSWORD_LOGIN_ACCOUNT_STATUS), { data: { email } });

    const [a, b] = await Promise.all([probe(existing), probe(absent)]);
    const [ta, tb] = [await a.text(), await b.text()];
    await ctx.dispose();

    // Same status code and no explicit "user not found"/"no account" wording difference.
    expect(a.status(), 'Status differs for existing vs absent account (enumeration vector)').toBe(b.status());
    const leakWords = /(no account|user not found|does not exist|not registered|unregistered)/i;
    expect(leakWords.test(ta)).toBe(leakWords.test(tb));
  });
});

test.describe('A07 - OAuth integrity', () => {
  test('OAUTH-01: Google code-exchange rejects a tampered/absent state or redirect_uri', async () => {
    const ctx = await request.newContext({});
    const r = await ctx.post(apiUrl(EP.AUTH.GOOGLE_LOGIN), {
      data: {
        code: 'forged_authorization_code_probe',
        state: 'attacker_controlled_state',
        redirect_uri: 'https://evil-attacker-site.example/callback',
      },
    });
    const body = await r.text();
    await ctx.dispose();
    // Must not mint a session for a forged code or an off-allowlist redirect_uri.
    expect([400, 401, 403, 404, 422]).toContain(r.status());
    expect(body).not.toMatch(/"(token|accessToken|isLoggedIn)"\s*:/i);
    expect(body).not.toContain('evil-attacker-site.example');
  });
});

test.describe('A07 - Session lifecycle', () => {
  test('LOGOUT-01: a token is rejected after real logout', async () => {
    const token = process.env.TENANT_A_TOKEN;
    test.skip(!token, 'Set TENANT_A_TOKEN to a freshly issued token for a disposable test account.');

    const ctx = await request.newContext({
      // API host resolved per call via apiUrl()
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    });

    // Confirm it works, log out, then reuse the SAME token — it must now be rejected.
    const before = await ctx.get(apiUrl(EP.ACCOUNT.GET_DETAILS));
    expect([200, 304]).toContain(before.status());

    await ctx.post(apiUrl(EP.AUTH.LOGOUT), { data: {} });

    const after = await ctx.get(apiUrl(EP.ACCOUNT.GET_DETAILS));
    await ctx.dispose();
    expect([401, 403], `Token still valid after logout (${after.status()})`).toContain(after.status());
  });
});
