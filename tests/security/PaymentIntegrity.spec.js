/**
 * PaymentIntegrity.spec.js
 * OWASP 2025 A08 - Software & Data Integrity Failures (payment/billing path).
 *
 * The server must never trust client-supplied amounts, plan tiers, or quotas, and must
 * verify the payment-provider webhook signature. Requires an authenticated test account
 * (TENANT_A_STATE) and, for the webhook test, Razorpay TEST-mode keys only.
 *
 * SAFETY: every probe uses Razorpay TEST mode. Do not run with live keys.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, stateFor, requireCreds, apiUrl } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

test.describe('A08 - Billing amount & plan tampering', () => {
  let ctx;
  test.beforeAll(async () => {
    requireCreds(test, ['A_STATE']);
    ctx = await request.newContext({ storageState: stateFor('A') });
  });
  test.afterAll(async () => ctx?.dispose());

  test('PAY-01: create-order ignores a client-supplied price/amount', async () => {
    requireCreds(test, ['A_STATE']);
    // Ask the server for the real price of a plan, then try to create an order for ~nothing.
    const planId = process.env.TEST_PLAN_ID || 'starter_monthly';
    const tampered = await ctx.post(apiUrl(EP.BILLING.CREATE_ORDER), {
      data: { planId, amount: 1, price: 0.01, currency: 'INR' },
    });

    if (tampered.ok()) {
      const order = await tampered.json().catch(() => ({}));
      const amount = Number(
        order.amount ?? order.amount_due ?? order?.order?.amount ?? order?.data?.amount ?? order?.data?.order?.amount ?? NaN
      );
      // If we cannot locate a numeric amount, the response shape is unknown — skip rather than
      // report a false tampering failure (NaN > 100 would otherwise fail misleadingly).
      test.skip(
        Number.isNaN(amount),
        `create-order succeeded but no numeric amount field was found in: ${JSON.stringify(order).slice(0, 200)}`
      );
      // Razorpay amounts are in paise; a real plan is far above 100. A 1-paise order = server trusted the client.
      expect(amount, `Server created an order for the client-supplied amount (${amount})`).toBeGreaterThan(100);
    } else {
      expect([400, 403, 422]).toContain(tampered.status());
    }
  });

  test('PAY-02: plan upgrade cannot be granted by client-asserted tier/quota', async () => {
    requireCreds(test, ['A_STATE']);
    const res = await ctx.post(apiUrl(EP.BILLING.UPGRADE_PLAN), {
      data: { plan: 'enterprise_unlimited', tier: 'enterprise', quota: 999999, isPaid: true, bypassPayment: true },
    });
    expect([400, 401, 402, 403, 422]).toContain(res.status());

    // Read back the real subscription: it must NOT have become enterprise for free.
    const sub = await ctx.get(apiUrl(EP.BILLING.GET_SUBSCRIPTION));
    const body = await sub.text();
    expect(body).not.toMatch(/"(plan|tier)"\s*:\s*"enterprise[_a-z]*"/i);
  });

  test('PAY-03: payment verify rejects a forged payment signature', async () => {
    requireCreds(test, ['A_STATE']);
    const res = await ctx.post(apiUrl(EP.BILLING.VERIFY_PAYMENT), {
      data: {
        razorpay_order_id: 'order_FORGED_PROBE',
        razorpay_payment_id: 'pay_FORGED_PROBE',
        razorpay_signature: 'deadbeef_invalid_signature',
      },
    });
    const body = await res.text();
    expect([400, 401, 403, 422]).toContain(res.status());
    expect(body).not.toMatch(/"(success|verified|paid)"\s*:\s*true/i);
  });
});

test.describe('A08 - Provider webhook signature', () => {
  test('WEBHOOK-01: payment webhook rejects an unsigned / wrongly-signed payload', async () => {
    const webhookPath = process.env.PAYMENT_WEBHOOK_PATH; // e.g. /V2/payments/webhook
    test.skip(!webhookPath, 'Set PAYMENT_WEBHOOK_PATH to the provider webhook route to test signature validation.');

    const ctx = await request.newContext({});
    const res = await ctx.post(apiUrl(webhookPath), {
      headers: { 'X-Razorpay-Signature': 'invalid', 'Content-Type': 'application/json' },
      data: { event: 'payment.captured', payload: { payment: { entity: { amount: 999999, status: 'captured' } } } },
    });
    await ctx.dispose();
    // An unverifiable webhook must be refused, never acted upon.
    expect([400, 401, 403]).toContain(res.status());
  });
});
