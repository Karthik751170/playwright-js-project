/**
 * MisconfigDiscovery.spec.js
 * OWASP 2025 A02 - Security Misconfiguration + A03 - Supply Chain (SRI).
 * - Directory listing on common paths.
 * - Subresource Integrity (SRI) on third-party (cross-origin) scripts.
 * - Public cloud storage bucket exposure referenced by the app.
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL } = require('./helpers/securityContext');

test.use({ headless: true }); // config sets headless:false for interactive auth setup; security tests run headless

test.describe('A02 - Directory listing', () => {
  test('DIRLIST-01: common directories do not return an index listing', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    const dirs = ['/assets/', '/static/', '/uploads/', '/public/', '/files/', '/.well-known/', '/images/'];
    for (const d of dirs) {
      const res = await ctx.get(d);
      if (res.status() !== 200) continue;
      const body = await res.text();
      expect(body, `Directory listing exposed at ${d}`).not.toMatch(/<title>Index of\s|Directory listing for\s|\[To Parent Directory\]/i);
    }
    await ctx.dispose();
  });
});

test.describe('A03 - Subresource Integrity on third-party scripts', () => {
  test('SRI-01: cross-origin <script> tags carry an integrity hash', async ({ page }) => {
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
    const host = new URL(TARGET_URL).hostname;
    const scripts = await page.$$eval('script[src]', (els) =>
      els.map((e) => ({ src: e.getAttribute('src') || '', integrity: !!e.getAttribute('integrity') }))
    ).catch(() => []);

    const thirdParty = scripts.filter((s) => {
      try { return s.src.startsWith('http') && new URL(s.src).hostname !== host; } catch { return false; }
    });
    test.skip(thirdParty.length === 0, 'No third-party scripts on the page — SRI not applicable.');

    const missing = thirdParty.filter((s) => !s.integrity).map((s) => s.src);
    expect(missing, `Third-party scripts without SRI integrity: ${missing.join(', ')}`).toHaveLength(0);
  });
});

test.describe('A02 - Cloud storage bucket exposure', () => {
  test('BUCKET-01: storage buckets referenced by the app are not publicly listable', async ({ page }) => {
    await page.goto(TARGET_URL, { waitUntil: 'networkidle' }).catch(() => {});
    const html = await page.content().catch(() => '');
    const buckets = new Set();
    for (const m of html.matchAll(/https?:\/\/storage\.googleapis\.com\/([a-z0-9._-]+)/gi)) buckets.add(m[1]);
    for (const m of html.matchAll(/https?:\/\/([a-z0-9._-]+)\.s3[.-][a-z0-9-]*\.amazonaws\.com/gi)) buckets.add(m[1]);
    test.skip(buckets.size === 0, 'No cloud storage buckets referenced on the page.');

    const ctx = await request.newContext();
    for (const b of buckets) {
      // A public LIST (not just read) is the misconfiguration: an index of all objects.
      const listUrl = b.includes('.') && !b.startsWith('http')
        ? `https://storage.googleapis.com/${b}?delimiter=/`
        : `https://storage.googleapis.com/${b}`;
      const res = await ctx.get(listUrl).catch(() => null);
      if (!res) continue;
      const body = await res.text().catch(() => '');
      expect(body, `Bucket ${b} is publicly listable`).not.toMatch(/<ListBucketResult|<Contents>|"items"\s*:/i);
    }
    await ctx.dispose();
  });
});
