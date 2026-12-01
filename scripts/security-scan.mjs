#!/usr/bin/env node
/**
 * StudYear secret & danger scanner — the public-repo guard.
 *
 * This repo is PUBLIC, so a committed secret (a Stripe secret key, a Firebase
 * service-account private key, an OpenAI key…) is an immediate breach: anyone can
 * read it the second it lands. This scans every tracked file for high-confidence
 * secret shapes and a few dangerous code patterns and FAILS the build on a hit,
 * so such a leak can never reach the default branch.
 *
 * It deliberately does NOT flag Firebase *web* API keys (AIza…): those are public
 * identifiers by design (guarded by Firestore rules + key restrictions), and the
 * project commits them on purpose (apps/web/public/firebase-config.json).
 *
 * Usage:
 *   node scripts/security-scan.mjs            # scan tracked files, exit 1 on finding
 *   node scripts/security-scan.mjs --selftest # verify the detectors catch/ignore correctly
 *
 * Suppress a genuine, reviewed false positive by adding the exact marker
 *   sy-secret-scan-ignore
 * on the same line (use sparingly — only for test fixtures / documented samples).
 */
import { execSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const IGNORE_MARKER = 'sy-secret-scan-ignore';

// High-confidence SECRET shapes only — a match in a committed file is a real leak.
const RULES = [
  { id: 'private-key-block', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, desc: 'Private key block' },
  { id: 'gcp-service-account', re: /"type"\s*:\s*"service_account"/, desc: 'Google service-account JSON' },
  { id: 'stripe-secret', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/, desc: 'Stripe secret/restricted key' },
  { id: 'stripe-webhook-secret', re: /\bwhsec_[A-Za-z0-9]{16,}/, desc: 'Stripe webhook signing secret' },
  { id: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/, desc: 'OpenAI API key' },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/, desc: 'AWS access key id' },
  { id: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/, desc: 'Slack token' },
  { id: 'github-pat', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{40,}/, desc: 'GitHub personal access token' },
  { id: 'google-oauth-secret', re: /\bGOCSPX-[A-Za-z0-9_-]{20,}/, desc: 'Google OAuth client secret' },
  { id: 'generic-bearer-hardcoded', re: /Authorization['"\s:]+Bearer\s+[A-Za-z0-9._-]{30,}/, desc: 'Hardcoded Bearer token' },
];

// Dangerous code patterns (defence-in-depth; warn, don't necessarily fail the build).
const DANGER = [
  { id: 'tls-disabled', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, desc: 'TLS verification disabled' },
];

const SKIP_DIR = /(^|\/)(node_modules|\.git|out|dist|build|\.next|coverage|docs\/screenshots)(\/|$)/;
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|svg|pdf|woff2?|ttf|eot|mp[34]|zip|gz|lock|map)$/i;

function trackedFiles() {
  const out = execSync('git ls-files -z', { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  return out.toString('utf8').split('\0').filter(Boolean);
}

function scan() {
  const findings = [];
  const warnings = [];
  for (const f of trackedFiles()) {
    if (SKIP_DIR.test(f) || BINARY_EXT.test(f)) continue;
    let st;
    try { st = statSync(f); } catch { continue; }
    if (!st.isFile() || st.size > 2 * 1024 * 1024) continue; // skip huge/vendored blobs
    let text;
    try { text = readFileSync(f, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes(IGNORE_MARKER)) continue;
      for (const r of RULES) { if (r.re.test(line)) findings.push({ file: f, line: i + 1, rule: r.id, desc: r.desc }); }
      for (const d of DANGER) { if (d.re.test(line)) warnings.push({ file: f, line: i + 1, rule: d.id, desc: d.desc }); }
    }
  }
  return { findings, warnings };
}

function selftest() {
  // Fabricated sample shapes for the detectors, assembled at runtime by
  // concatenation so NO literal secret ever appears in this source file — that
  // keeps both this scanner and GitHub's push protection from flagging the test
  // fixtures, while the runtime-joined strings still exercise every regex.
  const J = '0123456789abcdefghij0123456789';
  const bad = [
    '-----BEGIN ' + 'PRIVATE KEY-----',
    '{"type": "service_' + 'account"}',
    'sk_' + 'live_' + J,
    'wh' + 'sec_' + J,
    'sk-' + 'proj-' + J,
    'AK' + 'IA' + 'IOSFODNN7EXAMPL0',
    'xo' + 'xb-' + '1234567890-abcdefghij',
    'gh' + 'p_' + '0123456789abcdefghij0123456789abcdXY',
    'GOC' + 'SPX-' + J,
  ];
  const good = [
    '"apiKey": "AI' + 'zaSyB_public_firebase_web_key_000"', // Firebase web key shape — public, must NOT flag
    'const sku = "sk_display_name";', 'whatever skills', 'const ask = 1;', 'https://api.stripe.com/v1',
  ];
  const hit = (s) => RULES.some((r) => r.re.test(s));
  let ok = true;
  for (const s of bad) { if (!hit(s)) { console.log('SELFTEST FAIL — missed secret: ' + s); ok = false; } }
  for (const s of good) { if (hit(s)) { console.log('SELFTEST FAIL — false positive on: ' + s); ok = false; } }
  console.log(ok ? 'SELFTEST PASS — all secret detectors correct (' + bad.length + ' caught, ' + good.length + ' clean)' : 'SELFTEST FAILED');
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes('--selftest')) selftest();

const { findings, warnings } = scan();
for (const w of warnings) console.log(`::warning file=${w.file},line=${w.line}::[${w.rule}] ${w.desc}`);
if (findings.length) {
  console.log('\n🚨 SECRET SCAN FAILED — ' + findings.length + ' potential secret(s) committed:\n');
  for (const f of findings) console.log(`  ${f.file}:${f.line}  [${f.rule}] ${f.desc}`);
  console.log('\nRemove the secret, rotate it immediately (assume it is compromised), and use the');
  console.log('admin key-vault / environment secrets instead. False positive? add ' + IGNORE_MARKER + ' on the line.');
  process.exit(1);
}
console.log('✓ Secret scan clean — no committed secrets found' + (warnings.length ? ` (${warnings.length} warning(s) above)` : ''));
