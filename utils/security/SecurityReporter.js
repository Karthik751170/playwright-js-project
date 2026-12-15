/**
 * SecurityReporter.js
 * Modular Report Generation, Suppression Handling, and Artifact Export
 */

const fs = require('fs');
const path = require('path');

class SecurityReporter {
  constructor(targetUrl, options = {}) {
    this.targetUrl = targetUrl;
    this.records = [];
    this.suppressions = this.loadSuppressions();
    this.outputDir = options.outputDir || path.join(process.cwd(), 'reports', 'security');
    this.expectedControls = [];
    this.modules = [];
    this.currentModule = null;
    this.endpointCatalog = [];
    this.authzCodePattern = options.authzCodePattern || /^(BOLA|JWT|A01)/;
    this.finalized = false;
  }

  /** Registers the control codes this run is expected to produce. Missing ones become UNTESTED. */
  expectControls(codes) {
    this.expectedControls = [...new Set(codes)];
  }

  /** Marks the start of an assessment module; following findings are attributed to it. */
  startModule(name) {
    this.currentModule = { name, findings: 0 };
    this.modules.push(this.currentModule);
    console.log(`\n▶ ${name}...`);
  }

  /** Records a module that was deliberately not run, with the reason. */
  skipModule(name, reason) {
    this.modules.push({ name, findings: 0, skippedReason: reason });
    console.log(`\n⏭️  ${name} skipped: ${reason}`);
  }

  /**
   * Sets the API endpoint catalogue used for authorization coverage.
   * Accepts path strings; parameterised paths use ':param' segments.
   */
  setEndpointCatalog(paths) {
    this.endpointCatalog = [...new Set(paths.map(p => String(p).split('?')[0]))];
  }

  static flattenEndpointCatalog(catalog) {
    const out = [];
    const walk = (node) => {
      for (const v of Object.values(node)) {
        if (typeof v === 'string') out.push(v);
        else if (typeof v === 'function') {
          const params = Array.from({ length: Math.max(v.length, 1) }, (_, i) => `:param${i}`);
          try { out.push(String(v(...params))); } catch (e) { /* ignore */ }
        } else if (v && typeof v === 'object') walk(v);
      }
    };
    walk(catalog);
    return out;
  }

  static endpointMatches(catalogPath, probedPath) {
    const probed = String(probedPath).split('?')[0];
    const rx = new RegExp('^' + catalogPath.split('/').map(seg =>
      seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/') + '$');
    return rx.test(probed);
  }

  /** Adds UNTESTED records for expected controls that never reported. Idempotent. */
  finalize() {
    if (this.finalized) return;
    this.finalized = true;
    const seen = new Set(this.records.map(r => r.code));
    const missing = this.expectedControls.filter(c => !seen.has(c));
    const saveModule = this.currentModule;
    this.currentModule = null;
    for (const code of missing) {
      this.logFinding({
        code,
        principle: 'Assessment Coverage',
        name: `Control ${code} did not run`,
        status: 'UNTESTED',
        severity: 'High',
        action: 'No result was recorded for this expected control.',
        rationale: 'An expected control that silently does not run must not be counted as secure.',
        expected: 'Every expected control reports PASS, WARN, FAIL, SUPPRESSED or ERROR.',
        actual: 'UNTESTED: no result recorded.',
        evidence: 'Missing from this run.',
        analysis: 'Investigate why the module did not execute this control.',
      });
    }
    this.currentModule = saveModule;
  }

  loadSuppressions() {
    try {
      const configPath = path.join(process.cwd(), 'config', 'security-suppressions.json');
      if (fs.existsSync(configPath)) {
        const raw = fs.readFileSync(configPath, 'utf-8');
        const parsed = JSON.parse(raw);
        return parsed.suppressions || [];
      }
    } catch (e) {
      console.warn('[SecurityReporter] Warning: Unable to parse security-suppressions.json:', e.message);
    }
    return [];
  }

  /**
   * A suppression applies only when:
   *  - its code matches the finding,
   *  - its `target` (if set) matches the origin being assessed,
   *  - it has not passed `expiresAt`,
   *  - the finding is WARN, or a FAIL whose severity is not High/Critical.
   * High/Critical FAILs can never be silenced by configuration.
   */
  static SUPPRESSION_TYPES = ['FALSE_POSITIVE', 'ACCEPTED_RISK', 'DEFERRED_REMEDIATION'];

  /**
   * Returns a list of problems that make a suppression invalid (empty = valid).
   * Ownership, justification, expiry and a known classification are mandatory.
   */
  static validateSuppression(s) {
    const problems = [];
    if (!s.reason || !String(s.reason).trim()) problems.push('missing reason');
    if (!s.approvedBy || !String(s.approvedBy).trim()) problems.push('missing approvedBy');
    else if (/^pending/i.test(String(s.approvedBy).trim())) problems.push('approvedBy is still PENDING');
    if (!s.expiresAt || Number.isNaN(Date.parse(s.expiresAt))) problems.push('missing or invalid expiresAt');
    if (!SecurityReporter.SUPPRESSION_TYPES.includes(s.status)) problems.push(`status must be one of ${SecurityReporter.SUPPRESSION_TYPES.join(', ')}`);
    return problems;
  }

  findApplicableSuppression(finding) {
    if (finding.status !== 'WARN' && finding.status !== 'FAIL') return null;
    if (finding.status === 'FAIL' && ['high', 'critical'].includes(String(finding.severity).toLowerCase())) return null;

    let targetOrigin = null;
    try { targetOrigin = new URL(this.targetUrl).origin; } catch (e) { /* leave null */ }
    const now = Date.now();

    return this.suppressions.find((s) => {
      if (s.code !== finding.code) return false;
      const problems = SecurityReporter.validateSuppression(s);
      if (problems.length) {
        console.warn(`[SecurityReporter] Ignoring invalid suppression for ${s.code}: ${problems.join('; ')}`);
        return false;
      }
      if (s.target) {
        let suppressionOrigin = null;
        try { suppressionOrigin = new URL(s.target).origin; } catch (e) { return false; }
        if (suppressionOrigin !== targetOrigin) return false;
      }
      if (s.expiresAt) {
        const expiry = Date.parse(s.expiresAt);
        if (Number.isNaN(expiry) || expiry < now) return false;
      }
      return true;
    }) || null;
  }

  logFinding(finding) {
    const suppression = this.findApplicableSuppression(finding);
    if (suppression) {
      finding.originalStatus = finding.status;
      finding.status = 'SUPPRESSED';
      finding.suppressionReason = suppression.reason;
      finding.suppressionApprovedBy = suppression.approvedBy;
      finding.suppressionType = suppression.status;
      finding.suppressionExpiresAt = suppression.expiresAt;
    }

    if (this.currentModule) {
      finding.module = this.currentModule.name;
      this.currentModule.findings++;
    }
    this.records.push(finding);

    const icons = { PASS: '✅', WARN: '⚠️ ', FAIL: '❌', SUPPRESSED: '🛡️', ERROR: '🚫', UNTESTED: '❔' };
    console.log(`  ${icons[finding.status] || '•'} [${finding.status}] ${finding.code} - ${finding.name}`);
  }

  getMetrics() {
    const by = (s) => this.records.filter(r => r.status === s).length;
    const passCount = by('PASS');
    const warnCount = by('WARN');
    const failCount = by('FAIL');
    const suppressedCount = by('SUPPRESSED');
    const errorCount = by('ERROR');
    const untestedCount = by('UNTESTED');
    const totalCount = this.records.length;
    const suppressedBy = (t) => this.records.filter(r => r.status === 'SUPPRESSED' && r.suppressionType === t).length;
    const falsePositiveCount = suppressedBy('FALSE_POSITIVE');
    const acceptedRiskCount = suppressedBy('ACCEPTED_RISK');
    const deferredCount = suppressedBy('DEFERRED_REMEDIATION');

    // API authorization coverage: catalogued endpoints exercised by an authorization
    // control (BOLA/JWT/access-control) that actually reached a verdict.
    const authzProbed = this.records
      .filter(r => this.authzCodePattern.test(r.code) && r.endpoint && !['ERROR', 'UNTESTED'].includes(r.status))
      .map(r => r.endpoint);
    const authzCovered = this.endpointCatalog.filter(c => authzProbed.some(p => SecurityReporter.endpointMatches(c, p)));
    const apiAuthz = {
      tested: authzCovered.length,
      total: this.endpointCatalog.length,
      percent: this.endpointCatalog.length ? Math.round((authzCovered.length / this.endpointCatalog.length) * 1000) / 10 : 0,
      testedEndpoints: authzCovered,
      untestedEndpoints: this.endpointCatalog.filter(c => !authzCovered.includes(c)),
    };

    const modules = this.modules.map(m => {
      const recs = this.records.filter(r => r.module === m.name);
      let state = 'COMPLETED';
      if (m.skippedReason) state = 'SKIPPED';
      else if (recs.length === 0) state = 'NO_RESULT';
      else if (recs.some(r => r.status === 'ERROR')) state = 'ERRORED';
      return { name: m.name, state, findings: recs.length, reason: m.skippedReason || '' };
    });
    const isHighOrCritical = (r) => ['high', 'critical'].includes(String(r.severity).toLowerCase());
    const highCriticalFailCount = this.records.filter(r => r.status === 'FAIL' && isHighOrCritical(r)).length;

    // Pass rate = controls that actually passed / all controls. Suppressed findings
    // are NOT counted as passes; they are reported separately.
    const passRate = totalCount > 0 ? Math.round((passCount / totalCount) * 1000) / 10 : 0;
    // Execution completion (not security coverage) = controls that reached a verdict (not ERROR, not UNTESTED).
    const coverage = totalCount > 0 ? Math.round(((totalCount - errorCount - untestedCount) / totalCount) * 1000) / 10 : 0;

    return {
      passCount, warnCount, failCount, suppressedCount, errorCount, untestedCount, totalCount,
      falsePositiveCount, acceptedRiskCount, deferredCount,
      highCriticalFailCount, passRate, coverage, apiAuthz, modules,
      // Kept for backward compatibility with older consumers; now equals passRate.
      complianceScore: passRate,
    };
  }

  static collectProvenance(targetUrl, extra = {}) {
    let commit = process.env.GITHUB_SHA || '';
    if (!commit) {
      try {
        commit = require('child_process').execSync('git rev-parse HEAD', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch (e) { commit = 'unknown'; }
    }
    let origin = targetUrl;
    try { origin = new URL(targetUrl).origin; } catch (e) { /* keep raw */ }
    const runUrl = process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY
      ? `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : 'local run';
    return {
      environment: (process.env.ENV || 'dev').toLowerCase(),
      assessedOrigin: origin,
      commit,
      ciRun: runUrl,
      timestamp: new Date().toISOString(),
      runner: `Node ${process.version} / ${process.platform}`,
      scanner: 'Custom HTTP probe suite (scripts/fullSecuritySuite.js) — not OWASP ZAP',
      authenticated: process.env.SECURITY_AUTHENTICATED === 'true' ? 'yes' : 'no (unauthenticated probes only)',
      scanPolicy: extra.scanPolicy || process.env.SECURITY_SCAN_POLICY || 'not specified',
      zapVersion: process.env.ZAP_VERSION || 'ZAP not used by this report',
      ...extra,
    };
  }

  /**
   * Writes the plain-English HTML report (shared layout with the ZAP reports, see
   * FriendlyReport.js). Technical details stay available in collapsible sections.
   */
  generateHtmlReport(filename = 'owasp-enterprise-10-10-report.html') {
    this.finalize();
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
    const { render, fromSuite } = require('./FriendlyReport');
    const html = render(fromSuite({
      metrics: this.getMetrics(),
      provenance: SecurityReporter.collectProvenance(this.targetUrl, this.provenanceExtra || {}),
      findings: this.records,
    }));
    const fullReportPath = path.join(this.outputDir, filename);
    fs.writeFileSync(fullReportPath, html, 'utf-8');
    return fullReportPath;
  }
}

module.exports = SecurityReporter;
