/**
 * InjectionAdvanced.spec.js
 * OWASP 2025 A05 - Injection (beyond the SVG/SQL probes already covered).
 * Reflected XSS, DOM-based XSS, OS command injection, template injection (SSTI),
 * and prototype-pollution / unsafe-deserialization.
 *
 * Reflected/DOM/SSTI run unauthenticated. Command injection and prototype pollution
 * exercise processing endpoints and are credential-gated (skip, never silent pass).
 */

const { test, expect, request } = require('@playwright/test');
const { TARGET_URL, stateFor, requireCreds } = require('./helpers/securityContext');
const EP = require('../../config/herculesEndpoints');

test.use({ headless: true }); // config sets headless:false for interactive auth setup; security tests run headless

const XSS_MARK = 'xss7h3r3';
const XSS = `"'><script>${XSS_MARK}()</script>`;

test.describe('A05 - Reflected & template injection (unauthenticated)', () => {
  test('RXSS-01: a payload reflected from the query string is escaped, not executable', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    // Try a public search surface and the root; assert any reflection is HTML-escaped.
    const targets = [`${EP.SURVEY.SEARCH_SURVEY}?q=${encodeURIComponent(XSS)}`, `/?s=${encodeURIComponent(XSS)}`];
    for (const t of targets) {
      const res = await ctx.get(t);
      const ct = res.headers()['content-type'] || '';
      if (!ct.includes('text/html')) continue;
      const body = await res.text();
      // The raw executable form must never appear verbatim in an HTML response.
      expect(body, `Unescaped reflected payload at ${t}`).not.toContain(`<script>${XSS_MARK}()</script>`);
    }
    await ctx.dispose();
  });

  test('SSTI-01: template expressions are not evaluated server-side', async () => {
    const ctx = await request.newContext({ baseURL: TARGET_URL });
    const probes = ['{{7*7}}', '${7*7}', '<%= 7*7 %>', '#{7*7}'];
    for (const p of probes) {
      const res = await ctx.get(`/?name=${encodeURIComponent(p)}`);
      const body = await res.text();
      // 49 appearing where we injected 7*7 indicates server-side template evaluation.
      expect(body, `SSTI evaluated ${p} -> 49`).not.toMatch(/\b49\b(?=[^0-9]*<\/)/);
    }
    await ctx.dispose();
  });
});

test.describe('A05 - DOM-based XSS (rendered)', () => {
  test('DOMXSS-01: a hash/query payload does not reach a sink and execute', async ({ page }) => {
    let dialogFired = false;
    page.on('dialog', async (d) => { dialogFired = true; await d.dismiss(); });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));

    const url = `${TARGET_URL}/#<img src=x onerror=window.__xss=1>`;
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(1500);
    const polluted = await page.evaluate(() => !!window.__xss).catch(() => false);

    expect(dialogFired, 'A script dialog fired from a DOM payload').toBeFalsy();
    expect(polluted, 'Injected handler executed (DOM XSS sink reached)').toBeFalsy();
  });
});

test.describe('A05 - Command injection & prototype pollution (authenticated)', () => {
  let ctx;
  test.beforeAll(async () => {
    requireCreds(test, ['A_STATE']);
    ctx = await request.newContext({ baseURL: TARGET_URL, storageState: stateFor('A') });
  });
  test.afterAll(async () => ctx?.dispose());

  test('CMDI-01: OS command metacharacters do not cause a timed delay (blind RCE)', async () => {
    requireCreds(test, ['A_STATE']);
    const baseline = Date.now();
    await ctx.post(EP.SURVEY.GENERATE_QUESTIONS, { data: { prompt: 'baseline timing', topic: 'test' } });
    const baseMs = Date.now() - baseline;

    const payloads = ['test; sleep 8', 'test`sleep 8`', 'test$(sleep 8)', 'test | sleep 8'];
    for (const p of payloads) {
      const t0 = Date.now();
      await ctx.post(EP.SURVEY.GENERATE_QUESTIONS, { data: { prompt: p, topic: p } }).catch(() => {});
      const dt = Date.now() - t0;
      // A ~8s delay over baseline indicates the shell executed `sleep`.
      expect(dt, `Possible command execution for "${p}" (${dt}ms vs ~${baseMs}ms)`).toBeLessThan(baseMs + 6000);
    }
  });

  test('PROTO-01: a __proto__ payload does not pollute server-side object state', async () => {
    requireCreds(test, ['A_STATE']);
    await ctx.post(EP.ACCOUNT.UPDATE_DETAILS, {
      data: { name: 'proto-probe', __proto__: { isAdmin: true }, constructor: { prototype: { isAdmin: true } } },
    });
    const read = await ctx.get(EP.ACCOUNT.GET_DETAILS);
    const body = await read.text();
    expect(body).not.toMatch(/"isAdmin"\s*:\s*true/);
  });
});
