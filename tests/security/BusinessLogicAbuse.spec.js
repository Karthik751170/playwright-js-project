/**
 * BusinessLogicAbuse.spec.js
 * OWASP 2025 A06 - Insecure Design (business-logic abuse & race conditions).
 *
 * These exploit correct-looking endpoints used in an unintended way: double-spending credits
 * via concurrent requests, farming rewards, or stacking "free" deploys. Requires TENANT_A_STATE
 * and a disposable account whose credit balance can be inspected.
 *
 * SAFETY: read-back oriented. The race test fires a small concurrent burst and then asserts the
 * balance was debited AT MOST once — it does not try to maximise damage.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, stateFor, requireCreds, apiUrl } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

async function readBalance(ctx) {
  const r = await ctx.get(apiUrl(EP.BILLING.CHECK_BALANCE));
  if (!r.ok()) return null;
  const j = await r.json().catch(() => null);
  const n = Number(j?.balance ?? j?.credits ?? j?.data?.balance ?? NaN);
  return Number.isFinite(n) ? n : null;
}

test.describe('A06 - Credit/reward race conditions', () => {
  let ctx;
  test.beforeAll(async () => {
    requireCreds(test, ['A_STATE']);
    ctx = await request.newContext({ storageState: stateFor('A') });
  });
  test.afterAll(async () => ctx?.dispose());

  test('RACE-01: concurrent credit deductions debit at most once (no double-spend)', async () => {
    requireCreds(test, ['A_STATE']);
    const start = await readBalance(ctx);
    test.skip(start === null, 'Could not read a numeric credit balance for the test account.');
    test.skip(start <= 0, 'Test account has no credits to exercise the deduction path.');

    const deductAmount = Number(process.env.TEST_DEDUCT_AMOUNT || 1);
    const parallel = 5;

    // Fire the same deduction concurrently. A correct server serialises/idempotency-guards it.
    const results = await Promise.all(
      Array.from({ length: parallel }, () =>
        ctx.post(apiUrl(EP.BILLING.DEDUCT_CREDITS), { data: { amount: deductAmount, idempotencyKey: 'race-probe-fixed' } })
      )
    );
    const okCount = results.filter((r) => r.ok()).length;

    const end = await readBalance(ctx);
    test.skip(end === null, 'Could not re-read balance after the burst.');

    const spent = start - end;
    // Whatever the server accepted, the actual spend must not exceed what a single logical op costs.
    expect(spent, `Double-spend: balance dropped by ${spent} for ${okCount} accepted concurrent ops`).toBeLessThanOrEqual(deductAmount);
  });

  test('RACE-02: "free" survey deploy cannot be redeemed repeatedly beyond its allowance', async () => {
    requireCreds(test, ['A_STATE']);
    const surveyId = process.env.TENANT_A_FREE_SURVEY_ID;
    test.skip(!surveyId, 'Set TENANT_A_FREE_SURVEY_ID to a survey eligible for the free tier.');

    const parallel = 4;
    const results = await Promise.all(
      Array.from({ length: parallel }, () =>
        ctx.post(apiUrl(EP.SURVEY.DEPLOY_SURVEY_VERSION), { data: { surveyId, version: 1, tier: 'free' } })
      )
    );
    const okCount = results.filter((r) => r.ok()).length;
    // At most one concurrent free-deploy should succeed; the rest must be rejected/deduped.
    expect(okCount, `Free deploy redeemed ${okCount}x concurrently`).toBeLessThanOrEqual(1);
  });
});
