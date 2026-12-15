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

  generateHtmlReport(filename = 'owasp-enterprise-10-10-report.html') {
    this.finalize();
    const { passCount, warnCount, failCount, suppressedCount, errorCount, untestedCount, totalCount, highCriticalFailCount, passRate, coverage,
      falsePositiveCount, acceptedRiskCount, deferredCount, apiAuthz, modules } = this.getMetrics();
    const prov = SecurityReporter.collectProvenance(this.targetUrl, this.provenanceExtra || {});
    // Findings can contain reflected attacker payloads (e.g. <script> from XSS probes);
    // escape everything rendered so the report itself cannot execute them.
    const esc = (v) => String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const safeStatus = (st) => (['PASS', 'WARN', 'FAIL', 'SUPPRESSED', 'ERROR', 'UNTESTED'].includes(st) ? st : 'ERROR');

    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }

    const reportHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Security Verification Audit Report - ${esc(this.targetUrl)}</title>
  <style>
    :root {
      --bg: #060913;
      --card: #0f172a;
      --card-inner: #1e293b;
      --border: #334155;
      --text: #f8fafc;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --pass: #10b981;
      --warn: #f59e0b;
      --fail: #ef4444;
      --suppressed: #818cf8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
    body { background: var(--bg); color: var(--text); padding: 40px 20px; }
    .container { max-width: 1200px; margin: 0 auto; }
    
    .header { margin-bottom: 30px; border-bottom: 1px solid var(--border); padding-bottom: 20px; }
    .header h1 { font-size: 26px; font-weight: 800; color: #fff; margin-bottom: 8px; display: flex; align-items: center; gap: 10px; }
    .header .meta { color: var(--muted); font-size: 13px; display: flex; gap: 20px; flex-wrap: wrap; }
    
    .summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-bottom: 25px; }
    .metric-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px; text-align: center; cursor: pointer; transition: all 0.2s ease; }
    .metric-card:hover { transform: translateY(-2px); border-color: var(--accent); }
    .metric-card.active { border-color: #fff; box-shadow: 0 0 15px rgba(56, 189, 248, 0.2); }
    .metric-card .val { font-size: 32px; font-weight: 800; margin-bottom: 4px; }
    .metric-card .label { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    
    .val-score { color: var(--accent); }
    .val-pass { color: var(--pass); }
    .val-suppressed { color: var(--suppressed); }
    .val-warn { color: var(--warn); }
    .val-fail { color: var(--fail); }
    
    .filter-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; flex-wrap: wrap; gap: 10px; }
    .pills { display: flex; gap: 8px; flex-wrap: wrap; }
    .pill { background: var(--card); border: 1px solid var(--border); color: var(--muted); padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.2s ease; }
    .pill:hover { border-color: var(--muted); color: #fff; }
    .pill.active { background: var(--card-inner); border-color: var(--accent); color: #fff; }
    
    .btn-toggle-all { background: transparent; border: 1px solid var(--border); color: var(--muted); padding: 6px 14px; border-radius: 8px; font-size: 12px; cursor: pointer; }
    .btn-toggle-all:hover { color: #fff; border-color: var(--muted); }
    
    .findings-list { display: flex; flex-direction: column; gap: 12px; }
    .finding-card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; transition: all 0.2s ease; }
    .finding-card.status-PASS { border-left: 4px solid var(--pass); }
    .finding-card.status-SUPPRESSED { border-left: 4px solid var(--suppressed); }
    .finding-card.status-ERROR { border-left: 4px solid #f97316; }
    .finding-card.status-UNTESTED { border-left: 4px solid #a3a3a3; }
    .finding-card.status-WARN { border-left: 4px solid var(--warn); }
    .finding-card.status-FAIL { border-left: 4px solid var(--fail); }
    
    .card-header { padding: 16px 20px; display: flex; justify-content: space-between; align-items: center; cursor: pointer; user-select: none; }
    .card-header:hover { background: rgba(255,255,255,0.02); }
    .card-title-group { display: flex; align-items: center; gap: 12px; }
    .badge { padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; }
    .badge-PASS { background: rgba(16, 185, 129, 0.15); color: var(--pass); }
    .badge-UNTESTED { background: rgba(163, 163, 163, 0.15); color: #a3a3a3; }
    .badge-ERROR { background: rgba(249, 115, 22, 0.15); color: #f97316; }
    .badge-SUPPRESSED { background: rgba(129, 140, 248, 0.15); color: var(--suppressed); }
    .badge-WARN { background: rgba(245, 158, 11, 0.15); color: var(--warn); }
    .badge-FAIL { background: rgba(239, 68, 68, 0.15); color: var(--fail); }
    
    .finding-code { font-family: monospace; font-size: 12px; color: var(--muted); }
    .finding-name { font-weight: 600; font-size: 14px; color: #fff; }
    .finding-principle { font-size: 12px; color: var(--muted); background: var(--card-inner); padding: 2px 8px; border-radius: 4px; }
    
    .card-body { padding: 20px; border-top: 1px solid var(--border); background: rgba(0,0,0,0.15); display: none; }
    .card-body.open { display: block; }
    
    .proof-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
    @media (max-width: 768px) { .proof-grid { grid-template-columns: 1fr; } }
    .proof-box { background: var(--card-inner); border: 1px solid rgba(255,255,255,0.05); padding: 12px 14px; border-radius: 8px; }
    .proof-box .p-label { font-size: 11px; font-weight: 700; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; letter-spacing: 0.05em; }
    .proof-box .p-val { font-size: 13px; color: #e2e8f0; line-height: 1.4; }
    
    .evidence-block { background: #020617; border: 1px solid var(--border); border-radius: 8px; padding: 12px; font-family: monospace; font-size: 12px; color: #38bdf8; overflow-x: auto; white-space: pre-wrap; word-break: break-all; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🛡️ Automated DAST & Security Regression Audit Report</h1>
      <div class="meta">
        <span><strong>Environment:</strong> ${esc(prov.environment)}</span>
        <span><strong>Assessed origin:</strong> ${esc(prov.assessedOrigin)}</span>
        <span><strong>Commit:</strong> ${esc(prov.commit)}</span>
        <span><strong>CI run:</strong> ${esc(prov.ciRun)}</span>
        <span><strong>Executed at:</strong> ${esc(prov.timestamp)}</span>
        <span><strong>Runner:</strong> ${esc(prov.runner)}</span>
        <span><strong>Scanner:</strong> ${esc(prov.scanner)}</span>
        <span><strong>Authenticated:</strong> ${esc(prov.authenticated)}</span>
        <span><strong>Scan policy:</strong> ${esc(prov.scanPolicy)}</span>
        <span><strong>ZAP:</strong> ${esc(prov.zapVersion)}</span>
        <span><strong>Total controls:</strong> ${totalCount}</span>
      </div>
    </div>

    <div class="summary-grid">
      <div class="metric-card active" id="card-all" onclick="applyFilter('ALL')">
        <div class="val val-score">${passRate}%</div>
        <div class="label">Pass Rate (passed / total)</div>
      </div>
      <div class="metric-card" id="card-coverage">
        <div class="val val-score">${coverage}%</div>
        <div class="label">Execution Completion (controls reaching a verdict)</div>
      </div>
      <div class="metric-card" id="card-pass" onclick="applyFilter('PASS')">
        <div class="val val-pass">${passCount}</div>
        <div class="label">Passed Controls</div>
      </div>
      <div class="metric-card" id="card-suppressed" onclick="applyFilter('SUPPRESSED')">
        <div class="val val-suppressed">${suppressedCount}</div>
        <div class="label">Triaged / Accepted Risks</div>
      </div>
      <div class="metric-card" id="card-warn" onclick="applyFilter('WARN')">
        <div class="val val-warn">${warnCount}</div>
        <div class="label">Hardening Warnings</div>
      </div>
      <div class="metric-card" id="card-fail" onclick="applyFilter('FAIL')">
        <div class="val val-fail">${failCount}</div>
        <div class="label">Failed Controls (${highCriticalFailCount} High/Critical)</div>
      </div>
      <div class="metric-card" id="card-error" onclick="applyFilter('ERROR')">
        <div class="val val-fail">${errorCount}</div>
        <div class="label">Execution Errors / Inconclusive</div>
      </div>
      <div class="metric-card" id="card-untested" onclick="applyFilter('UNTESTED')">
        <div class="val val-fail">${untestedCount}</div>
        <div class="label">Untested Controls</div>
      </div>
      <div class="metric-card">
        <div class="val val-suppressed">${falsePositiveCount} / ${acceptedRiskCount} / ${deferredCount}</div>
        <div class="label">False Positives / Accepted Risks / Deferred</div>
      </div>
      <div class="metric-card">
        <div class="val val-score">${apiAuthz.tested}/${apiAuthz.total}</div>
        <div class="label">API Authz Probe Coverage (${apiAuthz.percent}% of catalogued endpoints exercised)</div>
      </div>
    </div>

    <div class="proof-box" style="margin-bottom: 18px;">
      <div class="p-label">Assessment modules</div>
      <div class="p-val">${modules.map(m => `${esc(m.name)}: <strong>${esc(m.state)}</strong> (${m.findings} findings)${m.reason ? ' - ' + esc(m.reason) : ''}`).join('<br>')}</div>
    </div>

    <div class="filter-bar">
      <div class="pills">
        <button class="pill active" id="pill-all" onclick="applyFilter('ALL')">All Controls (${totalCount})</button>
        <button class="pill" id="pill-pass" onclick="applyFilter('PASS')">✅ Passed (${passCount})</button>
        <button class="pill" id="pill-suppressed" onclick="applyFilter('SUPPRESSED')">🛡️ Triaged (${suppressedCount})</button>
        <button class="pill" id="pill-warn" onclick="applyFilter('WARN')">⚠️ Hardening (${warnCount})</button>
        <button class="pill" id="pill-fail" onclick="applyFilter('FAIL')">❌ Failed (${failCount})</button>
        <button class="pill" id="pill-error" onclick="applyFilter('ERROR')">🚫 Errors (${errorCount})</button>
        <button class="pill" id="pill-untested" onclick="applyFilter('UNTESTED')">❔ Untested (${untestedCount})</button>
      </div>
      <button class="btn-toggle-all" onclick="toggleAllCards()">Expand / Collapse All Details</button>
    </div>

    <div class="findings-list" id="findings-list">
      ${this.records.map((r, i) => `
        <div class="finding-card status-${safeStatus(r.status)}" data-status="${safeStatus(r.status)}">
          <div class="card-header" onclick="toggleCard(${i})">
            <div class="card-title-group">
              <span class="badge badge-${safeStatus(r.status)}">${safeStatus(r.status)}</span>
              <span class="finding-code">${esc(r.code)}</span>
              <span class="finding-name">${esc(r.name)}</span>
              <span class="finding-severity">${esc(r.severity)}</span>
            </div>
            <span class="finding-principle">${esc(r.principle)}</span>
          </div>
          <div class="card-body" id="card-body-${i}">
            <div class="proof-grid">
              <div class="proof-box">
                <div class="p-label">Action & Payload Dispatched</div>
                <div class="p-val">${esc(r.action)}</div>
              </div>
              <div class="proof-box">
                <div class="p-label">Security Rationale</div>
                <div class="p-val">${esc(r.rationale)}</div>
              </div>
              <div class="proof-box">
                <div class="p-label">Expected Behavior</div>
                <div class="p-val">${esc(r.expected)}</div>
              </div>
              <div class="proof-box">
                <div class="p-label">Actual Response Observed</div>
                <div class="p-val">${esc(r.actual)}</div>
              </div>
            </div>
            ${r.status === 'SUPPRESSED' ? `
            <div class="proof-box" style="margin-bottom: 14px; border-left: 3px solid var(--suppressed);">
              <div class="p-label" style="color: var(--suppressed);">🛡️ Suppressed (${esc(r.suppressionType)}; original status ${esc(r.originalStatus)}; approved by ${esc(r.suppressionApprovedBy || 'unknown')}; expires ${esc(r.suppressionExpiresAt || 'never')})</div>
              <div class="p-val">${esc(r.suppressionReason)}</div>
            </div>` : ''}
            <div class="proof-box">
              <div class="p-label">Raw Trace & Verification Proof</div>
              <div class="evidence-block">${esc(r.evidence)}</div>
            </div>
          </div>
        </div>
      `).join('')}
    </div>
  </div>

  <script>
    let allOpen = false;

    function toggleCard(index) {
      const body = document.getElementById('card-body-' + index);
      if (body) {
        body.classList.toggle('open');
      }
    }

    function toggleAllCards() {
      allOpen = !allOpen;
      const bodies = document.querySelectorAll('.card-body');
      bodies.forEach(b => {
        if (allOpen) b.classList.add('open');
        else b.classList.remove('open');
      });
    }

    function applyFilter(status) {
      document.querySelectorAll('.metric-card').forEach(c => c.classList.remove('active'));
      document.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));

      const cardId = status === 'ALL' ? 'card-all' : 'card-' + status.toLowerCase();
      const pillId = status === 'ALL' ? 'pill-all' : 'pill-' + status.toLowerCase();
      
      const cEl = document.getElementById(cardId);
      const pEl = document.getElementById(pillId);
      if (cEl) cEl.classList.add('active');
      if (pEl) pEl.classList.add('active');

      const cards = document.querySelectorAll('.finding-card');
      cards.forEach(card => {
        if (status === 'ALL' || card.getAttribute('data-status') === status) {
          card.style.display = 'block';
        } else {
          card.style.display = 'none';
        }
      });
    }
  </script>
</body>
</html>`;

    const fullReportPath = path.join(this.outputDir, filename);
    fs.writeFileSync(fullReportPath, reportHtml, 'utf-8');
    return fullReportPath;
  }
}

module.exports = SecurityReporter;
