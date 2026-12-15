# Security Test Suite

OWASP Top 10:2025 + API/LLM coverage for the Hercules platform, run with Playwright and a
Node DAST script. This doc covers what runs with no setup, what needs credentials, how to
produce those credentials, and the known WAF constraint.

## Layout

| Path | What it is |
|---|---|
| `scripts/fullSecuritySuite.js` | 16-engine unauthenticated DAST (headers, TLS, injection, SSRF, BOLA probes, rate limits…). Exits non-zero on any FAIL. |
| `tests/security/*.spec.js` | Playwright security specs (authenticated + unauthenticated). |
| `tests/security/helpers/securityContext.js` | Credential loading + `requireCreds` (skip, never silent-pass, when creds absent). |
| `scripts/makeTenantState.js` | Capture a login session (`storageState`) for a test account via manual login. |
| `.env.example` | Every variable the suite reads, documented. |

## Run it

```bash
npm ci
npx playwright install chromium --with-deps

# Unauthenticated DAST + gate (no setup needed):
node scripts/fullSecuritySuite.js

# Playwright security specs:
npx playwright test tests/security
```

Tests that need credentials **skip with a visible reason** when the matching variable is unset —
they never pass silently. So a first run with no setup is all green/skipped, and you add
credentials to light up more coverage.

## What needs credentials

Copy `.env.example` → `.env` (git-ignored) or set the values as GitHub Secrets. The key ones:

- `TENANT_A_STATE`, `TENANT_B_STATE` — two disposable test accounts' `storageState` files.
  Unlocks cross-tenant BOLA, escalation, method consistency, payment, stored XSS, races.
- `TENANT_A_TOKEN` — a bearer token for A (logout invalidation, JWT weak-secret).
- `TENANT_A_SURVEY_ID`, `TENANT_A_SURVEY_VIEW_URL`, `TENANT_A_FREE_SURVEY_ID` — resources A owns.
- `KNOWN_EXISTING_EMAIL`, `LOGIN_EMAIL`/`LOGIN_PASSWORD` — auth-flow probes.
- `PAYMENT_WEBHOOK_PATH`, `TEST_PLAN_ID` — payment integrity.

## Producing the session files

Programmatic login is **blocked by the platform's WAF/bot protection** (HTTP 403 on auth
endpoints) and must not be bypassed. Capture the session in a real browser instead:

```bash
node scripts/makeTenantState.js tenantA   # log in as account A in the window, press ENTER
node scripts/makeTenantState.js tenantB   # log in as account B
```

This writes `.auth/tenantA.json` / `.auth/tenantB.json` (git-ignored). Point the suite at them
with `TENANT_A_STATE` / `TENANT_B_STATE`. In CI, store each file's contents as a GitHub Secret.

**Reuse vs refresh:** the accounts are permanent — create them once. The `storageState` file is
reusable across runs until its session token expires; when a run starts failing with auth
errors, re-capture (same accounts). It is **not** per-run.

## Known constraint: the WAF

The auth endpoints sit behind bot/WAF protection that returns **403** to non-browser requests.
Consequences:

- Rate-limit assertions (`OTP-01`, `STUFFING-01`) **skip** when they see all-403, because
  app-level throttling can't be judged when the request never reaches the app.
- From CI, the authenticated specs work because they carry a real captured session; the few
  unauthenticated auth-POST probes may be WAF-limited.

**Two ways to remove this friction (backend team):**
1. **Allowlist the CI runner** on the auth endpoints → the suite logs in programmatically each
   run with the test-account credentials as Secrets. No session files, no refresh.
2. **Issue a long-lived test/service token** → set `TENANT_A_TOKEN`; no browser capture needed.

## OWASP 2025 mapping

Internal finding codes in `fullSecuritySuite.js` keep 2021 prefixes (the suppressions file keys
off them); `OWASP_2025_MAP` in that file maps each to its 2025 category.

## CI

`.github/workflows/security-ci.yml` runs the DAST + advanced + authenticated suites and uploads
the HTML report and SBOM. `codeql.yml` and `semgrep.yml` add SAST. gitleaks + Dependabot cover
secrets and dependencies. The gate fails the build on any FAIL (set `STRICT_GATE=true` to also
fail on hardening warnings).
