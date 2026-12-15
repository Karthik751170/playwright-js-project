const { test, expect } = require('../../fixtures/zapFixture');
const herculesConfig = require('../../config/hercules.config');
const path = require('path');
const fs = require('fs');
const { prepareContext, crawlApp } = require('./helpers/zapScope');

/**
 * Active scan, done properly:
 *   1. Build a context over the web + API hosts and exclude destructive/session-ending URLs
 *      (logout, delete, pay, deploy) — an active scan fires attacks, and without exclusions
 *      it can destroy data or drop an authenticated session.
 *   2. Authenticate (if a verified session is available) via a Replacer rule, so the whole
 *      scan stays logged in.
 *   3. CRAWL first (spider + AJAX spider + API seeding) — the active scanner can only attack
 *      requests that are in the tree; without a crawl it attacks nothing.
 *   4. Scan with a tuned, non-DoS policy, scoped to the context.
 */
test.describe('OWASP ZAP Active Penetration Scan - Hercules Platform', () => {
  const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
  const REPORT_PATH = path.resolve(process.cwd(), 'test-results/security/zap-active-report-raw.html');
  const AUTH_STATE = process.env.ZAP_AUTH_STATE || path.resolve(process.cwd(), '.auth/zap-user.json');

  test.beforeAll(async ({ zap }) => {
    const isReady = await zap.isReady();
    if (!isReady) {
      throw new Error(
        'OWASP ZAP daemon is not reachable on ' +
        (process.env.ZAP_URL || 'http://127.0.0.1:8080') +
        '. Please start ZAP first (e.g., using `npm run zap:start`).'
      );
    }
    await zap.newSession('Hercules_Active_Scan', true);
  });

  test('Crawl, then run a tuned active scan scoped to context (destructive URLs excluded)', async ({ zap }) => {
    test.setTimeout(30 * 60 * 1000);

    const authStatePath = fs.existsSync(AUTH_STATE) ? AUTH_STATE : undefined;
    const { contextId, hosts, authenticated, authEvidence } =
      await prepareContext(zap, TARGET_URL, { authStatePath, includeApi: true });
    console.log(`[ZAP Active] Context ready (authenticated=${authenticated}). Destructive URLs excluded.`);

    const crawl = await crawlApp(zap, TARGET_URL, { includeApi: true });
    console.log(`[ZAP Active] Crawl: ${crawl.urlsInTree} URLs in tree, AJAX found ${crawl.ajaxResults}.`);
    expect(crawl.urlsInTree, 'Nothing to attack — crawl produced an almost-empty tree').toBeGreaterThan(5);

    const policy = await zap.buildTunedScanPolicy('hercules-tuned');
    console.log(`[ZAP Active] Launching active scan with policy "${policy}" scoped to context ${contextId}...`);
    const scanId = await zap.startActiveScan(TARGET_URL, true, { contextId, scanPolicyName: policy, inScopeOnly: true });
    await zap.waitForActiveScan(scanId, 25 * 60 * 1000, 5000);
    console.log('[ZAP Active] Active scan complete.');

    const summary = await zap.getAlertSummary(TARGET_URL);
    console.table(summary);

    await zap.saveReport(REPORT_PATH, 'html', 'Active Security Scan Report - ' + TARGET_URL);
    const scanMeta = await zap.writeScanMetadata(path.resolve(process.cwd(), 'test-results/security/zap-active-metadata.json'), {
      target: TARGET_URL,
      policy: `active, tuned (no DoS), crawled & API-seeded, context-scoped; ${crawl.urlsInTree} URLs`,
      authenticated,
      authEvidence,
    });
    await zap.saveFriendlyReport(path.resolve(process.cwd(), 'test-results/security/zap-active-report.html'), { target: TARGET_URL, meta: scanMeta });

    await zap.assertThresholds({ hosts, maxHigh: 0, maxMedium: 0, maxLow: 10 });
  });
});
