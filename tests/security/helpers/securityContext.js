/**
 * securityContext.js
 * Shared helpers for authenticated AppSec tests.
 *
 * These tests require REAL, dedicated test accounts on the target environment.
 * Provide them as Playwright storageState files via environment variables:
 *   TENANT_A_STATE  - storageState json for test account A (the "victim")
 *   TENANT_B_STATE  - storageState json for test account B (the "attacker")
 * and, where a raw bearer token is needed for direct API calls:
 *   TENANT_A_TOKEN, TENANT_B_TOKEN
 *
 * Never commit these files or tokens. In CI, inject them from GitHub Secrets.
 * If a required credential is absent the test SKIPS with a visible reason
 * rather than passing silently.
 */

const fs = require('fs');
const herculesConfig = require('../../../config/hercules.config');

const TARGET_URL = process.env.TARGET_URL || herculesConfig.baseUrl || 'https://dev.hercules.works';
// API calls must go to the API host, not the web host. When the web host is overridden
// via TARGET_URL, resolveApiUrl still uses the configured core/AI API hosts.
const API_BASE = herculesConfig.coreApiUrl || TARGET_URL;
const AI_API_BASE = herculesConfig.aiApiUrl || TARGET_URL;
const apiUrl = (endpoint) => herculesConfig.resolveApiUrl(endpoint);

function stateFor(which) {
  const p = process.env[`TENANT_${which}_STATE`];
  if (p && fs.existsSync(p)) return p;
  return null;
}

function tokenFor(which) {
  return process.env[`TENANT_${which}_TOKEN`] || null;
}

/**
 * Guard a test body: skip (not pass) when the named credentials are missing.
 * @param {import('@playwright/test').TestType} test
 * @param {string[]} need - e.g. ['A_STATE','B_STATE'] or ['A_TOKEN']
 */
function requireCreds(test, need) {
  const missing = need.filter((n) => {
    if (n.endsWith('_STATE')) return !stateFor(n.split('_')[0]);
    if (n.endsWith('_TOKEN')) return !tokenFor(n.split('_')[0]);
    return true;
  });
  test.skip(
    missing.length > 0,
    `Missing test credentials: ${missing.join(', ')}. Set them (GitHub Secrets in CI) to run this authenticated test.`
  );
}

module.exports = { TARGET_URL, API_BASE, AI_API_BASE, apiUrl, stateFor, tokenFor, requireCreds };
