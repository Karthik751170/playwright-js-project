/**
 * Hercules Platform Environment Configuration
 * 
 * To switch environments, set the ENV environment variable:
 * - ENV=dev (default)
 * - ENV=preprod
 * - ENV=production
 *
 * Credentials are NEVER stored in this file. Provide them via environment
 * variables (local .env, which is git-ignored, or CI secrets):
 *   HERCULES_ADMIN_USER, HERCULES_ADMIN_PASSWORD
 */

const environments = {
  dev: {
    baseUrl: 'https://dev.hercules.works',
    adminUser: process.env.HERCULES_ADMIN_USER || '',
    adminPassword: process.env.HERCULES_ADMIN_PASSWORD || ''
  },
  preprod: {
    baseUrl: 'https://prod.hercules.works',
    adminUser: process.env.HERCULES_ADMIN_USER || '',
    adminPassword: process.env.HERCULES_ADMIN_PASSWORD || ''
  },
  production: {
    baseUrl: 'https://hercules.works',
    adminUser: process.env.HERCULES_ADMIN_USER || '',
    adminPassword: process.env.HERCULES_ADMIN_PASSWORD || ''
  }
};

const env = (process.env.ENV || 'dev').toLowerCase();
module.exports = environments[env] || environments.dev;
