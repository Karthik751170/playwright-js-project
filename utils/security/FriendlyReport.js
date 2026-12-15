/**
 * FriendlyReport.js
 * One shared "scenario report" layout for every security scan in this repo (custom probe
 * suite and OWASP ZAP), written for technical and non-technical readers alike.
 *
 * Every scenario is a card with: Does / Impact / Expected / Actual, plus a plain-English
 * line (💬 In plain words). Cards are grouped by OWASP Top 10:2025 category. A short
 * "Needs attention" list comes first; technical details stay in collapsible sections.
 *
 * Everything rendered is HTML-escaped (findings can contain attacker payloads), links are
 * restricted to http(s), and the page is fully self-contained.
 */
const { OWASP, OWASP_ORDER, explainControl, explainZapAlert, explainSpecTest, contextNote } = require('./plainEnglish');

const BADGES = {
  FAIL:      { label: 'FAIL',      cls: 'fail', rank: 0, verdict: 'Not as expected.' },
  FIXSOON:   { label: 'FIX SOON',  cls: 'fix',  rank: 1, verdict: 'Weakness found.' },
  RERUN:     { label: 'RE-RUN',    cls: 'warn', rank: 2, verdict: 'Inconclusive.' },
  HARDENING: { label: 'HARDENING', cls: 'warn', rank: 3, verdict: 'Hardening recommended.' },
  TRIAGED:   { label: 'TRIAGED',   cls: 'supp', rank: 4, verdict: 'Accepted risk.' },
  INFO:      { label: 'INFO',      cls: 'info', rank: 5, verdict: 'For information.' },
  NOTRUN:    { label: 'NOT RUN',   cls: 'not',  rank: 8, verdict: 'Not run.' },
  PASS:      { label: 'PASS',      cls: 'pass', rank: 7, verdict: 'As expected.' },
};

const esc = (v) => String(v === undefined || v === null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const safeHref = (u) => (/^https?:\/\//i.test(String(u || '')) ? esc(u) : null);
const link = (u, text) => (safeHref(u) ? `<a href="${safeHref(u)}" target="_blank" rel="noopener">${esc(text || u)}</a>` : esc(text || u));
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const slug = (s) => 's-' + String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function formatDate(iso, withTime = true) {
  const d = new Date(iso || Date.now());
  if (Number.isNaN(d.getTime())) return String(iso || '');
  const tz = process.env.REPORT_TIMEZONE || 'Asia/Kolkata';
  const opts = withTime
    ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz, timeZoneName: 'short' }
    : { day: 'numeric', month: 'short', year: 'numeric', timeZone: tz };
  try {
    return new Intl.DateTimeFormat('en-GB', opts).format(d);
  } catch (e) {
    const p = (n) => String(n).padStart(2, '0');
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}${withTime ? `, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC` : ''}`;
  }
}

/* ------------------------------------------------------------------------- */
/* Custom probe suite -> scenarios                                            */
/* ------------------------------------------------------------------------- */

function suiteBadge(f) {
  const sev = String(f.severity || '').toLowerCase();
  if (f.status === 'PASS') return 'PASS';
  if (f.status === 'SUPPRESSED') return 'TRIAGED';
  if (f.status === 'ERROR' || f.status === 'UNTESTED') return 'RERUN';
  if (f.status === 'FAIL') return sev === 'critical' || sev === 'high' ? 'FAIL' : sev === 'medium' ? 'FIXSOON' : 'HARDENING';
  if (f.status === 'WARN') return f.code === 'A03-NOSQL' && /403/.test(`${f.actual} ${f.evidence}`) ? 'RERUN' : 'HARDENING';
  return 'INFO';
}
const worst = (badges) => badges.slice().sort((a, b) => BADGES[a].rank - BADGES[b].rank)[0];

/** Short label for one sub-check of a grouped control ("Exposed File Protection (/.env)" -> "/.env"). */
function subLabel(name) {
  const paren = /\(([^)]+)\)\s*$/.exec(name || '');
  if (paren) return paren[1];
  const colon = String(name || '').split(':');
  return colon.length > 1 ? colon.slice(1).join(':').trim() : name;
}

/** Situational wording for controls whose raw result needs interpreting. */
function suiteContext(code, findings) {
  if (code === 'RATE-01') {
    const codes = findings.map(f => (/StatusCodes:\s*([\d, ]+)/.exec(f.evidence || '') || [])[1] || '').join(',');
    const has429 = /429/.test(codes);
    const blocked = /\b(403|404)\b/.test(codes);
    if (!has429 && blocked) {
      return {
        actualNote: `None of the bursts were throttled with 429. They were answered with ${[...new Set(codes.match(/\d{3}/g) || [])].join('/')} instead (endpoint not found on this site, or blocked by the firewall), so whether an app-level request limit exists couldn't be measured from outside.`,
        plainNote: 'Whether it specifically limits rapid repeated requests couldn\'t be measured here, because the requests were stopped or the addresses don\'t exist on this site.',
      };
    }
  }
  if (code === 'A01' && findings.some(f => /SPA shell/i.test(f.actual || ''))) {
    return { actualNote: 'Pages that answered 200 served only the empty app frame, and the response bodies were checked for private-data markers.' };
  }
  return {};
}

/** One Playwright security test -> scenario card. spec: normalised result (see normalizePlaywright). */
function specScenario(spec, idx) {
  const ex = explainSpecTest(spec.file, spec.title);
  const id = (/^([A-Z]+(?:-[A-Z]+)*-\d+)/.exec(spec.title || '') || [])[1] || `T${idx}`;
  const logs = (spec.stdout || []).join(' ');
  let badge = spec.status === 'passed' ? 'PASS' : spec.status === 'skipped' ? 'NOTRUN' : 'FAIL';
  let actualText;
  let plainExtra = '';
  if (spec.status === 'passed') {
    actualText = `Test passed${spec.duration ? ` in ${spec.duration}` : ''}: ${ex.expected.replace(/\.$/, '')}.`;
  } else if (spec.status === 'skipped') {
    actualText = spec.skipReason
      ? `Skipped: ${spec.skipReason}`
      : `Skipped: needs ${ex.needs || 'prerequisites that were not available in this run'}.`;
  } else {
    actualText = `Test failed. ${clip(spec.error || 'See the CI log.', 260)}`;
    // Bursts answered entirely with 404 mean the endpoint does not exist here: inconclusive, not a weakness.
    const codes = (/status codes:\s*([\d,\s]+)/i.exec(logs) || [])[1];
    if (codes && codes.match(/\d{3}/g).every(c => c === '404')) {
      badge = 'RERUN';
      actualText = `Every request was answered 404 (${codes.trim().split(/\s*,\s*/).length} times), so this address doesn't exist on this site and throttling couldn't be measured. The test treated that as "no throttling"; it needs pointing at the real sign-up code address.`;
      plainExtra = 'This isn\'t a weakness that was found: the test knocked on a door that doesn\'t exist here.';
    }
  }
  const authNeeded = /Multi|Business|Payment|Stored|AuthOtp/.test(spec.file || '');
  return {
    id: slug(`${spec.file}-${id}`), owasp: ex.owasp || 'A02', name: ex.name, badge,
    source: authNeeded ? 'Logged-in test' : 'API test',
    does: ex.does, impact: ex.impact, expected: ex.expected,
    actualText, actualNote: logs && badge !== 'RERUN' ? clip(logs, 200) : '', actualItems: null,
    plain: badge === 'PASS' ? ex.plainPass
      : badge === 'NOTRUN' ? `Not run this time, so no conclusion either way. It needs ${ex.needs || 'its prerequisites'}.`
      : badge === 'RERUN' ? plainExtra : ex.plainFail,
    fix: badge === 'FAIL' ? ex.fix : badge === 'RERUN' ? 'Point the test at the real sign-up code address for this environment, or skip it where that feature does not exist.' : badge === 'NOTRUN' && ex.needs ? `Configure ${ex.needs} in CI secrets.` : '',
    owner: ex.owner,
    details: [['Test', `${spec.file} › ${spec.title}`], ['Result', `${spec.status}${spec.duration ? ` (${spec.duration})` : ''}`], ['Error', spec.error], ['Output', logs]],
  };
}

function fromSuite({ metrics, provenance = {}, findings = [], specs = [] }) {
  // One card per individual check, so every scenario that was tested is visible.
  const perCode = {};
  for (const f of findings) perCode[f.code] = (perCode[f.code] || 0) + 1;
  const seen = {};
  const scenarios = findings.map((f, i) => {
    const ex = explainControl(f.code);
    const badge = suiteBadge(f);
    seen[f.code] = (seen[f.code] || 0) + 1;
    const multi = perCode[f.code] > 1;
    const ctx = suiteContext(f.code, [f]);
    return {
      id: slug(`${f.code}-${i}`), code: f.code, owasp: ex.owasp || 'A02',
      name: multi ? `${ex.name}: ${subLabel(f.name)}` : ex.name, badge, source: 'Suite check',
      does: ex.does, impact: ex.impact, expected: f.expected || ex.expected,
      actualText: f.actual, actualItems: null,
      actualNote: [ctx.actualNote, f.status === 'SUPPRESSED' ? `Formally triaged as ${String(f.suppressionType || '').replace(/_/g, ' ').toLowerCase()} by ${f.suppressionApprovedBy || 'unknown'} until ${f.suppressionExpiresAt || 'no date'}: ${f.suppressionReason || ''}` : ''].filter(Boolean).join(' '),
      plain: (badge === 'PASS' ? ex.plainPass : ex.plainFail) + (ctx.plainNote ? ' ' + ctx.plainNote : ''),
      fix: badge === 'PASS' || badge === 'INFO' ? '' : ex.fix,
      owner: ex.owner,
      details: [[f.name, [`Result: ${f.status} (${f.severity})`, f.action && `Sent: ${f.action}`, f.evidence && `Evidence: ${f.evidence}`, f.analysis && `Notes: ${f.analysis}`].filter(Boolean).join('\n')]],
    };
  });
  const specCards = specs.map(specScenario);
  const all = scenarios.concat(specCards);

  const count = (b) => all.filter(s => s.badge === b).length;
  const critical = count('FAIL');
  const notRun = count('NOTRUN');
  const ran = all.length - notRun;
  const passed = count('PASS');
  const suiteTotal = findings.length;
  const suitePass = scenarios.filter(s => s.badge === 'PASS').length;
  const specPass = specCards.filter(s => s.badge === 'PASS').length;
  const gatePassed = metrics ? (metrics.failCount === 0 && metrics.errorCount === 0 && metrics.untestedCount === 0) : critical === 0;
  const authz = metrics && metrics.apiAuthz;
  const authed = /^yes/i.test(String(provenance.authenticated || ''));
  const attention = all.filter(s => !['PASS', 'INFO', 'NOTRUN'].includes(s.badge)).sort((a, b) => BADGES[a.badge].rank - BADGES[b.badge].rank);
  const notes = attention.length - critical;

  return {
    kind: 'suite',
    title: 'Hercules Security Assessment',
    target: provenance.assessedOrigin, environment: provenance.environment, timestamp: provenance.timestamp,
    headBadge: critical ? { cls: 'fail', text: `● ${plural(critical, 'CRITICAL FINDING')}` } : { cls: 'pass', text: '● 0 CRITICAL FINDINGS' },
    metaLine: `Target ${provenance.assessedOrigin || 'unknown'} · Assessed ${formatDate(provenance.timestamp, false)} · OWASP Top 10:2025 · Automated security test suite${specs.length ? ' + API and logged-in tests' : ''}`,
    runLine: [
      { text: 'Latest run: ' },
      { text: `${suitePass}/${suiteTotal} suite checks passed`, cls: suitePass === suiteTotal ? 'pass' : 'warn' },
      { text: `, gate ${gatePassed ? 'passed' : 'failed'}` },
      ...(specs.length ? [{ text: ' · ' }, { text: `${specPass}/${specs.length} API & logged-in tests passed`, cls: specPass === specs.length - notRun ? 'pass' : 'warn' }, { text: notRun ? ` (${notRun} not run)` : '' }] : []),
      { text: ` · ${authed ? 'logged in as a test user' : 'run as a logged-out visitor'}.` },
    ],
    metrics: [
      { n: String(all.length), l: 'Scenarios assessed' },
      { n: `${passed}/${ran}`, l: 'Passed (of those run)', cls: 'pass' },
      { n: String(critical), l: 'Critical', cls: critical ? 'fail' : '' },
      { n: String(notes), l: 'Notes to follow up', cls: notes ? 'warn' : '' },
      ...(notRun ? [{ n: String(notRun), l: 'Not run (need test accounts)', cls: 'not' }] : []),
    ],
    attention,
    notRunCount: notRun,
    sections: groupSections(all),
    notCovered: [
      notRun ? `${plural(notRun, 'scenario')} did not run because their test accounts or settings aren't configured yet (shown as NOT RUN). They are not counted as passes.` : null,
      authed ? null : 'The suite checks act as a visitor who is not logged in, so private areas were only checked for "is the door locked?".',
      authz ? `Access-control probes covered ${authz.tested} of ${authz.total} catalogued API endpoints (${authz.percent}%). A clean result for those does not prove the rest are safe.` : null,
      'The dependency audit covers this test project\'s libraries, not the Hercules application\'s own code.',
      'These are automated checks for common attacks. They do not replace a manual penetration test.',
    ].filter(Boolean),
    footer: `Live results from an automated assessment of ${provenance.assessedOrigin || 'the target'} on ${formatDate(provenance.timestamp)}: ${all.length} scenarios, ${passed} of ${ran} run passed${critical ? `, with ${plural(critical, 'critical finding')}` : ', with no critical findings'}${notes ? ` and ${plural(notes, 'note')} to follow up` : ''}${notRun ? `; ${notRun} not run` : ''}.`,
    about: aboutRows(provenance, { scanner: '', method: provenance.scanPolicy }),
    modules: metrics && metrics.modules,
  };
}

/* ------------------------------------------------------------------------- */
/* OWASP ZAP -> scenarios                                                     */
/* ------------------------------------------------------------------------- */

function fromZap(alerts, meta = {}, { isSuppressed } = {}) {
  const groups = new Map();
  for (const a of alerts) {
    const key = `${a.pluginId}|${a.alert}`;
    const g = groups.get(key) || { pluginId: String(a.pluginId), alert: a.alert, risk: a.risk, instances: [], sample: a, suppressed: null };
    g.instances.push(a);
    if (!g.suppressed && isSuppressed) g.suppressed = isSuppressed(a) || null;
    groups.set(key, g);
  }
  const riskBadge = { High: 'FAIL', Medium: 'FIXSOON', Low: 'HARDENING', Informational: 'INFO' };
  const scenarios = [...groups.values()].map((g) => {
    const ex = explainZapAlert(g.pluginId, g.alert, g.sample);
    const isInfo = ex.owasp === 'INFO' && g.risk !== 'High' && g.risk !== 'Medium';
    const badge = g.suppressed ? 'TRIAGED' : isInfo ? 'INFO' : (riskBadge[g.risk] || 'INFO');
    const urls = [...new Set(g.instances.map(i => i.url).filter(Boolean))];
    const ev = g.instances.map(i => i.evidence).find(Boolean);
    const other = g.instances.map(i => i.other || i.otherinfo).find(Boolean);
    const note = contextNote(g.pluginId, g.instances);
    const refs = String(g.sample.reference || '').split(/\s+/).filter(u => /^https?:\/\//.test(u));
    return {
      id: slug(`${g.pluginId}-${g.alert}`), owasp: isInfo ? 'INFO' : (ex.owasp || 'A02'), name: ex.name, badge,
      does: ex.does, impact: ex.impact, expected: ex.expected,
      actualText: `Seen on ${plural(urls.length, 'address', 'addresses')}.`
        + (ev ? ` Evidence: ${clip(ev, 140)}.` : '')
        // ZAP's "other info" is only shown here when it is a short, specific observation
        // (e.g. "style-src includes unsafe-inline"); long generic prose stays in Technical details.
        + (other && String(other).trim().length <= 90 ? ` ${String(other).trim().replace(/\.?$/, '.')}` : ''),
      actualItems: urls.slice(0, 6).map(u => ({ label: u, text: '' })),
      actualMore: urls.length > 6 ? urls.length - 6 : 0,
      actualNote: [note, g.suppressed ? `Formally triaged as ${String(g.suppressed.status || '').replace(/_/g, ' ').toLowerCase()} by ${g.suppressed.approvedBy} until ${g.suppressed.expiresAt}: ${g.suppressed.reason}` : ''].filter(Boolean).join(' '),
      plain: ex.plain + (note && badge !== 'INFO' ? ' Here, the risk is low (see Actual).' : ''),
      fix: badge === 'INFO' ? '' : ex.fix,
      owner: ex.owner,
      details: [
        ['ZAP alert', `${g.alert} (rule ${g.pluginId}, risk ${g.risk}${g.sample.confidence ? `, confidence ${g.sample.confidence}` : ''}${g.sample.cweid && g.sample.cweid !== '-1' ? `, CWE-${g.sample.cweid}` : ''})`],
        ['ZAP description', g.sample.description], ['ZAP solution', g.sample.solution],
        ...g.instances.slice(0, 20).map((i, n) => [`Instance ${n + 1}`, [i.method ? `${i.method} ${i.url}` : i.url, i.param && `Parameter: ${i.param}`, i.evidence && `Evidence: ${i.evidence}`, (i.other || i.otherinfo) && `Info: ${i.other || i.otherinfo}`].filter(Boolean).join('\n')]),
      ],
      references: refs,
    };
  });

  const count = (b) => scenarios.filter(s => s.badge === b).length;
  const pages = meta.routes || [];
  const authed = meta.authenticated === true;
  const passive = /passive/i.test(meta.scanPolicy || '');
  const attention = scenarios.filter(s => !['PASS', 'INFO'].includes(s.badge)).sort((a, b) => BADGES[a.badge].rank - BADGES[b.badge].rank);
  const high = count('FAIL');

  return {
    kind: 'zap',
    title: 'Hercules Website Scan (OWASP ZAP)',
    target: meta.assessedOrigin, environment: meta.environment, timestamp: meta.timestamp,
    headBadge: high ? { cls: 'fail', text: `● ${plural(high, 'HIGH-RISK FINDING')}` } : { cls: 'pass', text: '● 0 HIGH-RISK FINDINGS' },
    metaLine: `Target ${meta.assessedOrigin || 'unknown'} · Scanned ${formatDate(meta.timestamp, false)} · OWASP ZAP ${meta.zapVersion || ''} · ${passive ? 'Passive scan (no attacks sent)' : 'Active scan'} · ${authed ? 'Logged in' : 'Logged out'}`,
    runLine: [
      { text: 'Latest run: ZAP inspected ' },
      { text: pages.length ? plural(pages.length, 'page') : 'the pages we visited' },
      { text: ` and everything they loaded, and grouped what it saw into ${plural(scenarios.length, 'scenario')}: ` },
      { text: `${count('FAIL')} high`, cls: count('FAIL') ? 'fail' : 'pass' }, { text: ', ' },
      { text: `${count('FIXSOON')} medium`, cls: count('FIXSOON') ? 'fix' : 'pass' }, { text: ', ' },
      { text: `${count('HARDENING')} low`, cls: count('HARDENING') ? 'warn' : 'pass' },
      { text: `, ${count('INFO')} informational${count('TRIAGED') ? `, ${count('TRIAGED')} triaged` : ''}.` },
    ],
    metrics: [
      { n: String(high), l: 'High risk', cls: high ? 'fail' : 'pass' },
      { n: String(count('FIXSOON')), l: 'Medium: fix soon', cls: count('FIXSOON') ? 'fix' : '' },
      { n: String(count('HARDENING')), l: 'Low: hardening', cls: count('HARDENING') ? 'warn' : '' },
      { n: String(count('INFO')), l: 'For information', cls: 'info' },
    ],
    attention,
    sections: groupSections(scenarios),
    notCovered: [
      passive ? 'This was a passive scan: ZAP watched normal browsing and sent no attacks, so it finds weaknesses in how pages are delivered (headers, cookies, policies) rather than deep application bugs. Attack-style checks are in the security test suite report.' : 'Active scan: ZAP sent attack-style requests to the pages listed.',
      authed ? `Logged-in areas were included (login verified: ${meta.authEvidence || 'yes'}).` : 'Areas behind the login were not scanned. A logged-in scan runs on test environments once a test account is configured.',
      pages.length ? `Pages browsed: ${pages.join(', ')} (plus every script, style, image and API call they loaded).` : null,
      'Automated scanners can miss problems and occasionally over-report. Treat this as a health check, not a full audit.',
    ].filter(Boolean),
    footer: `Results from an OWASP ZAP ${passive ? 'passive ' : ''}scan of ${meta.assessedOrigin || 'the target'} on ${formatDate(meta.timestamp)}: ${high ? plural(high, 'high-risk finding') : 'no high-risk findings'}, ${count('FIXSOON')} medium and ${count('HARDENING')} low.`,
    about: aboutRows(meta, { scanner: `OWASP ZAP ${meta.zapVersion || ''}`.trim(), method: meta.scanPolicy }),
    modules: null,
  };
}

function groupSections(scenarios) {
  const by = {};
  for (const s of scenarios) (by[s.owasp] = by[s.owasp] || []).push(s);
  return OWASP_ORDER.filter(k => by[k]).map(k => ({
    key: k, title: OWASP[k].title, tag: OWASP[k].tag,
    scenarios: by[k].sort((a, b) => BADGES[a.badge].rank - BADGES[b.badge].rank),
  }));
}

function aboutRows(p, { scanner, method }) {
  const commit = p.commit && p.commit !== 'unknown' ? p.commit : '';
  const repo = /github\.com\/([^/]+\/[^/]+)\/actions/.exec(p.ciRun || '');
  return [
    ['Environment', p.environment],
    ['Run at', formatDate(p.timestamp)],
    ['Tool', scanner],
    ['Method', /^not specified$/i.test(String(method || '')) ? '' : method],
    ['Code version', commit ? (repo ? { href: `https://github.com/${repo[1]}/commit/${commit}`, text: commit.slice(0, 7) } : commit.slice(0, 7)) : ''],
    ['Automation run', /^https?:/.test(p.ciRun || '') ? { href: p.ciRun, text: 'Open the CI run' } : p.ciRun],
  ].filter(r => r[1] !== undefined && r[1] !== '' && r[1] !== null);
}

/* ------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* ------------------------------------------------------------------------- */

const CSS = `
:root{--bg:#0b0f1a;--panel:#131a2b;--panel2:#0f1524;--line:#263150;--ink:#e6ecfb;--mut:#93a1c4;
--pass:#34d399;--warn:#fbbf24;--fix:#fb923c;--fail:#f87171;--supp:#a5b4fc;--acc:#818cf8;--chip:#1b2540}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:linear-gradient(180deg,#0b0f1a,#0a0e18 60%);color:var(--ink);
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.55;overflow-x:clip}
.wrap{max-width:940px;margin:0 auto;padding:28px 20px 72px}
h1{font-size:1.65rem;margin:0 0 4px}
h2{font-size:1.05rem;margin:32px 0 6px;letter-spacing:.3px;color:#cdd8f5}
h2 .tag{font-size:.72rem;color:var(--mut);font-weight:500;margin-left:8px}
a{color:var(--acc)} code{background:var(--chip);padding:1px 6px;border-radius:5px;font-size:.85em;overflow-wrap:anywhere}
.mut{color:var(--mut)} .small{font-size:.85rem}
.badge{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:.74rem;font-weight:700;border:1px solid var(--line);white-space:nowrap}
.b-pass{background:rgba(52,211,153,.12);color:var(--pass)} .b-warn{background:rgba(251,191,36,.12);color:var(--warn)}
.b-fix{background:rgba(251,146,60,.12);color:var(--fix)} .b-fail{background:rgba(248,113,113,.12);color:var(--fail)}
.b-supp{background:rgba(165,180,252,.12);color:var(--supp)} .b-info{background:rgba(129,140,248,.12);color:var(--acc)}
.b-not{background:rgba(147,161,196,.10);color:var(--mut)} .c-not{color:var(--mut)}
.src{font-size:.7rem;color:var(--mut);border:1px solid var(--line);border-radius:999px;padding:1px 8px;margin-left:8px;font-weight:500;white-space:nowrap}
.c-pass{color:var(--pass)} .c-warn{color:var(--warn)} .c-fix{color:var(--fix)} .c-fail{color:var(--fail)} .c-supp{color:var(--supp)} .c-info{color:var(--acc)}
.head{border:1px solid var(--line);background:radial-gradient(900px 200px at 10% -40%,rgba(129,140,248,.18),transparent),var(--panel2);border-radius:14px;padding:20px 22px}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-top:16px}
.metric{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px}
.metric .n{font-size:1.9rem;font-weight:700;line-height:1} .metric .l{color:var(--mut);font-size:.76rem;margin-top:4px}
.box{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-top:12px}
.att{list-style:none;margin:0;padding:0}
.att li{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;padding:10px 0;border-top:1px solid var(--line)}
.att li:first-child{border-top:0;padding-top:2px}
.att li>.badge{align-self:start;justify-self:start;margin-top:2px} .att .what{font-weight:650} .att .fix{grid-column:2;font-size:.88rem;color:var(--mut)}
.scn{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-top:12px}
.scn .t{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
.scn .name{font-weight:650;font-size:1rem}
.grid{margin-top:10px;display:grid;grid-template-columns:92px 1fr;gap:6px 14px;font-size:.9rem}
.grid .k{color:var(--mut);font-size:.78rem;text-transform:uppercase;letter-spacing:.4px;padding-top:2px}
.grid ul{margin:6px 0 0;padding-left:18px} .grid li{margin:2px 0}
.pw{margin-top:11px;padding:9px 12px;background:rgba(129,140,248,.09);border-left:3px solid var(--acc);border-radius:8px;font-size:.9rem;color:#cdd6f2}
.pw b{color:var(--acc)}
.nx{margin-top:8px;padding:8px 12px;background:rgba(251,191,36,.07);border-left:3px solid var(--warn);border-radius:8px;font-size:.88rem;color:#ecdcb0}
.nx b{color:var(--warn)}
details.tech{margin-top:10px;font-size:.84rem}
details.tech summary{cursor:pointer;color:var(--mut)}
details.tech table{width:100%;border-collapse:collapse;margin-top:8px}
details.tech th{text-align:left;vertical-align:top;color:var(--mut);font-weight:600;width:200px;padding:6px 10px 6px 0;border-top:1px solid var(--line)}
details.tech td{padding:6px 0;border-top:1px solid var(--line);white-space:pre-wrap;overflow-wrap:anywhere}
.legend{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:12px;font-size:.8rem;color:var(--mut)}
table.about{border-collapse:collapse;width:100%;font-size:.88rem}
table.about th{text-align:left;color:var(--mut);font-weight:600;padding:6px 14px 6px 0;width:160px;border-top:1px solid var(--line)}
table.about td{padding:6px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
ul.nc{margin:0;padding-left:18px} ul.nc li{margin:6px 0}
@media (max-width:600px){.grid{grid-template-columns:1fr}.grid .k{padding-top:6px}details.tech th{width:110px}}
@media print{body{background:#0b0f1a;-webkit-print-color-adjust:exact;print-color-adjust:exact}.scn,.box,.head{break-inside:avoid}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

const badgeHtml = (b) => `<span class="badge b-${BADGES[b].cls}">${esc(BADGES[b].label)}</span>`;

function renderScenario(s) {
  const b = BADGES[s.badge];
  const items = s.actualItems && s.actualItems.length
    ? `<ul>${s.actualItems.map(i => `<li><code>${esc(i.label)}</code>${i.text ? ` ${i.badge && i.badge !== 'PASS' ? `<b class="c-${BADGES[i.badge].cls}">${esc(BADGES[i.badge].label)}</b> ` : ''}${esc(i.text)}` : ''}</li>`).join('')}${s.actualMore ? `<li class="mut">…and ${s.actualMore} more</li>` : ''}</ul>` : '';
  const details = (s.details || []).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
  const refs = (s.references || []).map(u => `<div>${link(u)}</div>`).join('');
  return `
<div class="scn" id="${esc(s.id)}">
  <div class="t"><span class="name">${esc(s.name)}${s.source ? `<span class="src">${esc(s.source)}</span>` : ''}</span>${badgeHtml(s.badge)}</div>
  <div class="grid">
    <div class="k">Does</div><div class="v">${esc(s.does)}</div>
    <div class="k">Impact</div><div class="v">${esc(s.impact)}</div>
    <div class="k">Expected</div><div class="v">${esc(s.expected)}</div>
    <div class="k">Actual</div><div class="v"><b class="c-${b.cls}">${esc(b.verdict)}</b> ${esc(s.actualText)}${s.actualNote ? ` ${esc(s.actualNote)}` : ''}${items}</div>
  </div>
  <div class="pw"><b>💬 In plain words:</b> ${esc(s.plain)}</div>
  ${s.fix ? `<div class="nx"><b>Next step${s.owner && s.owner !== 'n/a' ? ` (${esc(s.owner)})` : ''}:</b> ${esc(s.fix)}</div>` : ''}
  ${details.length || refs ? `<details class="tech"><summary>Technical details</summary><table>${details.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>${refs ? `<div style="margin-top:8px">${refs}</div>` : ''}</details>` : ''}
</div>`;
}

function render(m) {
  const used = [...new Set(m.sections.flatMap(s => s.scenarios.map(x => x.badge)))].sort((a, b) => BADGES[a].rank - BADGES[b].rank);
  const legendText = {
    PASS: 'secure behaviour confirmed', FAIL: 'serious problem, fix now', FIXSOON: 'meaningful weakness, plan a fix',
    HARDENING: 'low-risk improvement', RERUN: 'couldn\'t be judged, run again', TRIAGED: 'known and formally accepted for now', INFO: 'not a problem on its own',
    NOTRUN: 'skipped: needs test accounts or settings',
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(m.title)}: ${esc(m.target || '')}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">

<div class="head">
  <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
    <h1>🛡️ ${esc(m.title)}</h1>
    <span class="badge b-${esc(m.headBadge.cls)}">${esc(m.headBadge.text)}</span>
  </div>
  <div class="mut small">${esc(m.metaLine)}${m.environment ? ` · Environment <b style="color:var(--ink)">${esc(m.environment)}</b>` : ''}</div>
  <div class="mut small" style="margin-top:6px">${m.runLine.map(p => p.cls ? `<b class="c-${esc(p.cls)}">${esc(p.text)}</b>` : esc(p.text)).join('')}</div>
  <div class="metrics">${m.metrics.map(x => `<div class="metric"><div class="n${x.cls ? ` c-${esc(x.cls)}` : ''}">${esc(x.n)}</div><div class="l">${esc(x.l)}</div></div>`).join('')}</div>
  <div class="mut small" style="margin-top:14px">Each scenario lists <b>what it does</b>, its <b>impact</b> if it failed, the <b>expected</b> secure behaviour, the <b>actual</b> observed result, and a plain-English line (💬) for non-technical readers.</div>
  <div class="legend">${used.map(b => `<span>${badgeHtml(b)} ${esc(legendText[b])}</span>`).join('')}</div>
</div>

<h2>Needs attention <span class="tag">${m.attention.length ? 'most important first' : ''}</span></h2>
<div class="box">${m.attention.length ? `<ul class="att">${m.attention.slice().sort((a, b) => BADGES[a.badge].rank - BADGES[b.badge].rank).map(s => `
  <li>${badgeHtml(s.badge)}<div><a class="what" href="#${esc(s.id)}">${esc(s.name)}</a><div class="small">${esc(s.plain)}</div></div>${s.fix ? `<div class="fix">Next step: ${esc(s.fix)}</div>` : ''}</li>`).join('')}</ul>`
    : '<div class="small c-pass">Nothing needs attention. Every scenario that ran behaved as expected.</div>'}
${m.notRunCount ? `<div class="small mut" style="margin-top:10px;border-top:1px solid var(--line);padding-top:10px">${badgeHtml('NOTRUN')} ${esc(plural(m.notRunCount, 'scenario'))} did not run because test accounts or settings aren't configured yet. They are listed in their sections below and are not counted as passes.</div>` : ''}
</div>

${m.sections.map(sec => `
<h2>${esc(sec.title)}${sec.tag ? ` <span class="tag">${esc(sec.tag)}</span>` : ''}</h2>
${sec.scenarios.map(renderScenario).join('')}`).join('')}

<h2>What this run did not cover</h2>
<div class="box small"><ul class="nc">${m.notCovered.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
${m.modules && m.modules.length ? `<details class="tech"><summary>Test modules that ran (${m.modules.length})</summary><table>${m.modules.map(x => `<tr><th>${esc(String(x.name).replace(/^\[ENGINE (\d+)\]\s*/, 'Module $1: '))}</th><td>${esc(x.state)} (${esc(x.findings)} results)${x.reason ? ' · ' + esc(x.reason) : ''}</td></tr>`).join('')}</table></details>` : ''}
</div>

<h2>About this run</h2>
<div class="box"><table class="about">${m.about.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v && typeof v === 'object' ? link(v.href, v.text) : esc(v)}</td></tr>`).join('')}</table></div>

<p class="mut small" style="margin-top:28px">${esc(m.footer)}</p>

</div>
<script>
/* Open technical details when printing so the PDF is complete. */
window.addEventListener('beforeprint',function(){document.querySelectorAll('details').forEach(function(d){d.open=true;});});
</script>
</body>
</html>`;
}

module.exports = { render, fromSuite, fromZap, BADGES };
