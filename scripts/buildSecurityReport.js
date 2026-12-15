#!/usr/bin/env node
/**
 * buildSecurityReport.js
 * Rebuild the plain-English HTML report from saved scan data (no re-scan needed).
 *
 *   node scripts/buildSecurityReport.js suite --summary reports/security/security-summary.json \
 *        [--playwright test-results/security/pw-advanced.json --playwright pw-auth.json] --out report.html
 *   (--playwright takes Playwright's JSON reporter output; --specs takes an already-normalised list)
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
function args(name) {
  const out = [];
  process.argv.forEach((a, i) => { if (a === `--${name}` && process.argv[i + 1]) out.push(process.argv[i + 1]); });
  return out;
}

/** Playwright JSON reporter output -> [{ file, title, status, duration, error, stdout[], skipReason }]. */
function normalizePlaywright(report) {
  const out = [];
  const walk = (suite, file) => {
    const f = suite.file || file;
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        const r = (t.results || [])[t.results.length - 1] || {};
        const status = r.status === 'passed' ? 'passed' : (r.status === 'skipped' || t.status === 'skipped') ? 'skipped' : 'failed';
        const skip = (t.annotations || []).concat(r.annotations || []).find(a => a.type === 'skip');
        const strip = (x) => String(x || '').replace(/\u001b\[[0-9;]*m/g, '');
        out.push({
          file: `tests/security/${String(spec.file || f || '').split('/').pop()}`,
          title: spec.title, status,
          duration: r.duration ? `${(r.duration / 1000).toFixed(1)}s` : '',
          error: strip((r.errors || [r.error]).filter(Boolean).map(e => e.message).join(' ')).split('\n').filter(l => /^(Error|Expected|Received)/.test(l.trim())).slice(0, 4).join(' '),
          stdout: (r.stdout || []).map(o => strip(o.text || '').trim()).filter(l => /^\[[A-Z-]+\d+\]/.test(l)),
          skipReason: skip && skip.description ? skip.description : '',
        });
      }
    }
    for (const sub of suite.suites || []) walk(sub, f);
  };
  for (const s of report.suites || []) walk(s, s.file);
  return out;
}
const kind = process.argv[2];
const out = arg('out');
if (!['suite', 'zap'].includes(kind) || !out) {
  console.error('Usage: buildSecurityReport.js suite --summary <json> --out <html>\n       buildSecurityReport.js zap --alerts <json> --meta <json> --out <html>');
  process.exit(1);
}

let model;
if (kind === 'suite') {
  const specs = [];
  for (const f of args('playwright')) {
    if (fs.existsSync(f)) specs.push(...normalizePlaywright(JSON.parse(fs.readFileSync(f, 'utf-8'))));
    else console.warn(`Playwright results not found (skipped): ${f}`);
  }
  for (const f of args('specs')) specs.push(...JSON.parse(fs.readFileSync(f, 'utf-8')));
  model = fromSuite({ ...JSON.parse(fs.readFileSync(arg('summary'), 'utf-8')), specs });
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
