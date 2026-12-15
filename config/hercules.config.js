/**
 * Hercules Platform Environment Configuration
 *
 * To switch environments, set the ENV environment variable:
 * - ENV=dev (default)
 * - ENV=preprod
 * - ENV=production
 *
 * Hercules serves its web app and its API from DIFFERENT hosts:
 *   - web app  : baseUrl            (e.g. https://hercules.works)
 *   - core API : coreApiUrl         (e.g. https://api.hercules.works) — /V2, /account, /payments, …
 *   - AI API   : aiApiUrl           (e.g. https://api-ai.hercules.works) — /api/chat, prompts, …
 * API security tests must hit the API hosts, not the web host (which 404s every API call).
 * Override any host with the BASE_URL / CORE_API_URL / AI_API_URL environment variables.
 *
 * Credentials are NEVER stored in this file. Provide them via environment variables
 * (local .env, which is git-ignored, or CI secrets): HERCULES_ADMIN_USER, HERCULES_ADMIN_PASSWORD.
 */

const environments = {
  dev: {
    baseUrl: 'https://dev.hercules.works',
    coreApiUrl: 'https://devapi.hercules.works',
    aiApiUrl: 'https://devapi-ai.hercules.works',
  },
  preprod: {
    baseUrl: 'https://prod.hercules.works',
    // Preprod API host is not publicly known; set CORE_API_URL / AI_API_URL to run API
    // tests against preprod. Until then they fall back to the web host and will skip/404.
    coreApiUrl: '',
    aiApiUrl: '',
  },
  production: {
    baseUrl: 'https://hercules.works',
    coreApiUrl: 'https://api.hercules.works',
    aiApiUrl: 'https://api-ai.hercules.works',
  },
};

const env = (process.env.ENV || 'dev').toLowerCase();
const base = environments[env] || environments.dev;

const config = {
  env,
  baseUrl: process.env.BASE_URL || base.baseUrl,
  coreApiUrl: process.env.CORE_API_URL || base.coreApiUrl || '',
  aiApiUrl: process.env.AI_API_URL || base.aiApiUrl || '',
  adminUser: process.env.HERCULES_ADMIN_USER || '',
  adminPassword: process.env.HERCULES_ADMIN_PASSWORD || '',
};

/**
 * Resolve an API endpoint path to the API host. Hercules now serves its whole API
 * (both /V2/* and /api/*) from one host (e.g. api.hercules.works); the separate AI host
 * was retired. Absolute URLs are returned unchanged. When no API host is configured for
 * the environment, falls back to the web host so behaviour is unchanged for unknown envs.
 */
function resolveApiUrl(endpoint) {
  if (typeof endpoint !== 'string' || /^https?:\/\//i.test(endpoint)) return endpoint;
  return `${config.coreApiUrl || config.baseUrl}${endpoint}`;
}

module.exports = config;
module.exports.resolveApiUrl = resolveApiUrl;
module.exports.environments = environments;
