#!/usr/bin/env node
/**
 * Policy-update notification to Examly teachers (one English email per teacher).
 *
 * DRY RUN is the default: counts, a masked recipient list and a preview with a fake name.
 * Nothing is sent unless you pass --send together with --confirm-count=<N>, where N is the
 * number the dry run says it WOULD send.
 *
 * Run from the frontend folder (Node 24+). Add --disable-warning=MODULE_TYPELESS_PACKAGE_JSON
 * after `node` to hide a harmless warning about loading the .ts helper:
 *   node --env-file=.env.local --env-file=.env.policy-email scripts/send-policy-update-email.mjs
 *   node --env-file=.env.local --env-file=.env.policy-email scripts/send-policy-update-email.mjs --test-to you@example.org
 *   node --env-file=.env.local --env-file=.env.policy-email scripts/send-policy-update-email.mjs --send --confirm-count=7
 *   ... --send --resume --confirm-count=<remaining>   (continue after an interruption)
 *
 * Environment (no defaults on purpose; the script stops if any is missing):
 *   PRIVACY_URL, TERMS_URL, PRICING_URL, CONTACT_URL, FROM_ADDRESS   (links + no-reply sender)
 *   RESEND_API_KEY                                                    (for --test-to / --send)
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY               (dry run / --send)
 *
 * Privacy: email addresses, names and keys are never written to the console or the log.
 * The send log (scripts/.send-logs/, git-ignored) stores only an HMAC per recipient + status.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import {
  CAMPAIGN_ID,
  SAMPLE_FIRST_NAME,
  ConfigError,
  buildPayload,
  loadConfig,
  maskEmail,
  newSendLog,
  pendingRecipients,
  redactEmails,
  renderEmail,
  runCampaign,
  selectRecipients,
  sendOne,
} from '../lib/policyUpdateEmail.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = path.join(here, '.send-logs');
const LOG_PATH = path.join(LOG_DIR, `${CAMPAIGN_ID}.json`);
const PREVIEW_PATH = path.join(LOG_DIR, `${CAMPAIGN_ID}.preview.html`);
const MIN_INTERVAL_MS = 500; // 2 requests/second; Resend allows 10/s per team.

// Never call process.exit() after fetch has run: on Windows it can abort Node with a libuv
// assertion while sockets close. Throw Exit and let the process end on its own instead.
class Exit extends Error {
  constructor(code) {
    super('exit');
    this.code = code;
  }
}
function fail(msg) {
  console.error(`Error: ${msg}`);
  throw new Exit(1);
}

async function main() {
  // ── Arguments ───────────────────────────────────────────────────────────────
  const args = { send: false, resume: false, confirmCount: null, testTo: null };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--send') args.send = true;
    else if (a === '--resume') args.resume = true;
    else if (a.startsWith('--confirm-count=')) args.confirmCount = a.slice('--confirm-count='.length);
    else if (a === '--test-to') args.testTo = argv[++i] ?? '';
    else if (a.startsWith('--test-to=')) args.testTo = a.slice('--test-to='.length);
    else if (a === '--help' || a === '-h') {
      console.log('Options: (none) = dry run | --test-to <address> | --send --confirm-count=<N> [--resume]');
      return;
    } else fail(`Unknown option "${a.split('=')[0]}". Use --help.`);
  }
  if (args.testTo !== null && (args.send || args.resume)) fail('--test-to cannot be combined with --send or --resume.');
  if (args.resume && !args.send) fail('--resume is only used together with --send.');

  // ── Config (always validated first, so placeholders can never be sent) ─────────
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) fail(err.message);
    throw err;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ── Test send: one email to one address, sample name, no DB, no log ───────────
  if (args.testTo !== null) {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) fail('RESEND_API_KEY is not set.');
    let payload;
    try {
      payload = buildPayload(config.FROM_ADDRESS, args.testTo.trim(), renderEmail(SAMPLE_FIRST_NAME, config));
    } catch {
      fail('--test-to needs exactly one valid email address.');
    }
    const outcome = await sendOne(payload, {
      apiKey,
      idempotencyKey: `${CAMPAIGN_ID}/test/${Date.now()}`,
      fetchFn: fetch,
      sleep,
    });
    if (!outcome.ok) fail(`Test email not sent (${outcome.errorType}).`);
    console.log(`Test email sent to ${maskEmail(args.testTo.trim())} (sample name "${SAMPLE_FIRST_NAME}").`);
    console.log(`Resend message id: ${outcome.id ?? 'n/a'}`);
    return;
  }

  // ── Load teachers (service role, read-only) ──────────────────────────────────
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceKey) fail('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: teachers, error: tErr } = await supabase
    .from('teachers')
    .select('id, name, email, subdomain, status')
    .order('created_at', { ascending: true });
  if (tErr) fail(`Could not read teachers (${tErr.code ?? 'db_error'}).`);

  const authById = new Map();
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail(`Could not read auth users (${error.status ?? 'auth_error'}).`);
    for (const u of data.users) {
      authById.set(u.id, { email_confirmed_at: u.email_confirmed_at, banned_until: u.banned_until, deleted_at: u.deleted_at });
    }
    if (data.users.length < 1000) break;
  }

  const { recipients, excluded } = selectRecipients(teachers ?? [], authById);

  // ── Send log ────────────────────────────────────────────────────────────────
  function readLog() {
    if (!fs.existsSync(LOG_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(LOG_PATH, 'utf8'));
    if (parsed.campaign !== CAMPAIGN_ID || typeof parsed.salt !== 'string') fail('Send log is not for this campaign.');
    return parsed;
  }
  function saveLog(log) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const tmp = `${LOG_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(log, null, 2));
    fs.renameSync(tmp, LOG_PATH);
  }
  const existingLog = readLog();
  const pending = existingLog ? pendingRecipients(recipients, existingLog) : recipients;

  // ── Report (counts only + masked addresses) ──────────────────────────────────
  console.log(`Campaign: ${CAMPAIGN_ID}`);
  console.log(`Teachers in database: ${(teachers ?? []).length}`);
  for (const [reason, n] of Object.entries(excluded)) if (n) console.log(`  excluded (${reason}): ${n}`);
  console.log(`Eligible recipients: ${recipients.length}`);
  console.log(`  with first name: ${recipients.filter((r) => r.firstName).length}, "Dear Teacher," fallback: ${recipients.filter((r) => !r.firstName).length}`);
  if (existingLog) console.log(`Already sent per send log: ${recipients.length - pending.length}`);
  console.log(`Would send now: ${pending.length}`);

  if (!args.send) {
    console.log('\nMasked recipient list (dry run only):');
    pending.forEach((r, i) => console.log(`  ${String(i + 1).padStart(3)}. ${maskEmail(r.email)}  greeting: ${r.firstName ? 'first name' : 'fallback'}`));
    const preview = renderEmail('Sam', config);
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.writeFileSync(PREVIEW_PATH, preview.html);
    console.log(`\n── Preview (fake name "Sam") ──\nFrom: ${config.FROM_ADDRESS}\nReply-To: (none)\nSubject: ${preview.subject}\n\n${preview.text}`);
    console.log(`HTML preview written to ${path.relative(process.cwd(), PREVIEW_PATH)}`);
    console.log(`\nDRY RUN: nothing was sent. To send for real:\n  --send --confirm-count=${pending.length}${existingLog ? ' --resume' : ''}`);
    return;
  }

  // ── Real send ───────────────────────────────────────────────────────────────
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) fail('RESEND_API_KEY is not set.');
  if (existingLog && Object.keys(existingLog.entries).length && !args.resume) {
    fail('A send log already exists for this campaign. Re-run with --resume (already-sent teachers are skipped).');
  }
  if (args.confirmCount === null || !/^\d+$/.test(args.confirmCount)) fail(`--send needs --confirm-count=${pending.length}.`);
  if (Number(args.confirmCount) !== pending.length) {
    fail(`--confirm-count=${args.confirmCount} does not match the ${pending.length} emails this run would send. Nothing sent.`);
  }
  if (pending.length === 0) {
    console.log('Nothing to send.');
    return;
  }

  const sendLog = existingLog ?? newSendLog();
  saveLog(sendLog);
  console.log(`\nSending ${pending.length} emails, one per teacher, at most 2 per second...`);
  const summary = await runCampaign(recipients, sendLog, {
    apiKey,
    from: config.FROM_ADDRESS,
    config,
    fetchFn: fetch,
    sleep,
    now: () => Date.now(),
    saveLog,
    log: (line) => console.log(line),
    minIntervalMs: MIN_INTERVAL_MS,
  });
  console.log(`\nDone. sent=${summary.sent} failed=${summary.failed} skipped(already sent)=${summary.skippedAlreadySent} not attempted=${summary.notAttempted}`);
  for (const [t, n] of Object.entries(summary.errorTypes)) console.log(`  error ${t}: ${n}`);
  if (summary.failed || summary.aborted) {
    console.log('Re-run with --send --resume --confirm-count=<remaining> (the dry run with the log present shows the number).');
    process.exitCode = 2;
  }
}

main().catch((err) => {
  if (err instanceof Exit) {
    process.exitCode = err.code;
    return;
  }
  console.error(`Unexpected error: ${redactEmails(err instanceof Error ? err.message : String(err))}`);
  process.exitCode = 1;
});
