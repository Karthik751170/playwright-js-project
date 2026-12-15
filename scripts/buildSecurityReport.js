#!/usr/bin/env node
/**
 * buildSecurityReport.js
 * Rebuild the plain-English HTML report from saved scan data (no re-scan needed).
 *
 *   node scripts/buildSecurityReport.js suite --summary reports/security/security-summary.json --out report.html
 *   node scripts/buildSecurityReport.js zap   --alerts test-results/security/zap-passive-alerts.json \
 *                                             --meta   test-results/security/zap-passive-metadata.json --out zap.html
 *
 * For ZAP, config/zap-suppressions.json is applied with the same rules as the CI gate
 * (owner, expiry, target origin; High never suppressed).
 */
const fs = require('fs');
const path = require('path');
const { render, fromSuite, fromZap } = require('../utils/security/FriendlyReport');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const kind = process.argv[2];
const out = arg('out');
if (!['suite', 'zap'].includes(kind) || !out) {
  console.error('Usage: buildSecurityReport.js suite --summary <json> --out <html>\n       buildSecurityReport.js zap --alerts <json> --meta <json> --out <html>');
  process.exit(1);
}

let model;
if (kind === 'suite') {
  model = fromSuite(JSON.parse(fs.readFileSync(arg('summary'), 'utf-8')));
} else {
  const alerts = JSON.parse(fs.readFileSync(arg('alerts'), 'utf-8'));
  const meta = arg('meta') ? JSON.parse(fs.readFileSync(arg('meta'), 'utf-8')) : {};
  const ZapClient = require('../utils/ZapClient');
  const zap = new ZapClient();
  const suppressions = zap.loadSuppressions();
  model = fromZap(alerts, meta, { isSuppressed: a => zap.findSuppression(a, meta.assessedOrigin || '', suppressions) });
}
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, render(model));
console.log(`Report written: ${out}`);
