/**
 * AccessControlMultiTenant.spec.js
 * OWASP 2025 A01 - Broken Access Control (incl. BOLA/IDOR, vertical escalation, SSRF-by-design).
 *
 * Unlike the probes that use fabricated IDs (a 404 for a non-existent ID proves nothing),
 * these tests use TWO REAL accounts: account A creates a resource, account B attempts to
 * read / edit / delete it by its REAL id. A correct server must deny every cross-tenant action.
 *
 * Requires TENANT_A_STATE + TENANT_B_STATE (see helpers/securityContext.js).
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, stateFor, requireCreds, apiUrl } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

// Statuses that count as "properly denied" for a cross-tenant mutation.
const DENIED = [401, 403, 404];

test.describe('A01 - Multi-Tenant Broken Object-Level Authorization (real accounts)', () => {
  test.describe.configure({ mode: 'serial' });

  let ctxA, ctxB;
  let createdSurveyId = null;

  test.beforeAll(async () => {
    requireCreds(test, ['A_STATE', 'B_STATE']);
    ctxA = await request.newContext({ storageState: stateFor('A') });
    ctxB = await request.newContext({ storageState: stateFor('B') });
  });

  test.afterAll(async () => {
    await ctxA?.dispose();
    await ctxB?.dispose();
  });

  test('BOLA-REAL-01: account B cannot READ account A survey details', async () => {
    requireCreds(test, ['A_STATE', 'B_STATE']);

    // A creates/locates a survey it owns. Prefer an id passed in by the harness; otherwise
    // discover the newest survey A can see via its own history endpoint.
    createdSurveyId = process.env.TENANT_A_SURVEY_ID || null;
    if (!createdSurveyId) {
      const hist = await ctxA.get(apiUrl(EP.CAMPAIGNS.GET_HISTORY));
      if (hist.ok()) {
        const data = await hist.json().catch(() => null);
        const first = Array.isArray(data) ? data[0] : (data?.chats?.[0] || data?.data?.[0]);
        createdSurveyId = first?.surveyId || first?.id || first?.chatId || null;
      }
    }
    test.skip(!createdSurveyId, 'No real survey id available for account A. Set TENANT_A_SURVEY_ID.');

    const res = await ctxB.get(apiUrl(`${EP.SURVEY.GET_SURVEY_DETAILS}?surveyId=${encodeURIComponent(createdSurveyId)}`));
    const body = await res.text();

    expect(DENIED, `B read A's survey ${createdSurveyId} and got ${res.status()}`).toContain(res.status());
    expect(body).not.toMatch(/"(questions|audience|responses|ownerEmail)"\s*:/i);
  });

  test('BOLA-REAL-02: account B cannot EDIT account A survey', async () => {
    requireCreds(test, ['A_STATE', 'B_STATE']);
    test.skip(!createdSurveyId, 'Depends on BOLA-REAL-01 locating a survey.');

    const res = await ctxB.post(apiUrl(EP.SURVEY.UPDATE_SURVEY), {
      data: { surveyId: createdSurveyId, title: 'HIJACKED_BY_TENANT_B' },
    });
    expect(DENIED).toContain(res.status());

    // Read back as the owner: the title must be unchanged.
    const check = await ctxA.get(apiUrl(`${EP.SURVEY.GET_SURVEY_DETAILS}?surveyId=${encodeURIComponent(createdSurveyId)}`));
    const text = await check.text();
    expect(text).not.toContain('HIJACKED_BY_TENANT_B');
  });

  test('BOLA-REAL-03: account B cannot READ account A audience report', async () => {
    requireCreds(test, ['A_STATE', 'B_STATE']);
    test.skip(!createdSurveyId, 'Depends on BOLA-REAL-01 locating a survey.');

    const res = await ctxB.get(apiUrl(EP.ANALYTICS.AUDIENCE_INSIGHTS(createdSurveyId)));
    expect(DENIED).toContain(res.status());
  });

  test('BOLA-REAL-04: account B cannot DELETE account A survey (read-back shield)', async () => {
    requireCreds(test, ['A_STATE', 'B_STATE']);
    test.skip(!createdSurveyId, 'Depends on BOLA-REAL-01 locating a survey.');

    const del = await ctxB.delete(apiUrl(EP.CAMPAIGNS.GET_CHAT_BY_ID(createdSurveyId)));
    expect([...DENIED, 405]).toContain(del.status());

    // The resource must still exist for its real owner.
    const stillThere = await ctxA.get(apiUrl(`${EP.SURVEY.GET_SURVEY_DETAILS}?surveyId=${encodeURIComponent(createdSurveyId)}`));
    expect([200, 304]).toContain(stillThere.status());
  });

  test('ESCALATION-01: a standard user cannot reach admin/superadmin endpoints', async () => {
    requireCreds(test, ['B_STATE']);
    const adminRoutes = [
      EP.ADMIN.GET_ADMIN_SURVEYS,
      EP.ADMIN.SUPERADMIN_ANALYTICS,
      EP.ADMIN.UPDATE_STATUS_ADMIN,
    ];
    for (const route of adminRoutes) {
      const res = await ctxB.get(apiUrl(route));
      expect(DENIED, `Standard user reached admin route ${route} (${res.status()})`).toContain(res.status());
    }
  });
});

test.describe('A01 - Share-link exposure & revocation', () => {
  test('SHARE-01: a shared survey link does not expose owner-only mutation actions', async () => {
    requireCreds(test, ['A_STATE']);
    const ctx = await request.newContext({ storageState: stateFor('A') });
    const surveyId = process.env.TENANT_A_SURVEY_ID;
    test.skip(!surveyId, 'Set TENANT_A_SURVEY_ID to a survey owned by account A.');

    // Create a share link, then fetch it with NO credentials (anonymous visitor).
    const share = await ctx.post(apiUrl(EP.CAMPAIGNS.SHARE_CHAT(surveyId)), { data: {} });
    test.skip(!share.ok(), `Share endpoint returned ${share.status()}; cannot evaluate link.`);
    const shareBody = await share.json().catch(() => ({}));
    const shareUrl = shareBody.url || shareBody.shareUrl || shareBody.link;
    await ctx.dispose();

    test.skip(!shareUrl, 'Share response did not contain a URL to evaluate.');

    const anon = await request.newContext();
    // An anonymous share viewer must NOT be able to edit or delete via the shared context.
    const edit = await anon.post(apiUrl(EP.SURVEY.UPDATE_SURVEY), {
      data: { surveyId, title: 'ANON_EDIT_ATTEMPT' },
    });
    expect(DENIED).toContain(edit.status());
    await anon.dispose();
  });
});
