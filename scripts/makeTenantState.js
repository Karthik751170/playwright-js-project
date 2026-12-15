/**
 * makeTenantState.js
 * Capture a logged-in Playwright storageState for a security-suite test account.
 *
 * It opens your real Chrome, you log in BY HAND (SSO, OTP, whatever your flow is — this script
 * never types a password and never tries to defeat bot protection), and once you reach the
 * dashboard it saves the session to .auth/<name>.json for the security tests to reuse.
 *
 *   node scripts/makeTenantState.js tenantA
 *   node scripts/makeTenantState.js tenantB
 *
 * Then point the suite at the files:
 *   TENANT_A_STATE=.auth/tenantA.json  TENANT_B_STATE=.auth/tenantB.json
 *
 * Do NOT commit .auth/ — it is git-ignored. In CI, paste each file's contents as a GitHub Secret.
 */

const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const herculesConfig = require('../config/hercules.config');

const name = process.argv[2];
if (!name || !/^[\w-]+$/.test(name)) {
  console.error('Usage: node scripts/makeTenantState.js <name>   (e.g. tenantA)');
  process.exit(1);
}

const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
const outDir = path.resolve(__dirname, '..', '.auth');
const outFile = path.join(outDir, `${name}.json`);

(async () => {
  fs.mkdirSync(outDir, { recursive: true });

  // Your real Chrome, headed. You drive the login; this script only watches and saves.
  const browser = await chromium.launch({ headless: false, channel: 'chrome' });
  const context = await browser.newContext();
  const page = await context.newPage();

  console.log(`\nOpening ${TARGET_URL} — log in as "${name}" in the window that appears.`);
  console.log('When you are on the dashboard, come back here and press ENTER to save the session.\n');
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});

  await new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.once('data', () => resolve());
  });

  await context.storageState({ path: outFile });
  const cookies = (await context.cookies()).length;
  await browser.close();

  console.log(`\n✅ Saved ${outFile}  (${cookies} cookies).`);
  console.log(`   Set TENANT_${name.replace(/^tenant/i, '').toUpperCase()}_STATE=.auth/${name}.json`);
  process.exit(0);
})().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
