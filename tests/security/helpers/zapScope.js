/**
 * zapScope.js
 * Shared setup for every ZAP scan so they use a proper DAST methodology instead of
 * eyeballing three hand-picked pages:
 *   - a ZAP Context covering BOTH the web host and the API host (so API findings count)
 *   - destructive/session-ending URL exclusions (logout, delete, pay, deploy, …)
 *   - optional authentication via a Replacer rule (keeps spider/AJAX/active authenticated)
 *   - a full crawl: traditional spider + AJAX spider (essential for the Next.js SPA) +
 *     API endpoint seeding (so the active scanner has real, parameterised requests)
 *   - native ZAP alert filters registered from the repo's suppressions
 *   - the list of in-scope hosts for the quality gate
 */
const fs = require('fs');
const path = require('path');
const herculesConfig = require('../../../config/hercules.config');
const HERCULES_ENDPOINTS = require('../../../config/herculesEndpoints');

/** Escape a string for use inside a RegExp (for context include regexes). */
function hostRegex(origin) {
  try {
    const u = new URL(origin);
    return `${u.protocol}//${u.hostname.replace(/\./g, '\\.')}(:\\d+)?/.*`;
  } catch (e) {
    return `${String(origin).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*`;
  }
}

/** Flatten herculesEndpoints into concrete API URLs to seed the active-scan tree. */
function apiSeedUrls(limit = 60) {
  const out = new Set();
  const core = herculesConfig.coreApiUrl || '';
  if (!core) return [];
  const walk = (node) => {
    for (const v of Object.values(node)) {
      if (typeof v === 'string') out.add(core + v.split('?')[0]);
      else if (typeof v === 'function') {
        try { out.add(core + String(v('1')).split('?')[0]); } catch (e) { /* skip */ }
      } else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(HERCULES_ENDPOINTS);
  return [...out].slice(0, limit);
}

/**
 * Prepare a ZAP context + scope + exclusions + (optional) auth. Returns { contextId, hosts }.
 * @param {ZapClient} zap
 * @param {string} webUrl  target web origin
 * @param {object} opts  { authStatePath, contextName, includeApi }
 */
async function prepareContext(zap, webUrl, { authStatePath, contextName = 'Hercules', includeApi = true } = {}) {
  const hosts = [webUrl];
  const includes = [hostRegex(webUrl)];
  if (includeApi && herculesConfig.coreApiUrl) {
    hosts.push(herculesConfig.coreApiUrl);
    includes.push(hostRegex(herculesConfig.coreApiUrl));
  }
  if (includeApi && herculesConfig.aiApiUrl && herculesConfig.aiApiUrl !== herculesConfig.coreApiUrl) {
    hosts.push(herculesConfig.aiApiUrl);
    includes.push(hostRegex(herculesConfig.aiApiUrl));
  }
  const contextId = await zap.createContext(contextName, includes);
  await zap.addGlobalExclusions(require('../../../utils/ZapClient').DESTRUCTIVE_URL_PATTERNS);

  let authenticated = false;
  let authEvidence = 'anonymous session by design';
  if (authStatePath && fs.existsSync(authStatePath)) {
    const added = await zap.applyStorageStateAuth(authStatePath, webUrl);
    authenticated = added.length > 0;
    authEvidence = authenticated ? `session replayed via ${added.join(' + ')} replacer rule(s)` : 'auth state had no usable cookie/token';
  }
  await zap.registerAlertFiltersFromSuppressions(contextId);
  return { contextId, hosts, authenticated, authEvidence };
}

/** Run a full crawl (spider + AJAX spider + API seeding). Returns a summary. */
async function crawlApp(zap, webUrl, { includeApi = true } = {}) {
  return zap.crawl(webUrl, { apiSeedUrls: includeApi ? apiSeedUrls() : [] });
}

module.exports = { prepareContext, crawlApp, apiSeedUrls, hostRegex };
