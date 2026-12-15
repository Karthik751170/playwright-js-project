const { test, expect } = require('../../fixtures/zapFixture');
const herculesConfig = require('../../config/hercules.config');
const path = require('path');
const { prepareContext, crawlApp } = require('./helpers/zapScope');

/**
 * Passive scan with a REAL crawl. Passive scanning only analyses traffic that flows through
 * the proxy, so coverage is only as good as the crawl. We run the traditional spider AND the
 * AJAX spider (essential for this Next.js SPA) and seed the API endpoints, across a context
 * that covers both the web host and the API host. The gate then considers web + API findings.
 */
test.describe('OWASP ZAP Passive Security Scan - Hercules Platform', () => {
  const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
  const REPORT_PATH = path.resolve(process.cwd(), 'test-results/security/zap-passive-report-raw.html');

  test.beforeAll(async ({ zap }) => {
    const isReady = await zap.isReady();
    if (!isReady) {
      throw new Error(
        'OWASP ZAP daemon is not reachable on ' +
        (process.env.ZAP_URL || 'http://127.0.0.1:8080') +
        '. Please start ZAP first (e.g., using `npm run zap:start`).'
      );
    }
    await zap.newSession('Hercules_Passive_Scan', true);
  });

  test('Crawl (spider + AJAX spider) and validate passive security posture', async ({ zap }) => {
    test.setTimeout(600000);

    const { hosts } = await prepareContext(zap, TARGET_URL, { includeApi: true });

    console.log('[ZAP] Crawling (traditional + AJAX spider) and seeding API endpoints...');
    const crawl = await crawlApp(zap, TARGET_URL, { includeApi: true });
    console.log(`[ZAP] Crawl complete: ${crawl.urlsInTree} URLs in tree, AJAX spider found ${crawl.ajaxResults}.`);

    // The AJAX spider is what gives a SPA any coverage. A near-empty tree means the scan is
    // not actually testing the app — fail loudly rather than report a hollow "all clear".
    expect(crawl.urlsInTree, 'ZAP crawled almost nothing — passive results would be meaningless').toBeGreaterThan(5);

    console.log('[ZAP] Waiting for passive scan queue to drain...');
    await zap.waitForPassiveScan(180000);

    const summary = await zap.getAlertSummary(TARGET_URL);
    console.log('\n================ OWASP ZAP PASSIVE SUMMARY ================');
    console.table(summary);

    await zap.saveReport(REPORT_PATH, 'html', 'Passive Security Scan Report - ' + TARGET_URL);
    const scanMeta = await zap.writeScanMetadata(path.resolve(process.cwd(), 'test-results/security/zap-passive-metadata.json'), {
      target: TARGET_URL,
      policy: `passive, crawled (traditional + AJAX spider, API seeded; ${crawl.urlsInTree} URLs)`,
      authenticated: false,
      authEvidence: 'anonymous session by design',
      routes: [`crawled ${crawl.urlsInTree} URLs across ${hosts.length} host(s)`],
    });
    await zap.saveFriendlyReport(path.resolve(process.cwd(), 'test-results/security/zap-passive-report.html'), { target: TARGET_URL, meta: scanMeta });

    // Gate across BOTH the web host and the API host.
    await zap.assertThresholds({ hosts, maxHigh: 0, maxMedium: 0, maxLow: 15 });
  });
});
