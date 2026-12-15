/**
 * zapAuthSetup.js
 *
 * Prepares a logged-in browser session for the authenticated ZAP scan, and proves it is
 * really logged in before any scan relies on it.
 *
 * Session sources (first one configured wins):
 *   1. ZAP_AUTH_STORAGE_STATE_B64  base64 of a Playwright storageState JSON for a dedicated
 *                                  test account (CI secret). Recommended.
 *   2. ZAP_AUTH_EMAIL + ZAP_AUTH_PASSWORD
 *                                  signs in to an EXISTING dedicated test account with email +
 *                                  password (utils/HerculesEmailAuth.js). Never signs up.
 *   3. ZAP_AUTH_MODE=mailosaur     provisions a fresh test account through the existing
 *                                  Mailosaur signup flow (needs MAILOSAUR_LOGIN_EMAIL /
 *                                  MAILOSAUR_LOGIN_PASSWORD). Creates a new account each run.
 *
 * Safety:
 *   - Only runs against approved test environments (ZAP_AUTH_ALLOWED_HOSTS, default dev and
 *     preprod). Production is always refused: authenticated scanning there is out of scope.
 *   - Never prints session cookies or tokens.
 *
 * Output:
 *   .auth/zap-user.json                          storage state (git-ignored)
 *   test-results/security/zap-auth-status.json   { configured, verified, evidence, ... }
 *
 * Exit codes: 0 = verified session ready, or not configured (status file says which);
 *             1 = configured but the session could not be verified, or target not allowed.
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const herculesConfig = require('../config/hercules.config');
const apiUrl = herculesConfig.resolveApiUrl;
const HERCULES_ENDPOINTS = require('../config/herculesEndpoints');

const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
const STATE_PATH = path.resolve(__dirname, '..', '.auth', 'zap-user.json');
const STATUS_PATH = path.resolve(__dirname, '..', 'test-results', 'security', 'zap-auth-status.json');
const ALLOWED_HOSTS = (process.env.ZAP_AUTH_ALLOWED_HOSTS || 'dev.hercules.works,prod.hercules.works')
  .split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
const PRODUCTION_HOSTS = ['hercules.works', 'www.hercules.works'];

function writeStatus(status) {
  fs.mkdirSync(path.dirname(STATUS_PATH), { recursive: true });
  fs.writeFileSync(STATUS_PATH, JSON.stringify({ target: TARGET_URL, timestamp: new Date().toISOString(), ...status }, null, 2));
  console.log(`[zapAuthSetup] ${JSON.stringify(status)}`);
}

/**
 * Proves the session is authenticated using two independent signals:
 *  - the account API returns 200 JSON for this session, and
 *  - the same API returns 401/403 (or no JSON account) WITHOUT the session.
 * Both must hold, so a public endpoint cannot be mistaken for a logged-in one.
 */
async function verifySession(statePath) {
  const browser = await chromium.launch({ headless: true });
  try {
    const authed = await browser.newContext({ storageState: statePath, ignoreHTTPSErrors: true });
    const anon = await browser.newContext({ ignoreHTTPSErrors: true });
    const url = apiUrl(HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS);
    const headers = { Accept: 'application/json' };

    const a = await authed.request.get(url, { headers, failOnStatusCode: false });
    const b = await anon.request.get(url, { headers, failOnStatusCode: false });
    const aJson = (a.headers()['content-type'] || '').includes('application/json');
    const bJson = (b.headers()['content-type'] || '').includes('application/json');
    let aBody = null;
    if (aJson) { try { aBody = await a.json(); } catch (e) { aBody = null; } }

    const authedOk = a.status() === 200 && aJson && aBody && typeof aBody === 'object';
    const anonRejected = [401, 403].includes(b.status()) || !bJson;
    const evidence = `GET ${HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS}: with session HTTP ${a.status()} (${aJson ? 'JSON' : 'non-JSON'}, ` +
      `keys: ${aBody ? Object.keys(aBody).slice(0, 8).join('|') : 'n/a'}); without session HTTP ${b.status()} (${bJson ? 'JSON' : 'non-JSON'})`;

    await authed.close();
    await anon.close();
    return { verified: Boolean(authedOk && anonRejected), evidence };
  } finally {
    await browser.close();
  }
}

async function loginWithPassword() {
  // Reuse the repo's fixed-account email/password sign-in. It refuses to sign up a new
  // account and throws if the dashboard does not load.
  process.env.HERCULES_MONITOR_EMAIL = process.env.ZAP_AUTH_EMAIL;
  process.env.HERCULES_MONITOR_PASSWORD = process.env.ZAP_AUTH_PASSWORD;
  process.env.MONITOR_FRESH_ACCOUNT = 'false';
  const { ensureSignedIn } = require('../utils/HerculesEmailAuth');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    const { method } = await ensureSignedIn(page, { baseUrl: TARGET_URL, log: (m) => console.log(m) });
    await context.storageState({ path: STATE_PATH });
    fs.chmodSync(STATE_PATH, 0o600);
    await context.close();
    return method;
  } finally {
    await browser.close();
  }
}

async function provisionWithMailosaur() {
  const { setupMailosaurAccount } = require('../tests/utils/MailosaurSetup');
  const browser = await chromium.launch({ headless: true });
  try {
    const { herculesContext } = await setupMailosaurAccount(browser);
    await herculesContext.storageState({ path: STATE_PATH });
    await herculesContext.close();
  } finally {
    await browser.close();
  }
}

(async () => {
  const host = new URL(TARGET_URL).hostname.toLowerCase();
  if (PRODUCTION_HOSTS.includes(host)) {
    writeStatus({ configured: false, verified: false, reason: 'Refused: authenticated scanning of production is out of scope.' });
    process.exit(1);
  }
  if (!ALLOWED_HOSTS.includes(host)) {
    writeStatus({ configured: false, verified: false, reason: `Refused: ${host} is not in ZAP_AUTH_ALLOWED_HOSTS.` });
    process.exit(1);
  }

  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  let source = null;

  if (process.env.ZAP_AUTH_STORAGE_STATE_B64) {
    const json = Buffer.from(process.env.ZAP_AUTH_STORAGE_STATE_B64, 'base64').toString('utf-8');
    JSON.parse(json); // fail fast on a malformed secret
    fs.writeFileSync(STATE_PATH, json, { mode: 0o600 });
    source = 'storage-state secret';
  } else if (process.env.ZAP_AUTH_EMAIL && process.env.ZAP_AUTH_PASSWORD) {
    const method = await loginWithPassword();
    source = `email/password login (${method})`;
  } else if ((process.env.ZAP_AUTH_MODE || '').toLowerCase() === 'mailosaur') {
    await provisionWithMailosaur();
    source = 'mailosaur provisioning';
  } else {
    if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
    writeStatus({ configured: false, verified: false, reason: 'No session source configured (set ZAP_AUTH_EMAIL + ZAP_AUTH_PASSWORD, ZAP_AUTH_STORAGE_STATE_B64, or ZAP_AUTH_MODE=mailosaur).' });
    process.exit(0);
  }

  const { verified, evidence } = await verifySession(STATE_PATH);
  if (!verified) {
    fs.unlinkSync(STATE_PATH); // never scan with an unverified session
    writeStatus({ configured: true, source, verified: false, evidence });
    process.exit(1);
  }
  writeStatus({ configured: true, source, verified: true, evidence });
})().catch((err) => {
  if (fs.existsSync(STATE_PATH)) fs.unlinkSync(STATE_PATH);
  writeStatus({ configured: true, verified: false, reason: `Setup error: ${err.message}` });
  process.exit(1);
});
