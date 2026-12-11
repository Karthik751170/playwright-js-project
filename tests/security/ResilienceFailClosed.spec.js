/**
 * ResilienceFailClosed.spec.js
 * OWASP 2025 A10 - Mishandling of Exceptional Conditions.
 * Verifies the server fails CLOSED (denies) when it hits an exceptional/garbage input, rather
 * than failing open (granting access or returning data) or crashing with a 500.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

test.describe('A10 - Fail-closed under exceptional conditions', () => {
  test('FAILCLOSED-01: a malformed Authorization header denies access (not 500, not granted)', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    // ASCII-only malformed values (HTTP header values cannot carry non-latin1 chars).
    const junk = ['Bearer', 'Bearer ...', 'Bearer null', 'Bearer undefined', 'Bearer {}', 'Basic !!!!', 'Bearer ' + 'A'.repeat(5000)];
    for (const auth of junk) {
      const res = await ctx.get(EP.ACCOUNT.GET_DETAILS, { headers: { Authorization: auth } });
      expect(res.status(), `Server 500'd on malformed auth "${auth.slice(0, 20)}..."`).not.toBe(500);
      if (res.status() === 200) {
        const body = await res.text();
        // A 200 must be a public/empty shape, never authenticated account data.
        expect(body, `Malformed auth returned account data: "${auth.slice(0, 20)}"`).not.toMatch(/"(email|accountId|businessId|role)"\s*:/i);
      }
    }
    await ctx.dispose();
  });

  test('FAILCLOSED-02: malformed JSON bodies are rejected cleanly, not with a stack trace', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    const res = await ctx.post(EP.SURVEY.GENERATE_QUESTIONS, {
      headers: { 'Content-Type': 'application/json' },
      data: '{"prompt": "unterminated', // intentionally broken JSON
    });
    const body = await res.text();
    expect([400, 401, 403, 404, 415, 422]).toContain(res.status());
    expect(body).not.toMatch(/at\s+\/|node_modules|SyntaxError:|\.js:\d+:\d+/);
    await ctx.dispose();
  });
});
