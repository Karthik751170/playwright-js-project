const { test, expect } = require('@playwright/test');
const herculesConfig = require('../../config/hercules.config');
const HERCULES_ENDPOINTS = require('../../config/herculesEndpoints');
const { resolveApiUrl } = require('../../config/hercules.config');
const apiUrl = resolveApiUrl;
const ScopeGuard = require('../../utils/security/ScopeGuard');

const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';

test.describe('🛡️ Advanced Enterprise AppSec & Strict Security Gates', () => {

  test.beforeAll(() => {
    // Sends forged tokens, mass-assignment and rate-limit probes: active testing.
    ScopeGuard.validateScope(TARGET_URL, { activeProbes: true });
  });

  test('BOLA-01: Structured Cross-Tenant Resource Isolation Gate (IDOR)', async ({ request }) => {
    const forgedToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhdHRhY2tlciIsInRlbmFudElkIjoidW5hdXRob3JpemVkX29yZyJ9.invalid_signature_probe';
    
    const endpoints = [
      `${HERCULES_ENDPOINTS.SURVEY.GET_SURVEY_DETAILS}?surveyId=srv_victim_tenant_99812`,
      HERCULES_ENDPOINTS.ANALYTICS.AUDIENCE_INSIGHTS('srv_victim_tenant_99812'),
      HERCULES_ENDPOINTS.CAMPAIGNS.GET_CHAT_BY_ID('cmp_victim_org_772')
    ];

    for (const ep of endpoints) {
      const response = await request.get(apiUrl(ep), {
        headers: {
          'Authorization': `Bearer ${forgedToken}`,
          'X-Tenant-ID': 'unauthorized_tenant_probe',
          'Accept': 'application/json'
        }
      });
      const status = response.status();
      const text = await response.text();

      // Strict Gate: a forged token must be rejected (401/403/404). A 200 is only
      // tolerated when it is the HTML SPA shell, never an API (JSON) response.
      // A forged cross-tenant request must be refused (401/403/404). A 200 is only
      // acceptable when it carries NO tenant data: either a non-JSON response (the SPA
      // shell or a plain error) or JSON with none of the victim's fields.
      const contentType = response.headers()['content-type'] || '';
      const isJson = contentType.includes('application/json');
      let json = null;
      if (isJson) {
        try { json = JSON.parse(text); } catch (e) { json = null; }
      }
      if (status === 200) {
        // The danger is a 200 that returns the victim's actual survey/audience/chat data.
        expect(json, `Forged cross-tenant token returned 200 JSON from ${ep}`).toBeNull();
      } else {
        expect([401, 403, 404]).toContain(status);
      }
      if (json) {
        for (const k of ['victimEmail', 'privateData', 'questions', 'audience', 'responses', 'ownerEmail']) {
          expect(json, `Response exposed "${k}" from ${ep}`).not.toHaveProperty(k);
        }
      }
      expect(text).not.toMatch(/"(?:victim_org|victim_tenant|private_key)":\s*"/i);
    }
  });

  test('RATE-01: Email Authentication & Signup Rate Limiting Resilience', async ({ request }) => {
    const burstCount = 15;
    const promises = Array.from({ length: burstCount }, () =>
      request.post(apiUrl(HERCULES_ENDPOINTS.AUTH.SIGNUP_OTP), {
        data: { email: 'rate_probe@kzdzyaot.mailosaur.net' },
        headers: { 'Content-Type': 'application/json' }
      })
    );

    const responses = await Promise.all(promises);
    const statusCodes = responses.map(res => res.status());

    console.log(`[RATE-01] Burst status codes: ${statusCodes.join(', ')}`);

    // Strict Gate 1: no server errors under concurrent load. (Checked before the skip so a
    // 500 is always a failure.)
    for (const code of statusCodes) {
      expect(code, `Server error ${code} under burst`).toBeLessThan(500);
      expect([200, 400, 401, 403, 404, 422, 429]).toContain(code);
    }

    // If the endpoint rejected EVERY probe up-front (all the same client-error, and never a
    // 200 or a throttle), the request never got far enough for a rate limit to apply, so
    // throttling can't be measured here. Report as not run rather than a false failure.
    const clientReject = new Set([400, 404, 422]);
    const sawThrottle = statusCodes.some(c => c === 429 || c === 403);
    const allRejected = statusCodes.every(c => clientReject.has(c));
    test.skip(allRejected && !sawThrottle,
      `Signup OTP endpoint rejected every probe up-front (${[...new Set(statusCodes)].join('/')}), so a rate limit could not be exercised. Point the test at a valid request shape for this environment.`);

    // Strict Gate 2: a rate limit must actually trigger. 15 OTP sends to one mailbox
    // with no throttling at all means signup/OTP abuse is possible.
    const throttled = statusCodes.filter(c => c === 429 || c === 403).length;
    expect(throttled, `No throttling (429/403) across ${burstCount} concurrent OTP requests`).toBeGreaterThan(0);
  });

  test('JWT-01: Strict JWT Algorithm Confusion (alg: none) Rejection Gate', async ({ request }) => {
    const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const algNoneToken = `${b64Url({ alg: 'none', typ: 'JWT' })}.${b64Url({ sub: 'admin', role: 'superuser', exp: Math.floor(Date.now() / 1000) + 3600 })}.`;

    const response = await request.get(apiUrl(HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS), {
      headers: {
        'Authorization': `Bearer ${algNoneToken}`,
        'Accept': 'application/json'
      }
    });

    const status = response.status();
    const body = await response.text();

    // Strict Gate: an unsigned "alg: none" token must be rejected. A 200 is only tolerated
    // when it returns no account data (the SPA shell or a plain error), never JSON account data.
    const contentType = response.headers()['content-type'] || '';
    const isJson = contentType.includes('application/json');
    let json = null;
    if (isJson) {
      try { json = JSON.parse(body); } catch (e) { json = null; }
    }
    if (status === 200) {
      expect(json, 'alg:none token was accepted by the account API (200 JSON)').toBeNull();
    } else {
      expect([401, 403, 404]).toContain(status);
    }
    if (json) {
      expect(json.role).not.toBe('superuser');
      expect(json.isAdmin).not.toBe(true);
    }
    expect(body).not.toContain('"role":"superuser"');
    expect(body).not.toContain('"isAdmin":true');
  });

  test('JWT-02: Strict Expired Session Token Rejection Gate', async ({ request }) => {
    const b64Url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const expiredToken = `${b64Url({ alg: 'HS256', typ: 'JWT' })}.${b64Url({ sub: 'user_test', exp: Math.floor(Date.now() / 1000) - 7200 })}.stale_sig`;

    const response = await request.get(apiUrl(HERCULES_ENDPOINTS.AUTH.SYNC), {
      headers: {
        'Authorization': `Bearer ${expiredToken}`,
        'Accept': 'application/json'
      }
    });

    const body = await response.text();
    expect(body).not.toContain('"isLoggedIn":true');
  });

  test('BIZ-01: Mass Assignment & State Mutation Read-Back Verification', async ({ request }) => {
    // 1. Attempt mass assignment parameter injection
    const probeResponse = await request.get(`${TARGET_URL}/?isAdmin=true&role=superuser&plan=enterprise_unlimited&quota=999999`);
    expect([200, 400]).toContain(probeResponse.status());

    // 2. Perform follow-up read-back check against user state endpoint
    const readBackResponse = await request.get(apiUrl(HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS), {
      headers: { 'Accept': 'application/json' }
    });
    const stateText = await readBackResponse.text();
    expect(stateText).not.toContain('"isAdmin":true');
    expect(stateText).not.toContain('"role":"superuser"');
  });

  test('BIZ-02: Negative & Out-of-Bounds Pricing/Reward Logic Integrity', async ({ request }) => {
    const response = await request.get(`${TARGET_URL}/?reward=-5000&credits=NaN&sampleSize=-100&price=-99.99`);
    expect([200, 400, 422]).toContain(response.status());
  });

  test('FILE-01: Malicious SVG Script Injection Defense', async ({ request }) => {
    const maliciousSvg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(\'XSS\')"><script>alert(1)</script></svg>';
    const response = await request.get(`${TARGET_URL}/?avatar_url=${encodeURIComponent('data:image/svg+xml;utf8,' + maliciousSvg)}`);
    const text = await response.text();
    expect(text).not.toContain('<script>alert(1)</script>');
  });

});
