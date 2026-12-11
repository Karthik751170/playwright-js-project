/**
 * AuthSessionHardening.spec.js
 * OWASP 2025 A07 - session fixation, credential stuffing resilience, MFA availability.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, requireCreds } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

test.use({ headless: true }); // config sets headless:false for interactive auth setup; security tests run headless

test.describe('A07 - Session fixation', () => {
  test('FIXATION-01: the session identifier changes after authentication', async ({ browser }) => {
    // Needs a scripted login. Provide LOGIN_EMAIL/LOGIN_PASSWORD for a disposable test account.
    const email = process.env.LOGIN_EMAIL, password = process.env.LOGIN_PASSWORD;
    test.skip(!email || !password, 'Set LOGIN_EMAIL/LOGIN_PASSWORD (disposable account) to test session fixation.');

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`${TARGET_URL}`, { waitUntil: 'domcontentloaded' });

    const sidNames = /sid|session|connect\.sid|__session|auth/i;
    const pre = (await ctx.cookies()).filter((c) => sidNames.test(c.name)).map((c) => `${c.name}=${c.value}`);

    // Authenticate via the password-login API within the browser context.
    await page.request.post(`${TARGET_URL}${EP.AUTH.PASSWORD_LOGIN}`, { data: { email, password } }).catch(() => {});
    await page.waitForTimeout(1000);
    const post = (await ctx.cookies()).filter((c) => sidNames.test(c.name)).map((c) => `${c.name}=${c.value}`);
    await ctx.close();

    test.skip(pre.length === 0 && post.length === 0, 'No session cookie observed to evaluate fixation.');
    // Any pre-auth session identifier must not survive unchanged into the authenticated session.
    for (const p of pre) {
      expect(post, `Session id reused after login (fixation): ${p}`).not.toContain(p);
    }
  });
});

test.describe('A07 - Credential stuffing resilience', () => {
  test('STUFFING-01: repeated failed logins trigger throttling/lockout', async () => {
    const email = process.env.KNOWN_EXISTING_EMAIL;
    test.skip(!email, 'Set KNOWN_EXISTING_EMAIL (a real test account) to test stuffing lockout.');

    const ctx = await request.newContext({ baseURL: TARGET_URL });
    const common = ['123456', 'password', 'qwerty', 'letmein', 'welcome1', 'abc123'];
    const codes = [];
    for (const pw of common) {
      const r = await ctx.post(EP.AUTH.PASSWORD_LOGIN, { data: { email, password: pw } });
      codes.push(r.status());
    }
    await ctx.dispose();

    // All 403 => blocked upstream by WAF/bot protection; app-level throttling can't be judged here.
    test.skip(
      codes.every((c) => c === 403),
      'Login endpoint is blocked upstream (403 bot/WAF protection) from this context; run from an allowlisted context to evaluate throttling.'
    );

    const noneLoggedIn = codes.every((c) => c !== 200);
    const throttled = codes.some((c) => c === 429 || c === 423);
    expect(noneLoggedIn, 'A common password logged in').toBeTruthy();
    expect(throttled, `No throttling after ${common.length} failed logins: ${codes.join(',')}`).toBeTruthy();
  });
});

test.describe('A07 - MFA availability (informational)', () => {
  test('MFA-01: account-status / login flow advertises a second factor', async () => {
    const email = process.env.KNOWN_EXISTING_EMAIL;
    test.skip(!email, 'Set KNOWN_EXISTING_EMAIL to inspect the login flow for MFA signals.');
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    const r = await ctx.post(EP.AUTH.PASSWORD_LOGIN_ACCOUNT_STATUS, { data: { email } });
    const body = (await r.text()).toLowerCase();
    await ctx.dispose();
    const mfa = /(mfa|2fa|otp|two.?factor|verification)/.test(body);
    if (!mfa) console.warn('[MFA-01] No MFA/2FA signal in the login flow — confirm whether a second factor is offered.');
    // Informational only: never fail the build on this.
    expect(true).toBeTruthy();
  });
});
