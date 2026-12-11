/**
 * AccessControlMethods.spec.js
 * OWASP 2025 A01 - per-HTTP-method access control, plus default-account rejection.
 *
 * Verifies that access control is enforced on EVERY method, not just GET (a common gap where
 * GET is protected but POST/PUT/DELETE/PATCH are not), and that obvious default credentials
 * are rejected. Unauthenticated probes are safe for CI; mutation checks are credential-gated.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, stateFor, requireCreds } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

const DENIED = [401, 403, 404, 405];
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

test.describe('A01 - Per-method access control (unauthenticated)', () => {
  const sensitive = [
    EP.ADMIN.GET_ADMIN_SURVEYS,
    EP.ADMIN.SUPERADMIN_ANALYTICS,
    EP.ACCOUNT.UPDATE_DETAILS,
    EP.BILLING.UPGRADE_PLAN,
  ];

  for (const pathUrl of sensitive) {
    test(`METHOD-MATRIX ${pathUrl}: every method rejected while logged out`, async () => {
      const ctx = await request.newContext({ baseURL: TARGET_URL });
      for (const m of METHODS) {
        const res = await ctx.fetch(pathUrl, { method: m, data: m === 'GET' ? undefined : {} });
        // 200 is only acceptable if it is a data-free SPA shell, not JSON data.
        if (res.status() === 200) {
          const ct = res.headers()['content-type'] || '';
          expect(ct, `${m} ${pathUrl} returned 200 JSON while logged out`).not.toMatch(/application\/json/);
        } else {
          expect(DENIED, `${m} ${pathUrl} -> ${res.status()}`).toContain(res.status());
        }
      }
      await ctx.dispose();
    });
  }
});

test.describe('A01 - Method consistency for an authenticated user', () => {
  test('METHOD-CONSISTENCY: a standard user is blocked on admin routes across all write methods', async () => {
    requireCreds(test, ['B_STATE']);
    const ctx = await request.newContext({ baseURL: TARGET_URL, storageState: stateFor('B') });
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await ctx.fetch(EP.ADMIN.UPDATE_STATUS_ADMIN, { method: m, data: {} });
      expect(DENIED, `Standard user ${m} ${EP.ADMIN.UPDATE_STATUS_ADMIN} -> ${res.status()}`).toContain(res.status());
    }
    await ctx.dispose();
  });
});

test.describe('A07/A02 - Default account rejection', () => {
  test('DEFAULT-ACCT: common default credentials are rejected', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    // A SMALL, deliberate set — this verifies defaults are disabled, it is not a brute-force.
    const defaults = [
      { email: 'admin@hercules.works', password: 'admin' },
      { email: 'admin@hercules.works', password: 'password' },
      { email: 'test@hercules.works', password: 'test123' },
    ];
    for (const cred of defaults) {
      const res = await ctx.post(EP.AUTH.PASSWORD_LOGIN, { data: cred });
      const body = await res.text();
      expect(body, `Default credential accepted for ${cred.email}`).not.toMatch(/"(token|accessToken|isLoggedIn)"\s*:/i);
      expect([400, 401, 403, 404, 422, 429]).toContain(res.status());
    }
    await ctx.dispose();
  });
});
