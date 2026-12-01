# Security Policy

StudYear handles children's learning data and payments, so security is treated
as a first-class, ongoing engineering concern — not a one-off.

## Reporting a vulnerability

If you believe you have found a security issue, **please do not open a public
issue or exploit it.** Email **security@studyear.com** (or contact@studyear.com)
with the details and steps to reproduce. We aim to acknowledge within 72 hours
and will keep you updated on the fix. Good-faith research is welcome; we will not
pursue action against researchers who follow this policy and avoid privacy
violations, service disruption, or accessing more data than necessary to
demonstrate a flaw.

## An honest note on "impenetrable"

No software is impenetrable, and anyone who claims otherwise is wrong. Security
is **defence in depth** — many independent layers that each raise the cost and
lower the odds of a successful attack — plus **continuous, automated checking** so
problems are caught fast. That is what this project aims for, and keeps improving.

## What is enforced automatically

On every push and pull request, and on a weekly schedule (`.github/workflows/`):

- **Secret scanning** (`scripts/security-scan.mjs`) — blocks any commit that
  contains a real secret (Stripe secret/webhook keys, service-account private
  keys, OpenAI/AWS/Slack/GitHub tokens…). Critical because this repo is public.
- **CodeQL static analysis** (`security-extended`) — finds injection, XSS, auth
  and data-flow flaws in the JS/TS before they ship.
- **Dependency audit** + **Dependabot** — known-vulnerable packages are surfaced
  and auto-proposed as reviewed fix PRs (never auto-merged).
- **Verify suite** (`tests/run.mjs`) — typecheck, static-export build, and a
  12-suite end-to-end crawl, so regressions and broken auth/redirect flows fail
  the build.

Run the security checks locally with: `npm run security`.

## Design-level protections (enforced server-side, not in clients)

- **Auth & roles**: admin is a server-set custom claim (not an allow-list a
  public sign-up can satisfy); every privileged endpoint re-verifies it.
- **Payments**: Stripe webhooks are HMAC-verified (rotation-tolerant), credits
  are idempotent per payment, and amounts are bound to the catalogue price.
- **Data protection**: UK GDPR / Age-Appropriate Design Code posture — E2E
  encryption of student content, verifiable under-13 consent, complete erasure,
  least-privilege Firestore rules, and PII masked in the public bundle.
- **Secrets** live only in the admin key-vault / environment, never in the repo.
