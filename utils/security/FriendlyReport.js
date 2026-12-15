/**
 * FriendlyReport.js
 * One shared, readable HTML report layout for every security scan in this repo
 * (custom probe suite and OWASP ZAP). Written for non-technical readers first:
 *   verdict -> what to do next -> plain-English findings -> what passed -> coverage -> about.
 * Technical details stay available to engineers in collapsible sections.
 *
 * Everything rendered is HTML-escaped (findings can contain attacker payloads), links are
 * restricted to http(s), and the page is fully self-contained (no external resources).
 */
const { CATEGORIES, explainControl, explainZapAlert, contextNote, GLOSSARY } = require('./plainEnglish');

const LEVELS = {
  fixnow:     { label: 'Fix now',          tone: 'red',    rank: 0, blurb: 'Serious: could be exploited to cause real harm.' },
  fixsoon:    { label: 'Fix soon',         tone: 'orange', rank: 1, blurb: 'Meaningful weakness: plan a fix in the next few weeks.' },
  notchecked: { label: 'Not checked',      tone: 'purple', rank: 2, blurb: 'The check could not complete, so we cannot say it is safe.' },
  improve:    { label: 'Worth improving',  tone: 'amber',  rank: 3, blurb: 'Low risk: good practice to fix when convenient.' },
  accepted:   { label: 'Accepted for now', tone: 'indigo', rank: 4, blurb: 'A known issue someone approved to defer, with an expiry date.' },
  info:       { label: 'For information',  tone: 'slate',  rank: 5, blurb: 'Not a problem on its own.' },
};

const esc = (v) => String(v === undefined || v === null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const safeHref = (u) => (/^https?:\/\//i.test(String(u || '')) ? esc(u) : null);
const link = (u, text) => (safeHref(u) ? `<a href="${safeHref(u)}" target="_blank" rel="noopener">${esc(text || u)}</a>` : esc(text || u));
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;

function formatDate(iso) {
  const d = new Date(iso || Date.now());
  if (Number.isNaN(d.getTime())) return esc(iso);
  const tz = process.env.REPORT_TIMEZONE || 'Asia/Kolkata';
  try {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz, timeZoneName: 'short' }).format(d);
  } catch (e) {
    // Runtimes without full time-zone data: fall back to a readable UTC time.
    const p = (n) => String(n).padStart(2, '0');
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
  }
}

/* ------------------------------------------------------------------------- */
/* Adapters: turn raw results into one normalised report model               */
/* ------------------------------------------------------------------------- */

function verdictFrom(counts, extra = {}) {
  if (counts.fixnow) return { tone: 'red', headline: `Action needed: ${plural(counts.fixnow, 'serious problem')} found`, };
  if (counts.fixsoon) return { tone: 'orange', headline: `No critical problems, but ${plural(counts.fixsoon, 'issue')} should be fixed soon` };
  if (counts.notchecked) return { tone: 'purple', headline: `${plural(counts.notchecked, 'check')} could not be completed` };
  if (counts.improve) return { tone: 'amber', headline: `No serious problems found. ${plural(counts.improve, 'small improvement')} recommended` };
  return { tone: 'green', headline: extra.cleanHeadline || 'All checks passed. No problems found' };
}

function tilesFrom(counts, passedTile) {
  return [
    { label: 'Fix now', value: counts.fixnow || 0, tone: counts.fixnow ? 'red' : 'muted', hint: 'Serious problems' },
    { label: 'Fix soon', value: counts.fixsoon || 0, tone: counts.fixsoon ? 'orange' : 'muted', hint: 'Meaningful weaknesses' },
    { label: 'Worth improving', value: counts.improve || 0, tone: counts.improve ? 'amber' : 'muted', hint: 'Low-risk clean-ups' },
    passedTile,
  ];
}

function actionsFrom(issues) {
  const seen = new Set();
  return issues
    .filter(i => ['fixnow', 'fixsoon', 'notchecked', 'improve'].includes(i.level))
    .sort((a, b) => LEVELS[a.level].rank - LEVELS[b.level].rank)
    .filter(i => { const k = i.fix; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 8)
    .map(i => ({ level: i.level, text: i.fix, about: i.title, owner: i.owner, anchor: anchorOf(i) }));
}

function suiteLevel(f) {
  const sev = String(f.severity || '').toLowerCase();
  switch (f.status) {
    case 'FAIL': return sev === 'critical' || sev === 'high' ? 'fixnow' : sev === 'medium' ? 'fixsoon' : 'improve';
    case 'WARN': return 'improve';
    case 'SUPPRESSED': return 'accepted';
    case 'ERROR': case 'UNTESTED': return 'notchecked';
    default: return 'pass';
  }
}

function urlFromAction(action) {
  const m = /(https?:\/\/[^\s\]]+)/.exec(String(action || ''));
  return m ? m[1] : '';
}

/** Custom probe suite -> model. Input: { metrics, provenance, findings } (security-summary.json). */
function fromSuite({ metrics, provenance = {}, findings = [] }) {
  const issues = [];
  const passedByCode = new Map();
  for (const f of findings) {
    const ex = explainControl(f.code);
    const level = suiteLevel(f);
    if (level === 'pass') {
      const p = passedByCode.get(f.code) || { title: ex.title, category: ex.category, passed: ex.passed, count: 0 };
      p.count++; passedByCode.set(f.code, p);
      continue;
    }
    const where = f.endpoint ? [f.endpoint] : (urlFromAction(f.action) ? [urlFromAction(f.action)] : []);
    issues.push({
      key: `${f.code}-${issues.length}`, level, title: ex.title, category: ex.category, owner: ex.owner,
      what: level === 'notchecked' ? 'This check did not finish, so we cannot confirm this area is safe.' : ex.what,
      why: level === 'notchecked' ? 'An unfinished check is a blind spot, not a pass.' : ex.why,
      fix: level === 'notchecked' ? 'Re-run the scan; if it fails again, ask engineering to look at why this check cannot complete.' : ex.fix,
      note: f.status === 'SUPPRESSED'
        ? `Accepted as ${String(f.suppressionType || '').replace(/_/g, ' ').toLowerCase()} by ${f.suppressionApprovedBy || 'unknown'} until ${f.suppressionExpiresAt || 'no date'}: ${f.suppressionReason || ''}`
        : '',
      where,
      technical: [
        ['Check ID', f.code], ['Original name', f.name], ['Result', f.status], ['Severity', f.severity],
        ['What we sent', f.action], ['Expected', f.expected], ['What happened', f.actual],
        ['Evidence', f.evidence], ['Engineer notes', f.analysis], ['Test module', f.module],
      ],
    });
  }
  const counts = countLevels(issues);
  const passed = [...passedByCode.values()];
  const total = metrics ? metrics.totalCount : findings.length;
  const passCount = metrics ? metrics.passCount : passed.reduce((n, p) => n + p.count, 0);
  const authz = metrics && metrics.apiAuthz;
  const authed = /^yes/i.test(String(provenance.authenticated || ''));

  return {
    kind: 'suite',
    title: 'Security test results',
    subtitle: 'Automated checks that try common attacks against the website and its API.',
    target: provenance.assessedOrigin, environment: provenance.environment, timestamp: provenance.timestamp,
    verdict: {
      ...verdictFrom(counts),
      summary: `We ran ${plural(total, 'automated security check')} against ${provenance.assessedOrigin || 'the site'}. `
        + `${passCount} passed${counts.fixnow + counts.fixsoon ? '' : ' and none found a serious problem'}. `
        + (counts.improve ? `${plural(counts.improve, 'result')} ${counts.improve === 1 ? 'is' : 'are'} worth tidying up; details below in plain English. ` : '')
        + (authed ? '' : 'All checks were made as a visitor who is not logged in.'),
    },
    tiles: tilesFrom(counts, { label: 'Passed', value: `${passCount}/${total}`, tone: 'green', hint: 'Checks with no problem' }),
    actions: actionsFrom(issues),
    issues: sortIssues(issues),
    passed,
    pagesChecked: null,
    coverage: [
      metrics && { label: 'Checks passed', value: `${metrics.passRate}%`, pct: metrics.passRate, tone: 'green',
        explain: `${metrics.passCount} of ${metrics.totalCount} checks passed. Accepted (suppressed) items are not counted as passes.` },
      metrics && { label: 'Checks completed', value: `${metrics.coverage}%`, pct: metrics.coverage, tone: metrics.coverage === 100 ? 'green' : 'purple',
        explain: metrics.coverage === 100 ? 'Every planned check ran to a result.' : 'Some checks did not finish; see "Not checked" items.' },
      authz && { label: 'API access-control coverage', value: `${authz.tested} of ${authz.total} endpoints`, pct: authz.percent, tone: authz.percent < 25 ? 'amber' : 'green',
        explain: authz.percent < 25
          ? `Only ${authz.percent}% of the app's API addresses were tested for "can someone else\'s data be reached?". Low coverage: a clean result here does not prove the rest are safe.`
          : `${authz.percent}% of the app's API addresses were tested for access control.` },
    ].filter(Boolean),
    limits: [
      authed ? 'Checks were made while logged in to a test account.' : 'Checks were made as a visitor who is not logged in, so pages behind the login were only checked for "is it locked?".',
      'These are automated checks for common problems. They do not replace a manual penetration test.',
      'The third-party software check covers this test project, not the Hercules application\'s own code.',
    ],
    about: aboutRows(provenance, { scanner: provenance.scanner, method: provenance.scanPolicy }),
    modules: metrics && metrics.modules,
  };
}

/** OWASP ZAP alerts -> model. alerts: ZAP API alert objects; meta: zap-*-metadata.json. */
function fromZap(alerts, meta = {}, { isSuppressed } = {}) {
  const groups = new Map();
  for (const a of alerts) {
    const key = `${a.pluginId}|${a.alert}`;
    const g = groups.get(key) || { pluginId: String(a.pluginId), alert: a.alert, risk: a.risk, instances: [], sample: a, suppressed: null };
    g.instances.push(a);
    if (!g.suppressed && isSuppressed) g.suppressed = isSuppressed(a) || null;
    groups.set(key, g);
  }
  const riskLevel = { High: 'fixnow', Medium: 'fixsoon', Low: 'improve', Informational: 'info' };
  const issues = [...groups.values()].map((g) => {
    const ex = explainZapAlert(g.pluginId, g.alert, g.sample);
    const level = g.suppressed ? 'accepted' : (ex.category === 'info' && g.risk !== 'High' && g.risk !== 'Medium' ? 'info' : (riskLevel[g.risk] || 'info'));
    const where = [...new Set(g.instances.map(i => i.url).filter(Boolean))];
    const refs = String(g.sample.reference || '').split(/\s+/).filter(u => /^https?:\/\//.test(u));
    return {
      key: `${g.pluginId}-${g.alert}`, level, title: ex.title, category: ex.category, owner: ex.owner,
      what: ex.what, why: ex.why, fix: ex.fix,
      note: [contextNote(g.pluginId, g.instances),
        g.suppressed ? `Accepted as ${String(g.suppressed.status || '').replace(/_/g, ' ').toLowerCase()} by ${g.suppressed.approvedBy} until ${g.suppressed.expiresAt}: ${g.suppressed.reason}` : '']
        .filter(Boolean).join(' '),
      where,
      technical: [
        ['ZAP alert', g.alert], ['ZAP risk', g.risk], ['Confidence', g.sample.confidence], ['Rule (plugin) ID', g.pluginId],
        ['CWE', g.sample.cweid && g.sample.cweid !== '-1' ? `CWE-${g.sample.cweid}` : ''], ['WASC', g.sample.wascid],
        ['ZAP description', g.sample.description], ['ZAP solution', g.sample.solution],
      ],
      references: refs,
      instances: g.instances.map(i => ({ url: i.url, method: i.method, param: i.param, evidence: i.evidence, other: i.other || i.otherinfo })),
    };
  });
  const counts = countLevels(issues);
  const pages = meta.routes || [];
  const authed = meta.authenticated === true;
  const infoCount = issues.filter(i => i.level === 'info').length;

  return {
    kind: 'zap',
    title: 'Website security scan (OWASP ZAP)',
    subtitle: `ZAP watched the site while we browsed it and flagged weaknesses in how pages are delivered.${authed ? ' The browsing was done while logged in.' : ''}`,
    target: meta.assessedOrigin, environment: meta.environment, timestamp: meta.timestamp,
    verdict: {
      ...verdictFrom(counts, { cleanHeadline: 'No problems found by the scanner' }),
      summary: `ZAP checked ${pages.length ? plural(pages.length, 'page') : 'the pages we visited'} on ${meta.assessedOrigin || 'the site'} `
        + `(plus every file those pages loaded) and grouped what it saw into ${plural(issues.length, 'topic')}. `
        + (counts.fixnow ? `${plural(counts.fixnow, 'serious problem')} need${counts.fixnow === 1 ? 's' : ''} attention now. ` : 'Nothing serious was found. ')
        + (counts.fixsoon ? `${plural(counts.fixsoon, 'weakness', 'weaknesses')} should be fixed soon. ` : '')
        + (infoCount ? `${plural(infoCount, 'item')} ${infoCount === 1 ? 'is' : 'are'} for information only. ` : '')
        + (/passive/i.test(meta.scanPolicy || '') ? 'This was a passive scan: no attacks were sent.' : ''),
    },
    tiles: tilesFrom(counts, { label: 'For information', value: infoCount, tone: 'slate', hint: 'Not problems on their own' }),
    actions: actionsFrom(issues),
    issues: sortIssues(issues),
    passed: [],
    pagesChecked: pages,
    coverage: [
      { label: 'Pages browsed', value: String(pages.length || '–'), pct: null, tone: 'slate',
        explain: pages.length ? `ZAP inspected these pages and everything they loaded: ${pages.join(', ')}` : 'The list of pages was not recorded.' },
      { label: 'Logged in?', value: authed ? 'Yes' : 'No', pct: null, tone: authed ? 'green' : 'amber',
        explain: authed ? `Verified: ${meta.authEvidence || ''}` : 'This scan only saw what a visitor who is not logged in can see. A logged-in scan covers the private areas (only allowed on test environments).' },
    ],
    limits: [
      /passive/i.test(meta.scanPolicy || '') ? 'Passive scan: ZAP only observed normal traffic and sent no attacks, so it finds configuration weaknesses rather than deep bugs.' : 'Active scan: ZAP sent attack-like requests to the pages listed.',
      authed ? 'Logged-in areas were included.' : 'Areas behind the login were not scanned.',
      'Automated scanners can miss problems and occasionally over-report. Treat this as a health check, not a full audit.',
    ],
    about: aboutRows(meta, { scanner: `OWASP ZAP ${meta.zapVersion || ''}`.trim(), method: meta.scanPolicy }),
    modules: null,
  };
}

function aboutRows(p, { scanner, method }) {
  const commit = p.commit && p.commit !== 'unknown' ? p.commit : '';
  const repo = /github\.com\/([^/]+\/[^/]+)\/actions/.exec(p.ciRun || '');
  return [
    ['Website tested', p.assessedOrigin],
    ['Environment', p.environment],
    ['When', formatDate(p.timestamp), true],
    ['Tool', scanner],
    ['How it was run', method],
    ['Logged in', p.authenticated === true ? 'Yes' : p.authenticated === false ? 'No' : p.authenticated],
    ['Code version', commit ? (repo ? { href: `https://github.com/${repo[1]}/commit/${commit}`, text: commit.slice(0, 7) } : commit.slice(0, 7)) : ''],
    ['Automation run', /^https?:/.test(p.ciRun || '') ? { href: p.ciRun, text: 'Open the CI run' } : p.ciRun],
  ].filter(r => r[1] !== undefined && r[1] !== '' && r[1] !== null);
}

function anchorOf(i) {
  return 'f-' + String(i.key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function countLevels(issues) {
  const c = { fixnow: 0, fixsoon: 0, notchecked: 0, improve: 0, accepted: 0, info: 0 };
  for (const i of issues) c[i.level]++;
  return c;
}
function sortIssues(issues) {
  return issues.slice().sort((a, b) => LEVELS[a.level].rank - LEVELS[b.level].rank);
}

/* ------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* ------------------------------------------------------------------------- */

const CSS = `
:root{--ink:#16213a;--sub:#55607a;--line:#e3e7ef;--bg:#f4f6fa;--card:#fff;
--red:#c62828;--red-bg:#fdecec;--orange:#d9640a;--orange-bg:#fff1e5;--amber:#a86b00;--amber-bg:#fff7df;
--green:#1f7a4d;--green-bg:#e7f6ee;--purple:#6b3fa0;--purple-bg:#f2ebfb;--indigo:#3f51b5;--indigo-bg:#eceffd;
--slate:#4b5a73;--slate-bg:#eef1f6;--muted:#9aa3b5;--accent:#1e4fd8}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
a{color:var(--accent)}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px}
header.top{background:linear-gradient(135deg,#0f1b3d,#1b2f66);color:#fff;padding:28px 0 76px}
.kicker{font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.75;margin:0 0 6px}
header h1{font-size:28px;line-height:1.25;margin:0 0 6px;font-weight:700}
header .sub{margin:0;opacity:.85;max-width:720px}
.meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:16px;font-size:13px;opacity:.95}
.meta b{font-weight:600}
.env{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;background:rgba(255,255,255,.16)}
.env.production{background:#ffd7d7;color:#8a1111}
nav.toc{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px}
nav.toc a{color:#dfe7ff;font-size:13px;text-decoration:none;padding:3px 10px;border:1px solid rgba(255,255,255,.25);border-radius:999px}
nav.toc a:hover{background:rgba(255,255,255,.12)}
main{margin-top:-56px;padding-bottom:40px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:0 1px 2px rgba(16,24,40,.04),0 6px 20px rgba(16,24,40,.05);padding:22px 24px;margin-bottom:18px}
.verdict{border-left:6px solid var(--tone);display:flex;gap:18px;align-items:flex-start}
.verdict .dot{flex:0 0 46px;height:46px;border-radius:50%;background:var(--tone-bg);color:var(--tone);display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800}
.verdict h2{margin:0 0 6px;font-size:21px;line-height:1.3}
.verdict p{margin:0;color:var(--sub)}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:18px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;border-top:4px solid var(--tone)}
.tile .v{font-size:28px;font-weight:800;color:var(--tone);line-height:1.1}
.tile .l{font-weight:600;margin-top:4px}.tile .h{font-size:12.5px;color:var(--sub)}
h2.sec{font-size:19px;margin:30px 0 4px}.secsub{color:var(--sub);margin:0 0 14px}
ol.todo{margin:0;padding:0;list-style:none;counter-reset:t}
ol.todo li{counter-increment:t;display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--line)}
ol.todo li:first-child{border-top:0}
ol.todo li::before{content:counter(t);flex:0 0 26px;height:26px;border-radius:50%;background:var(--slate-bg);color:var(--slate);font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center;margin-top:1px}
.todo .t{font-weight:600}.todo .s{font-size:13px;color:var(--sub)}
.pill{display:inline-block;font-size:12px;font-weight:700;padding:2px 10px;border-radius:999px;color:var(--tone);background:var(--tone-bg);white-space:nowrap}
.chip{display:inline-block;font-size:12px;color:var(--slate);background:var(--slate-bg);padding:2px 9px;border-radius:999px;white-space:nowrap}
.issue{border-left:5px solid var(--tone);padding:18px 22px}
.issue .hd{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;margin-bottom:12px}
.issue h3{margin:0;font-size:17px;flex:1 1 320px}
.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.cols h4{margin:0 0 4px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--sub)}
.cols p{margin:0}
.note{margin-top:14px;background:#eef4ff;border:1px solid #d6e3ff;border-radius:10px;padding:10px 14px;font-size:14px}
.where{margin-top:12px;font-size:13.5px;color:var(--sub)}
.where code{display:inline-block;max-width:100%;margin:2px 0;font-size:12.5px;background:var(--slate-bg);padding:1px 6px;border-radius:6px;color:var(--ink);word-break:break-all}
details.tech{margin-top:14px;border-top:1px dashed var(--line);padding-top:10px}
details.tech summary{cursor:pointer;color:var(--accent);font-size:13.5px;font-weight:600}
table.kv{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}
table.kv th{text-align:left;vertical-align:top;color:var(--sub);font-weight:600;width:170px;padding:6px 10px 6px 0;border-top:1px solid var(--line)}
table.kv td{padding:6px 0;border-top:1px solid var(--line);white-space:pre-wrap;word-break:break-word}
table.inst{width:100%;border-collapse:collapse;margin-top:10px;font-size:12.5px}
table.inst th{background:var(--slate-bg);text-align:left;padding:6px 8px}
table.inst td{border-top:1px solid var(--line);padding:6px 8px;vertical-align:top;word-break:break-all}
.cats{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
.cat h3{margin:0 0 2px;font-size:15.5px}.cat .b{margin:0 0 8px;font-size:13px;color:var(--sub)}
.cat ul{margin:0;padding:0;list-style:none}
.cat li{display:flex;gap:10px;padding:7px 0;border-top:1px solid var(--line);font-size:14px}
.cat li .ok{flex:0 0 20px;height:20px;border-radius:50%;background:var(--green-bg);color:var(--green);font-size:12px;font-weight:800;display:flex;align-items:center;justify-content:center;margin-top:2px}
.cat li .n{color:var(--sub);font-size:12.5px}
.cov{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.cov .v{font-size:22px;font-weight:800;color:var(--tone)}
.bar{height:8px;background:var(--slate-bg);border-radius:999px;overflow:hidden;margin:8px 0}
.bar span{display:block;height:100%;background:var(--tone)}
.cov p{margin:0;font-size:13.5px;color:var(--sub)}
ul.limits{margin:0;padding-left:20px;color:var(--sub)}ul.limits li{margin:4px 0}
.pages{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
table.about{border-collapse:collapse;width:100%;font-size:14px}
table.about th{text-align:left;color:var(--sub);font-weight:600;padding:8px 14px 8px 0;width:190px;border-top:1px solid var(--line)}
table.about td{padding:8px 0;border-top:1px solid var(--line);word-break:break-word}
dl.gloss{display:grid;grid-template-columns:220px 1fr;gap:8px 16px;margin:0;font-size:14px}
dl.gloss dt{font-weight:600}dl.gloss dd{margin:0;color:var(--sub)}
.legend{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:13px;color:var(--sub)}
.empty{color:var(--sub);font-style:italic}
footer{color:var(--sub);font-size:12.5px;text-align:center;padding:10px 0 30px}
.t-red{--tone:var(--red);--tone-bg:var(--red-bg)}.t-orange{--tone:var(--orange);--tone-bg:var(--orange-bg)}
.t-amber{--tone:var(--amber);--tone-bg:var(--amber-bg)}.t-green{--tone:var(--green);--tone-bg:var(--green-bg)}
.t-purple{--tone:var(--purple);--tone-bg:var(--purple-bg)}.t-indigo{--tone:var(--indigo);--tone-bg:var(--indigo-bg)}
.t-slate{--tone:var(--slate);--tone-bg:var(--slate-bg)}.t-muted{--tone:var(--muted);--tone-bg:var(--slate-bg)}
@media (max-width:820px){.tiles{grid-template-columns:repeat(2,1fr)}.cols,.cats{grid-template-columns:1fr}dl.gloss{grid-template-columns:1fr}table.kv th{width:120px}}
@media print{body{background:#fff}header.top{background:#0f1b3d!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
nav.toc{display:none}.card,.tile{box-shadow:none;break-inside:avoid}main{margin-top:-40px}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

const VERDICT_ICON = { red: '!', orange: '!', purple: '?', amber: 'i', green: '✓' };

function renderIssue(i) {
  const lv = LEVELS[i.level];
  const cat = CATEGORIES[i.category] ? CATEGORIES[i.category].name : '';
  const where = i.where && i.where.length
    ? `<div class="where"><b>Where:</b> ${i.where.slice(0, 6).map(u => `<code>${esc(u)}</code>`).join(' ')}${i.where.length > 6 ? ` and ${i.where.length - 6} more` : ''}</div>` : '';
  const tech = (i.technical || []).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
  const refs = (i.references || []).map(u => `<div>${link(u)}</div>`).join('');
  const inst = i.instances && i.instances.length
    ? `<table class="inst"><tr><th>Address</th><th>Parameter</th><th>Evidence</th><th>Extra info</th></tr>${
      i.instances.slice(0, 25).map(x => `<tr><td>${esc(x.method ? x.method + ' ' : '')}${esc(x.url)}</td><td>${esc(x.param)}</td><td>${esc(x.evidence)}</td><td>${esc(x.other)}</td></tr>`).join('')
    }</table>${i.instances.length > 25 ? `<div class="where">…and ${i.instances.length - 25} more</div>` : ''}` : '';
  return `
  <article class="card issue t-${lv.tone}" id="${esc(anchorOf(i))}">
    <div class="hd"><span class="pill">${esc(lv.label)}</span><h3>${esc(i.title)}</h3>${cat ? `<span class="chip">${esc(cat)}</span>` : ''}${i.owner && i.owner !== 'n/a' ? `<span class="chip">Owner: ${esc(i.owner)}</span>` : ''}</div>
    <div class="cols">
      <div><h4>What we found</h4><p>${esc(i.what)}</p></div>
      <div><h4>Why it matters</h4><p>${esc(i.why)}</p></div>
      <div><h4>What to do</h4><p>${esc(i.fix)}</p></div>
    </div>
    ${i.note ? `<div class="note">${esc(i.note)}</div>` : ''}
    ${where}
    ${tech.length || inst || refs ? `<details class="tech"><summary>Technical details for engineers</summary>
      ${tech.length ? `<table class="kv">${tech.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
      ${inst}${refs ? `<div class="where" style="margin-top:10px"><b>References</b>${refs}</div>` : ''}
    </details>` : ''}
  </article>`;
}

function renderPassed(passed) {
  if (!passed.length) return '';
  const byCat = {};
  for (const p of passed) (byCat[p.category] = byCat[p.category] || []).push(p);
  const order = Object.keys(CATEGORIES).filter(c => byCat[c]);
  return `
  <h2 class="sec" id="passed">What we checked and found fine</h2>
  <p class="secsub">Each line is a protection we tested and confirmed is working.</p>
  <div class="cats">${order.map(c => `
    <section class="card cat">
      <h3>${esc(CATEGORIES[c].name)}</h3><p class="b">${esc(CATEGORIES[c].blurb)}</p>
      <ul>${byCat[c].map(p => `<li><span class="ok">✓</span><span>${esc(p.passed)}${p.count > 1 ? ` <span class="n">(${p.count} checks)</span>` : ''}</span></li>`).join('')}</ul>
    </section>`).join('')}
  </div>`;
}

function render(model) {
  const v = model.verdict;
  const envClass = /prod/i.test(model.environment || '') && !/preprod/i.test(model.environment || '') ? 'production' : '';
  const problems = model.issues.filter(i => i.level !== 'info');
  const infos = model.issues.filter(i => i.level === 'info');
  const levelsUsed = [...new Set(model.issues.map(i => i.level))].sort((a, b) => LEVELS[a].rank - LEVELS[b].rank);

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(model.title)}: ${esc(model.target || '')}</title><style>${CSS}</style></head>
<body>
<header class="top"><div class="wrap">
  <p class="kicker">Hercules security report</p>
  <h1>${esc(model.title)}</h1>
  <p class="sub">${esc(model.subtitle)}</p>
  <div class="meta">
    <span><b>Website:</b> ${esc(model.target || 'unknown')}</span>
    <span><b>When:</b> ${esc(formatDate(model.timestamp))}</span>
    ${model.environment ? `<span class="env ${envClass}">${esc(model.environment)}</span>` : ''}
  </div>
  <nav class="toc"><a href="#todo">What to do</a><a href="#findings">Findings</a>${model.passed.length ? '<a href="#passed">What passed</a>' : ''}<a href="#coverage">Coverage</a><a href="#about">About this scan</a><a href="#glossary">Glossary</a></nav>
</div></header>
<main><div class="wrap">

  <section class="card verdict t-${esc(v.tone)}">
    <div class="dot">${esc(VERDICT_ICON[v.tone] || 'i')}</div>
    <div><h2>${esc(v.headline)}</h2><p>${esc(v.summary)}</p></div>
  </section>

  <div class="tiles">${model.tiles.map(t => `
    <div class="tile t-${esc(t.tone)}"><div class="v">${esc(t.value)}</div><div class="l">${esc(t.label)}</div><div class="h">${esc(t.hint)}</div></div>`).join('')}
  </div>

  <h2 class="sec" id="todo">What to do next</h2>
  <p class="secsub">The most useful fixes first. Click a topic to jump to its explanation.</p>
  <section class="card">${model.actions.length ? `<ol class="todo">${model.actions.map(a => `
    <li><div><div class="t">${esc(a.text)}</div><div class="s"><span class="pill t-${LEVELS[a.level].tone}">${esc(LEVELS[a.level].label)}</span> &nbsp;<a href="#${esc(a.anchor)}">${esc(a.about)}</a>${a.owner && a.owner !== 'n/a' ? ` · ${esc(a.owner)}` : ''}</div></div></li>`).join('')}
  </ol>` : '<p class="empty">Nothing to do. No problems were found.</p>'}</section>

  <h2 class="sec" id="findings">Findings, explained</h2>
  <p class="secsub">Every issue in plain English. Engineers can open "Technical details" on each card.</p>
  ${levelsUsed.length ? `<div class="legend" style="margin-bottom:12px">${levelsUsed.map(l => `<span><span class="pill t-${LEVELS[l].tone}">${esc(LEVELS[l].label)}</span> ${esc(LEVELS[l].blurb)}</span>`).join('')}</div>` : ''}
  ${problems.length ? problems.map(renderIssue).join('') : '<section class="card"><p class="empty">No problems to report.</p></section>'}
  ${infos.length ? `<details class="card" ${problems.length ? '' : 'open'}><summary style="cursor:pointer;font-weight:600">For information (${infos.length}): observations that are not problems</summary>${infos.map(renderIssue).join('')}</details>` : ''}

  ${renderPassed(model.passed)}

  <h2 class="sec" id="coverage">How thorough was this?</h2>
  <p class="secsub">What the results can and cannot tell you.</p>
  <section class="card">
    <div class="cov">${model.coverage.map(c => `
      <div class="t-${esc(c.tone)}"><div class="l" style="font-weight:600">${esc(c.label)}</div><div class="v">${esc(c.value)}</div>
      ${c.pct !== null && c.pct !== undefined ? `<div class="bar"><span style="width:${Math.max(0, Math.min(100, Number(c.pct) || 0))}%"></span></div>` : ''}
      <p>${esc(c.explain)}</p></div>`).join('')}
    </div>
    ${model.pagesChecked && model.pagesChecked.length ? `<div style="margin-top:16px"><b>Pages visited</b><div class="pages">${model.pagesChecked.map(p => `<span class="chip">${esc(p)}</span>`).join('')}</div></div>` : ''}
    <h3 style="font-size:15px;margin:18px 0 6px">Limits of this scan</h3>
    <ul class="limits">${model.limits.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
    ${model.modules && model.modules.length ? `<details class="tech"><summary>Test modules that ran (${model.modules.length})</summary>
      <table class="kv">${model.modules.map(m => `<tr><th>${esc(String(m.name).replace(/^\[ENGINE (\d+)\]\s*/, 'Module $1: '))}</th><td>${esc(m.state)}${m.reason ? ' · ' + esc(m.reason) : ''} (${esc(m.findings)} results)</td></tr>`).join('')}</table></details>` : ''}
  </section>

  <h2 class="sec" id="about">About this scan</h2>
  <section class="card"><table class="about">${model.about.map(([k, val]) => `<tr><th>${esc(k)}</th><td>${val && typeof val === 'object' ? link(val.href, val.text) : esc(val)}</td></tr>`).join('')}</table></section>

  <h2 class="sec" id="glossary">Glossary</h2>
  <section class="card"><dl class="gloss">${GLOSSARY.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('')}</dl></section>

  <footer>Generated automatically by the Hercules security automation. Results reflect the moment of the scan.</footer>
</div></main>
<script>
/* Open all collapsible sections when printing, so the PDF includes the technical details. */
window.addEventListener('beforeprint',function(){document.querySelectorAll('details').forEach(function(d){d.setAttribute('data-was',d.open?'1':'0');d.open=true;});});
window.addEventListener('afterprint',function(){document.querySelectorAll('details').forEach(function(d){d.open=d.getAttribute('data-was')==='1';});});
</script>
</body></html>`;
}

module.exports = { render, fromSuite, fromZap, LEVELS };
