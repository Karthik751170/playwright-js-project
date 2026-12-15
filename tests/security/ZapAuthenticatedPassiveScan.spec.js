/**
 * Authenticated OWASP ZAP passive scan.
 *
 * Runs only when scripts/zapAuthSetup.js has produced a VERIFIED session
 * (.auth/zap-user.json + zap-auth-status.json with verified=true). It re-checks the
 * session through the ZAP proxy before scanning, so the report's "authenticated" flag is
 * based on observed behaviour, not on an environment variable.
 *
 * Passive only: browser traffic is proxied through ZAP; no spider, no attack payloads.
 * Navigation avoids destructive or billing routes.
 */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../../fixtures/zapFixture');
const herculesConfig = require('../../config/hercules.config');
const HERCULES_ENDPOINTS = require('../../config/herculesEndpoints');

const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
const STATE_PATH = path.resolve(process.cwd(), '.auth/zap-user.json');
const STATUS_PATH = path.resolve(process.cwd(), 'test-results/security/zap-auth-status.json');
const REPORT_PATH = path.resolve(process.cwd(), 'test-results/security/zap-authenticated-passive-report-raw.html');
const META_PATH = path.resolve(process.cwd(), 'test-results/security/zap-authenticated-passive-metadata.json');

// Never navigate to anything that could log out, delete, pay or change plans.
const UNSAFE_ROUTE = /(logout|log-out|sign-?out|delete|remove|destroy|cancel|billing|checkout|payment|pay|upgrade|subscribe|plan)/i;
const SEED_ROUTES = ['/ai', '/dashboard', '/settings'];
const MAX_ROUTES = 15;

function readStatus() {
  try { return JSON.parse(fs.readFileSync(STATUS_PATH, 'utf-8')); } catch (e) { return null; }
}

const status = readStatus();
const sessionReady = fs.existsSync(STATE_PATH) && status && status.verified === true;

test.describe('OWASP ZAP Authenticated Passive Scan - Hercules Platform', () => {
  test.skip(!sessionReady, `No verified authenticated session: ${status ? (status.reason || status.evidence || 'unverified') : 'zapAuthSetup.js not run'}`);
  test.use({ zapStorageState: STATE_PATH });

  test.beforeAll(async ({ zap }) => {
    const host = new URL(TARGET_URL).hostname.toLowerCase();
    expect(['hercules.works', 'www.hercules.works'], 'Authenticated scanning of production is out of scope').not.toContain(host);
    if (!(await zap.isReady())) throw new Error('OWASP ZAP daemon is not reachable. Start it with `npm run zap:start`.');
    await zap.newSession('Hercules_Authenticated_Passive_Scan', true);
  });

  test('Authenticated user flows pass the ZAP passive gate', async ({ page, context, zap }) => {
    // 1. Re-verify authentication THROUGH the proxy (observed, not assumed).
    const res = await context.request.get(`${TARGET_URL}${HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS}`, {
      headers: { Accept: 'application/json' }, failOnStatusCode: false,
    });
    const isJson = (res.headers()['content-type'] || '').includes('application/json');
    expect(res.status(), 'Session is not authenticated through the ZAP proxy').toBe(200);
    expect(isJson, 'Account endpoint did not return JSON for the session').toBe(true);
    const authEvidence = `GET ${HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS} via ZAP proxy: HTTP ${res.status()} JSON; setup check: ${status.evidence}`;

    // 2. Visit logged-in routes so ZAP passively inspects authenticated responses.
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    const discovered = await page.$$eval('a[href^="/"]', as => as.map(a => a.getAttribute('href')));
    const routes = [...new Set([...SEED_ROUTES, ...discovered])]
      .map(r => r.split('#')[0])
      .filter(r => r && r !== '/' && !UNSAFE_ROUTE.test(r))
      .slice(0, MAX_ROUTES);

    const visited = ['/'];
    for (const route of routes) {
      try {
        await page.goto(`${TARGET_URL}${route}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
        await page.waitForTimeout(2000);
        visited.push(route);
      } catch (err) {
        console.log(`[ZAP-AUTH] Could not load ${route}: ${err.message}`);
      }
    }

    // 3. The session must still be valid after browsing (nothing logged us out).
    const after = await context.request.get(`${TARGET_URL}${HERCULES_ENDPOINTS.ACCOUNT.GET_DETAILS}`, {
      headers: { Accept: 'application/json' }, failOnStatusCode: false,
    });
    expect(after.status(), 'Session was lost during the scan; results would not be authenticated').toBe(200);

    await zap.waitForPassiveScan(90000);
    const summary = await zap.getAlertSummary(TARGET_URL);
    console.table(summary);
    await zap.saveReport(REPORT_PATH, 'html', 'Authenticated Passive Security Scan - ' + TARGET_URL);
    const scanMeta = await zap.writeScanMetadata(META_PATH, {
      target: TARGET_URL,
      policy: 'passive, authenticated (proxied browser traffic, no spider, no attacks)',
      authenticated: true,
      authEvidence,
      routes: visited,
    });
    // Plain-English report (same layout as the security suite report); ZAP's raw report is zap-authenticated-passive-report-raw.html.
    await zap.saveFriendlyReport(path.resolve(process.cwd(), 'test-results/security/zap-authenticated-passive-report.html'), { target: TARGET_URL, meta: scanMeta });

    await zap.assertThresholds({ baseUrl: TARGET_URL, maxHigh: 0, maxMedium: 0, maxLow: 15 });
  });
});
