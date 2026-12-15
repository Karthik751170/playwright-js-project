# Hercules & Super J — E2E Automation & Security Verification Suite

[![Playwright](https://img.shields.io/badge/Playwright-v1.61.1-2EAD33?logo=playwright&logoColor=white)](https://playwright.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-v24.x-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![CI/CD Security Gate](https://img.shields.io/badge/CI%2FCD-Security%20Gating-blue)](.github/workflows/security-ci.yml)
[![Scope Guard](https://img.shields.io/badge/Target%20Scope-Enforced-emerald)](#-target-scoping--authorization-guard)

An enterprise-grade test automation and automated security verification suite designed for **Hercules B2B (Creator Platform)** and **Super J (Consumer Respondent App)**.

The framework provides two primary test capabilities:
1. **Autonomous E2E Survey Automation**: AI-driven closed-loop survey creation on Hercules B2B, logic configuration, and multimodal respondent answering on Super J.
2. **Automated DAST & API Security Regression**: Continuous verification of transport security, OWASP Top 10 baselines, multi-vector SQLi/SSRF probes, multi-tenant authorization (BOLA/IDOR), rate limiting, and JWT cryptography.

---

## 📑 Table of Contents

- [🔄 End-to-End Survey Lifecycle (Hercules B2B ➔ Super J)](#-end-to-end-survey-lifecycle-hercules-b2b--super-j)
- [🤖 Autonomous AI Answering & Multimodal Engine](#-autonomous-ai-answering--multimodal-engine)
- [🛡️ Automated Security & DAST Testing Framework](#️-automated-security--dast-testing-framework)
  - [Security Testing Engines](#security-testing-engines)
  - [Target Scoping & Authorization Guard](#-target-scoping--authorization-guard)
  - [Triage & Accepted Risk Suppressions](#-triage--accepted-risk-suppressions)
  - [CI/CD Quality Gate & Execution](#-cicd-quality-gate--execution)
- [🧰 Project Architecture](#-project-architecture)
- [🚀 Quick Start & CLI Reference](#-quick-start--cli-reference)

---

## 🔄 End-to-End Survey Lifecycle (Hercules B2B ➔ Super J)

The framework tests the full lifecycle from survey creation to consumer reward distribution:

```mermaid
sequenceDiagram
    autonumber
    actor Creator as 🏢 Hercules B2B (Creator)
    participant HApp as 🚀 Hercules Platform
    participant AI as 🧠 Groq AI Engine
    participant SApp as 📱 Super J App
    actor Respondent as 👤 Super J (Consumer Respondent)

    Note over Creator,HApp: Phase 1: Survey Creation & Logic Design
    Creator->>HApp: Provide AI Research Brief / Survey Prompt
    HApp->>AI: Generate Dynamic Question Schema & Choices
    AI-->>HApp: Structured Survey Questionnaire
    Creator->>HApp: Configure Advanced Branching Logics (Skip, Redirect, Terminate)
    Creator->>HApp: Define Target Audience (Demographics, Geo, Age) & Deploy
    HApp-->>Creator: Deployed Live Survey Share URL

    Note over Respondent,SApp: Phase 2: Autonomous Survey Answering
    Respondent->>SApp: Launch Survey via Generated Hercules Share URL
    SApp->>SApp: Zero-Touch Auth / Onboarding via Mailosaur
    loop For Every Survey Slide
        SApp->>AI: Extract DOM Schema & Multimodal Media (Image, Audio, Video)
        AI-->>SApp: Deterministic Qualifying Answer Selection
        SApp->>SApp: Execute Click / Input & Handle Next CTA
    end
    SApp->>HApp: Submit Completed Response Payload
    SApp->>Respondent: Credit Reward Tokens to Wallet (WalletValidator)
```

### 1. Survey Creation on Hercules B2B (`pages/hercules/HerculesSurveyGenerator.js`)
* **AI Questionnaire Generation**: Takes natural language research goals and prompts Groq AI (`Llama 3.3 70B`) to structure multi-slide questionnaires.
* **Conditional Branching Logics**: Tests Skip Logic, conditional follow-ups, and redirection rules.
* **Audience Targeting & Deployment**: Configures sample sizes, demographic filters, and generates live survey URLs.

### 2. Autonomous Answering on Super J (`utils/AnswerEngine.js`, `utils/SurveyEngine.js`)
* **Identity Provisioning**: Generates disposable consumer identities via Mailosaur and completes demographic onboarding.
* **Multimodal Bot-Check Solving**: Autonomously inspects each slide, solving picture identification, audio transcription matching, and compound video stream checks.
* **Verification & Rewards**: Verifies submission payloads and validates reward token credits.

---

## 🤖 Autonomous AI Answering & Multimodal Engine

Surveys on Super J deploy quality-control and attention-check questions. The framework uses a multimodal engine in [`utils/AnswerEngine.js`](utils/AnswerEngine.js) and [`utils/LiveAIAssistant.js`](utils/LiveAIAssistant.js):

- **Visual Image Recognition**: Scans DOM for Next.js optimized images (`/_next/image`) and Google Cloud Storage URLs, decodes subject filenames, and matches choices.
- **Audio Sound-to-Picture Matching**: Locates audio triggers, plays audio, extracts acoustic metadata / Whisper transcripts, and selects matching options.
- **Video Attention Checks**: Plays HTML5 video, parses dual-animal compound streams (`lion-elephant.mp4`), and answers visual vs. audio questions.

| Question Schema | Handler Function | Automated Logic |
| :--- | :--- | :--- |
| **Single-Choice Cards** | `answerSingleChoice` | Evaluates question context via Groq; single-clicks the qualifying option card. |
| **Multi-Select Checkboxes** | `answerMultiSelect` | Selects all relevant qualifying options with single-click card toggling. |
| **Matrix Dropdown Grid** | `answerDropdown` | Iterates across dropdown rows, selects ratings, and saves values. |
| **Ranking Cards** | `answerRanking` | Prompts Groq for ranked preference and clicks cards in order (1st to Nth). |
| **Star / Numeric Ratings** | `answerRating` | Selects qualifying satisfaction ratings (4-5 stars / 8-10 points). |
| **Open-Ended Textareas** | `answerTextbox` | Prompts Groq to write concise, contextual responses (capped to 120 chars). |

---

## 🛡️ Automated Security & DAST Testing Framework

The security suite combines a **custom HTTP probe suite**, **Playwright API security gates** and **OWASP ZAP** (anonymous and authenticated passive scans, opt-in active scan) for development and staging environments.

> [!NOTE]
> This suite provides automated regression checks for CI/CD gating. It does not replace full manual penetration testing or architecture threat modeling.

### Security Testing Engines

1. **💉 Multi-Vector SQL Injection Engine (`A03-SQLI-BLIND`, `A03-SQLI-BOOL`, `A03-SQLI-UNION`)**:
   - **Time-Based Blind SQLi**: Measures baseline response latency vs. asynchronous sleep delays (`SLEEP(3)`, `pg_sleep(3)`).
   - **Boolean & Syntax SQLi**: Probes for query logic bypass and database driver error disclosures (`1' OR '1'='1`).
   - **UNION-Based SQLi**: Probes against table appending and unauthorized column exfiltration.
   - **Active Scan Integration**: OWASP ZAP rules targeting MySQL, PostgreSQL, SQLite, MSSQL, and Oracle.
2. **🕵️ Frontend JS Secret & Token Scraper (`SEC-01`)**:
   - Scans **100% of discovered Next.js production JavaScript chunks** for leaked AWS keys, Stripe secret keys, GCP tokens, private keys, and webhooks.
3. **🔐 TLS Protocol & Certificate Engine (`TLS-01`, `TLS-02`)**:
   - Performs live TLS handshakes to verify SSLv3, TLS 1.0, and TLS 1.1 are disabled and inspects SSL certificate validity.
4. **⚡ NoSQL & CRLF Header Injection (`A03-NOSQL`, `A03-CRLF`)**:
   - Tests parameter handling for NoSQL operators (`$ne`, `$gt`) and HTTP response header splitting (`%0d%0aSet-Cookie:`).
5. **🛡️ Access Control & Defensive Headers (`A01`, `A02`, `A05`, `A07`, `A09`, `A10`, `CORS-01`)**:
   - **Route Guards & Hidden Endpoints**: Validates client-side route guards on `/ai`, `/dashboard`, `/settings` and ensures `/admin` / `/api/user` return `404`.
   - **Transport Security**: Validates HSTS (`max-age=63072000; includeSubDomains; preload`).
   - **Defensive Headers**: Verifies CSP, `X-Frame-Options: DENY`, `nosniff`, and blocked access across sensitive dotfiles (`.env`, `.env.local`, `.git/HEAD`, `.git/config`, `docker-compose.yml`, `wp-config.php`, `server.js`).
   - **SSRF & Open Redirects**: Tests unvalidated callback and cloud metadata IP redirection (`169.254.169.254`).
   - **CORS Policy**: Verifies arbitrary origin reflection with credentials is rejected.
6. **🔑 Advanced API & Stateful Session Security (`BOLA-01`, `RATE-01`, `JWT-01`, `BIZ-01`, `FILE-01`)**:
   - **Broken Object-Level Authorization (BOLA / IDOR)**: Probes cross-tenant survey/profile access with forged tokens to enforce isolation.
   - **Rate Limiting Resilience**: Tests concurrent bursts against Email Signup/Auth and AI Prompt Generation endpoints to verify server stability and anti-abuse limits.
   - **JWT Cryptography**: Probes algorithm confusion (`"alg": "none"`) and expired session token rejection.
   - **Business Logic Integrity**: Probes mass assignment (`isAdmin=true`, `role=superuser`) and out-of-bounds negative values.
   - **Payload Limits & SVG XSS**: Verifies oversized payload limits (preventing DoS) and script sanitization in media payloads.

---

### 🔒 Target Scoping & Authorization Guard

All security scripts enforce target scoping via [`utils/security/ScopeGuard.js`](utils/security/ScopeGuard.js):

* **Allowed target domains**: `localhost`, `127.0.0.1`, `*.hercules.works`, `*.superj.app`. Anything else aborts unless `ALLOW_OUT_OF_SCOPE_TARGET=true`.
* **Production protection**: active probes (the custom suite, the Advanced API spec and every run of the ZAP config) are **blocked against `hercules.works`** unless `ALLOW_PRODUCTION_ACTIVE_SCAN=true` is set for that run, which needs written authorisation and an agreed test window.
* **Authenticated scanning** only runs against approved test environments (`ZAP_AUTH_ALLOWED_HOSTS`, default `dev.hercules.works`, `prod.hercules.works`). Production is always refused.

---

### 📊 How results are reported

Every finding has exactly one status:

| Status | Meaning |
|---|---|
| `PASS` | Control ran and the target behaved securely |
| `WARN` | Hardening gap, not an exploitable flaw |
| `FAIL` | Control ran and found a flaw (severity shown separately) |
| `SUPPRESSED` | A `WARN`/`FAIL` covered by a valid, unexpired suppression (classified as false positive, accepted risk or deferred remediation) |
| `ERROR` | Control could not complete (e.g. registry unreachable): **inconclusive, not a pass** |
| `UNTESTED` | An expected control never reported a result |

Metrics in the report (`reports/security/owasp-enterprise-10-10-report.html` and `security-summary.json`):

* **Pass rate** = `PASS / total`. Suppressed findings are **not** counted as passes.
* **Execution completion** = controls that reached a verdict (not `ERROR`/`UNTESTED`) / total. This measures whether the run finished, **not** how much of the application is covered.
* **API authz probe coverage** = catalogued endpoints in `config/herculesEndpoints.js` exercised by an authorization probe (BOLA/JWT/access control) / all catalogued endpoints. Endpoints not yet probed are listed in the JSON summary.
* **Suppressions by type**: false positives, accepted risks and deferred remediations are counted separately.
* **Assessment modules**: each of the 16 engines is shown as `COMPLETED`, `SKIPPED`, `ERRORED` or `NO_RESULT`.
* **Provenance**: environment, assessed origin, commit, CI run, timestamp, runner, scanner, scan policy, ZAP version and authentication state. Authentication state is **observed**, not taken from an environment flag (see below).

No single percentage represents overall application security.

---

### 📄 Reports for non-technical readers

Every scan produces the same scenario report ([`utils/security/FriendlyReport.js`](utils/security/FriendlyReport.js), wording in [`utils/security/plainEnglish.js`](utils/security/plainEnglish.js)), readable by technical and non-technical people:

* **Header** with target, date, environment, a headline badge (e.g. *0 critical findings*) and key numbers
* **Needs attention**: every scenario that isn't a clean pass, most important first, with its next step
* **Scenario cards grouped by OWASP Top 10:2025**, each with **Does / Impact / Expected / Actual** and a **💬 In plain words** line. *Actual* is taken from the real result (status codes, header values, pages). Technical details are collapsed on each card
* Badges: `PASS`, `FAIL`, `FIX SOON`, `HARDENING`, `RE-RUN` (couldn't be judged), `TRIAGED` (formally accepted), `INFO`
* **What this run did not cover**, and **About this run** (environment, commit, CI run, tool, method)

| Report | Where |
|---|---|
| Custom probe suite | `reports/security/owasp-enterprise-10-10-report.html` (artifact `custom-security-report`) |
| ZAP passive / authenticated / active | `test-results/security/zap-*-report.html` (artifact `zap-security-reports`). ZAP's own raw report is kept as `zap-*-report-raw.html` |

Rebuild a report from saved data without re-scanning:

```bash
node scripts/buildSecurityReport.js suite --summary reports/security/security-summary.json --out report.html
node scripts/buildSecurityReport.js zap --alerts test-results/security/zap-passive-report-alerts.json \
  --meta test-results/security/zap-passive-metadata.json --out zap-report.html
```

To explain a new control or ZAP alert in plain English, add an entry to `plainEnglish.js`; unknown ZAP alerts fall back to ZAP's own description and solution.

---

### 🛡️ Suppressions (triage)

Suppressions live in [`config/security-suppressions.json`](config/security-suppressions.json) (custom suite, matched by `code`) and [`config/zap-suppressions.json`](config/zap-suppressions.json) (ZAP, matched by `pluginId` + alert name). A suppression is **ignored** unless it has all of:

* `reason`, a non-empty justification
* `approvedBy`, a named owner. A value starting with `PENDING` is treated as **not approved**.
* `expiresAt`, a date. Expired suppressions stop applying automatically.
* `status`: one of `FALSE_POSITIVE`, `ACCEPTED_RISK`, `DEFERRED_REMEDIATION`
* `target` (recommended), which limits it to one origin, e.g. dev only

High/Critical failures and High-risk ZAP alerts can **never** be suppressed.

```json
{
  "suppressions": [
    {
      "code": "A05-TRACE",
      "target": "https://dev.hercules.works",
      "reason": "Gateway returns 500 on TRACE without header reflection.",
      "status": "ACCEPTED_RISK",
      "approvedBy": "SecOps-Team",
      "expiresAt": "2027-08-27"
    }
  ]
}
```

---

### 🕷️ OWASP ZAP

* **Daemon**: `npm run zap:start` runs a pinned ZAP image (2.17.1, by digest) with an **API key required** (`ZAP_API_KEY`), bound to `127.0.0.1` only, with API access limited to private networks. Docker Compose uses a dedicated `security-net` network.
**Methodology (all scans)** — a proper DAST workflow, not eyeballing a few pages (`tests/security/helpers/zapScope.js`, `utils/ZapClient.js`):

* **Context + scope** over BOTH the web host and the API host (`api.hercules.works`), so API findings are scanned and gated, not dropped.
* **Destructive-URL exclusions** (logout, delete, pay/checkout, deploy, account delete/update) on the spider and active scanner, so an authenticated scan can't destroy data or drop its session.
* **Full crawl before any scan**: traditional spider **and** AJAX spider (essential for the Next.js SPA), plus API-endpoint seeding so the active scanner has real parameterised requests to attack. A scan aborts if the crawl tree is almost empty rather than reporting a hollow "all clear".
* **Authentication via a Replacer rule**: the verified session (cookie/bearer) rides on every request, so spider, AJAX spider and active scanner all stay authenticated (no login state to lose mid-scan).
* **Tuned active policy**: medium strength, DoS scanners disabled, `inScopeOnly` so it never wanders off-host or tries to exhaust the target.
* **Native ZAP alert filters** registered from the repo's suppressions, so ZAP's own report reflects them.
* **Host-scoped gate**: alerts gathered across all in-scope hosts and filtered by hostname (not a fragile `baseurl` prefix), so web **and** API findings block the build.

**Scans.**

* **Passive** (`npm run test:security:passive`): anonymous crawl (spider + AJAX spider + API seeds) through the proxy.
* **Authenticated passive** (`npm run test:security:passive:auth`): same crawl, authenticated. First `npm run zap:auth:setup` builds a session from `ZAP_AUTH_STORAGE_STATE_B64`, **`ZAP_AUTH_EMAIL` + `ZAP_AUTH_PASSWORD`** (existing test account, never signs up), or `ZAP_AUTH_MODE=mailosaur`, and **proves** it (`/V2/account/details` 200 JSON with the session, rejected without); an unverified session is deleted. The scan re-checks login through the proxy, crawls, confirms the session survived, and gates.
* **Active** (`npm run test:security:active`): crawl, then a tuned context-scoped active scan with destructive URLs excluded. Manual opt-in only in CI.
* **Targeted SQLi/SSRF** (`npm run test:security:sqli-ssrf`): crawl, then only the SQLi/SSRF scanners.
* The AJAX spider needs a headless browser in the ZAP container (`ZAP_AJAX_BROWSER`, default `firefox-headless`, shipped by the `zaproxy` image).
* Each ZAP run writes `test-results/security/zap-*-metadata.json` with environment, origin, commit, ZAP version, scan policy, crawl coverage and authentication evidence.

---

### 🚀 CI/CD Quality Gate & Execution

```bash
npm run audit:owasp-full            # Custom 16-module HTTP probe suite (not ZAP)
npm run audit:advanced             # Playwright API security gates (BOLA, RATE, JWT, BIZ, FILE)
npm run test:security:session      # Stateful session & BOLA spec
npm run test:security:sqli-ssrf    # Targeted SQLi & SSRF via ZAP
npm run zap:start                  # Requires ZAP_API_KEY
npm run test:security:passive      # Anonymous ZAP passive scan
npm run zap:auth:setup             # Prepare + verify authenticated session
npm run test:security:passive:auth # Authenticated ZAP passive scan
npm run zap:stop
```

[`.github/workflows/security-ci.yml`](.github/workflows/security-ci.yml) has two jobs:

* **Custom HTTP probe suite + API security gates**: fails on any `FAIL`, `ERROR`, `UNTESTED` or module without a result (`SECURITY_GATE=high` fails only on High/Critical `FAIL`s; errors and untested still fail).
* **OWASP ZAP scan**: starts ZAP with a per-run masked API key, runs the anonymous passive scan and the authenticated passive scan (when a session source is configured), and records authenticated coverage in the run summary. The active scan runs only on manual dispatch with `zap_active_scan` ticked.

Manual runs (`workflow_dispatch`) let you pick `dev`, `preprod` or `production`; active probes against production still need `allow_production_active_scan`.

**CI secrets / variables**

| Name | Kind | Used for |
|---|---|---|
| `TARGET_URL` | secret (optional) | Overrides the environment's base URL |
| `ZAP_AUTH_EMAIL`, `ZAP_AUTH_PASSWORD` | secrets | Authenticated ZAP scan: dedicated test account with a unique password (recommended) |
| `ZAP_AUTH_STORAGE_STATE_B64` | secret | Authenticated ZAP scan: alternative saved session |
| `ZAP_AUTH_MODE` | variable | `mailosaur` to provision a test account instead |
| `MAILOSAUR_LOGIN_EMAIL`, `MAILOSAUR_LOGIN_PASSWORD` | secrets | Mailosaur provisioning |
| `HERCULES_ADMIN_USER`, `HERCULES_ADMIN_PASSWORD` | secrets | Admin flows |

---

## 🧰 Project Architecture

```
├── config/
│   ├── hercules.config.js              # Environment targets (no credentials; read from env)
│   ├── security-suppressions.json      # Custom-suite suppressions (owner, reason, expiry required)
│   └── zap-suppressions.json           # ZAP alert suppressions (same rules)
├── fixtures/
│   └── zapFixture.js                   # Playwright fixture with ZAP proxy routing
├── scripts/
│   ├── fullSecuritySuite.js            # Custom 16-module HTTP probe suite
│   └── zapAuthSetup.js                 # Builds + verifies the authenticated ZAP session
├── tests/
│   ├── security/
│   │   ├── AdvancedAppSecAudit.spec.js # Native Playwright API security spec
│   │   ├── StatefulSessionSecurity.spec.js # Mailosaur multi-user session & BOLA spec
│   │   ├── ZapSqlInjectionAndSsrf.spec.js  # Targeted SQLi & SSRF active fuzzing spec
│   │   ├── ZapPassiveScan.spec.js      # Anonymous passive proxy inspection spec
│   │   ├── ZapAuthenticatedPassiveScan.spec.js # Authenticated passive scan (verified session)
│   │   └── ZapActiveScan.spec.js       # Active penetration fuzzing spec
│   └── SurveyTest.spec.js              # Autonomous AI-driven survey execution
└── utils/
    ├── security/
    │   ├── ScopeGuard.js               # Target domain authorization enforcement
    │   └── SecurityReporter.js         # Modular HTML/JSON reporting & triage engine
    ├── ZapClient.js                    # OWASP ZAP REST API client
    ├── AnswerEngine.js                 # DOM inspection & Groq LLM survey solver
    └── LiveAIAssistant.js              # Groq AI orchestrator (Llama 3.3 70B)
```

---

## 🚀 Quick Start & CLI Reference

### 1. Installation

```bash
git clone https://github.com/Karthik751170/playwright-js-project.git
cd playwright-js-project
npm install
npx playwright install chromium
```

### 2. Environment Configuration

Create a `.env` file in root (git-ignored). **No credentials are stored in the repository.** Scripts that need one fail with a clear message if it is missing.
```env
GROQ_API_KEY=your_groq_api_key
ENV=dev
TARGET_URL=https://dev.hercules.works

# Security tooling
ZAP_API_KEY=generate-a-long-random-value
ZAP_AUTH_STORAGE_STATE_B64=        # optional: base64 storage state of a dedicated test account

# Test accounts (only for the flows that need them)
HERCULES_ADMIN_USER=
HERCULES_ADMIN_PASSWORD=
HERCULES_TEST_PASSWORD=
MAILOSAUR_LOGIN_EMAIL=
MAILOSAUR_LOGIN_PASSWORD=
MAILOSAUR_SERVER_ID=
GOOGLE_EMAIL=
GOOGLE_PASSWORD=
APPLE_EMAIL=
APPLE_PASSWORD=
```

### 3. Execution Commands

```bash
# 🛡️ Run Security Audit
npm run audit:owasp-full

# 🤖 Run Survey E2E Automation
npm run test:survey

# 📊 Generate Allure Report
npm run allure:generate && npm run allure:open
```
