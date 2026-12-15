/**
 * tenantAuthSetup.js
 *
 * Logs in the two disposable test accounts used by the logged-in security tests
 * (tests/security/AccessControlMultiTenant, PaymentIntegrity, StoredXssAndLlm,
 * BusinessLogicAbuse, AuthOtpAndEnumeration) and saves their sessions, so CI only needs
 * email + password secrets instead of hand-captured session files.
 *
 *   TENANT_A_EMAIL / TENANT_A_PASSWORD   account A ("victim")
 *   TENANT_B_EMAIL / TENANT_B_PASSWORD   account B ("attacker")
 *
 * Writes .auth/tenantA.json and .auth/tenantB.json (git-ignored) and, on GitHub Actions,
 * exports TENANT_A_STATE / TENANT_B_STATE for later steps. Each session is verified
 * (account API returns 200 JSON) before it is used. Uses the existing fixed-account
 * email/password flow in utils/HerculesEmailAuth.js, which never signs up new accounts.
 *
 * Production: these tests change data on the test accounts (rename a survey, spend
 * credits, create payment orders). They only run against hercules.works when
 * ALLOW_PRODUCTION_LOGGED_IN_TESTS=true.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const herculesConfig = require('../config/hercules.config');
const apiUrl = herculesConfig.resolveApiUrl;
const HERCULES_ENDPOINTS = require('../config/herculesEndpoints');

const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
const PRODUCTION_HOSTS = ['hercules.works', 'www.hercules.works'];
const AUTH_DIR = path.resolve(__dirname, '..', '.auth');

async function login(which) {
  const email = process.env[`TENANT_${which}_EMAIL`];
  const password = process.env[`TENANT_${which}_PASSWORD`];
  if (!email || !password) return { which, ok: false, reason: `TENANT_${which}_EMAIL / TENANT_${which}_PASSWORD not set` };

  // HerculesEmailAuth reads these at call time and refuses to sign up new accounts.
  process.env.HERCULES_MONITOR_EMAIL = email;
  process.env.HERCULES_MONITOR_PASSWORD = password;
  process.env.MONITOR_FRESH_ACCOUNT = 'false';
  const { ensureSignedIn } = require('../utils/HerculesEmailAuth');

  const out = path.join(AUTH_DIR, `tenant${which}.json`);
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await ensureSignedIn(page, { baseUrl: TARGET_URL, log: (m) => console.log(`[tenant ${which}] ${m}`) });
    const res = await context.request.get(apiUrl(HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS), {
      headers: { Accept: 'application/json' }, failOnStatusCode: false,
    });
    const json = (res.headers()['content-type'] || '').includes('application/json');
    if (res.status() !== 200 || !json) {
      return { which, ok: false, reason: `login looked successful but the account API answered ${res.status()}${json ? '' : ' (not JSON)'}` };
    }
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    await context.storageState({ path: out });
    fs.chmodSync(out, 0o600);
    return { which, ok: true, file: out };
  } catch (e) {
    return { which, ok: false, reason: e.message.split('\n')[0] };
  } finally {
    await browser.close();
  }
}

(async () => {
  const host = new URL(TARGET_URL).hostname.toLowerCase();
  if (PRODUCTION_HOSTS.includes(host) && process.env.ALLOW_PRODUCTION_LOGGED_IN_TESTS !== 'true') {
    console.log('[tenantAuthSetup] Production target and ALLOW_PRODUCTION_LOGGED_IN_TESTS is not true: logged-in tests will be skipped.');
    return;
  }
  for (const which of ['A', 'B']) {
    const r = await login(which);
    if (r.ok) {
      console.log(`[tenantAuthSetup] Account ${which}: logged in and verified.`);
      if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, `TENANT_${which}_STATE=${r.file}\n`);
    } else {
      console.log(`[tenantAuthSetup] Account ${which}: not available (${r.reason}). Tests needing it will be skipped.`);
    }
  }
})().catch((e) => {
  console.error('[tenantAuthSetup] Setup error:', e.message);
  process.exitCode = 1;
});
