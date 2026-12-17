/**
 * Policy-update notification email (Privacy Policy, Terms and plans changed).
 * Pure helpers used by scripts/send-policy-update-email.mjs. No database or network
 * access happens here except through the `fetchFn` passed in, so it is unit-testable.
 *
 * Privacy rules this module enforces:
 *  - one recipient per message (no cc, no bcc, no list), no reply-to;
 *  - nothing it logs or stores contains an email address: recipients are identified
 *    by an HMAC of the address, and error details are reduced to a type/status.
 */
import { createHmac, randomBytes } from 'node:crypto';

export const CAMPAIGN_ID = 'policy-update-2026-12';
export const SAMPLE_FIRST_NAME = 'Alex';
export const FALLBACK_FIRST_NAME = 'Teacher';
export const SUBJECT = "Updates to Examly's Privacy Policy, Terms and Plans";

export const REQUIRED_CONFIG_KEYS = ['PRIVACY_URL', 'TERMS_URL', 'PRICING_URL', 'CONTACT_URL', 'FROM_ADDRESS'] as const;
export type ConfigKey = (typeof REQUIRED_CONFIG_KEYS)[number];
export type EmailConfig = Record<ConfigKey, string>;

export class ConfigError extends Error {}

const PLACEHOLDER_RE = /[{}<>]|\b(todo|tbd|changeme|placeholder)\b|example\.(com|org|net)/i;
const EMAIL_RE = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;
const FROM_RE = /^[^<>@]+<([^<>\s]+)>$/;

/** Validates the five settings. Throws ConfigError naming only the bad keys (never values). */
export function loadConfig(env: Record<string, string | undefined>): EmailConfig {
  const missing: string[] = [];
  const invalid: string[] = [];
  const out = {} as EmailConfig;
  for (const key of REQUIRED_CONFIG_KEYS) {
    const value = env[key]?.trim();
    if (!value) {
      missing.push(key);
      continue;
    }
    if (key === 'FROM_ADDRESS') {
      const m = value.match(FROM_RE);
      const addr = m ? m[1] : value;
      if (!EMAIL_RE.test(addr) || /example\.(com|org|net)/i.test(addr)) invalid.push(key);
    } else {
      let ok = false;
      try {
        const u = new URL(value);
        ok = u.protocol === 'https:' && !PLACEHOLDER_RE.test(value);
      } catch {
        ok = false;
      }
      if (!ok) invalid.push(key);
    }
    out[key] = value;
  }
  if (missing.length || invalid.length) {
    const parts: string[] = [];
    if (missing.length) parts.push(`missing: ${missing.join(', ')}`);
    if (invalid.length) parts.push(`invalid (must be a real https URL / sender address): ${invalid.join(', ')}`);
    throw new ConfigError(`Email config incomplete, nothing will be sent. ${parts.join('; ')}`);
  }
  return out;
}

/** First word of the teacher's name, or null when there is no usable name. */
export function firstNameFrom(name: string | null | undefined): string | null {
  const trimmed = (name ?? '').trim();
  if (!trimmed || trimmed.includes('@')) return null;
  const first = trimmed.split(/\s+/)[0].replace(/^[^\p{L}]+|[^\p{L}'-]+$/gu, '');
  if (!first || first.length > 40) return null;
  return first;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export function renderEmail(firstName: string | null, config: EmailConfig): RenderedEmail {
  const name = firstName ?? FALLBACK_FIRST_NAME;
  const { PRIVACY_URL, TERMS_URL, PRICING_URL, CONTACT_URL } = config;

  const text = [
    `Dear ${name},`,
    '',
    'We are writing to inform you that Examly has updated its Privacy Policy and Terms, and has revised its plans.',
    '',
    'We encourage you to review the updated information on our website:',
    `- Privacy Policy: ${PRIVACY_URL}`,
    `- Terms: ${TERMS_URL}`,
    `- Plans: ${PRICING_URL}`,
    '',
    `If you have any questions, please contact us through ${CONTACT_URL}.`,
    '',
    'Thank you for using Examly.',
    '',
    'Sincerely,',
    'The Examly Team',
    '',
    'This is an automated message. Please do not reply to this email.',
    '',
  ].join('\n');

  return { subject: SUBJECT, text, html: renderHtml(name, config) };
}

/** Hidden inbox preview line (preheader). */
export const PREHEADER = 'Please review the updated Privacy Policy, Terms and plans on our website.';

/**
 * Brand values taken from the site: tailwind.config.ts colours, app/layout.tsx fonts
 * (Inter body, Poppins headings), and the dark-background logo used by Header/Footer/AuthLayout.
 * Grays are the Tailwind gray-200/600 the site uses for borders and secondary text.
 */
export const BRAND = {
  deepTeal: '#0F2D2E', // header band, title, links (14.6:1 on white)
  primaryTeal: '#16B39A', // accent bar, buttons (deep-teal text on it: 5.5:1)
  pageBg: '#F7F8FA', // bg-light
  text: '#1A1F23', // text-dark (16.6:1 on white)
  muted: '#4B5563', // gray-600 (7.1:1 on page background)
  border: '#E5E7EB', // gray-200
  white: '#FFFFFF',
} as const;
export const LOGO = {
  // public/assets/logo/examly-email-logo.png: byte-identical copy of the site's dark-background
  // logo (1536x1024) under a stable name. Must be deployed and return HTTP 200 before any send.
  url: 'https://examly.site/assets/logo/examly-email-logo.png',
  width: 168,
  height: 112,
} as const;

const FONT_BODY = "Inter,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_HEAD = "Poppins,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Table-based, inline-styled HTML (Gmail/Outlook/Apple Mail safe; no scripts, flexbox or external CSS). */
function renderHtml(name: string, config: EmailConfig): string {
  const e = escapeHtml;
  const b = BRAND;
  const { PRIVACY_URL, TERMS_URL, PRICING_URL, CONTACT_URL } = config;
  const site = new URL(PRIVACY_URL).origin;
  const siteLabel = new URL(PRIVACY_URL).host;
  const para = `margin:0 0 20px 0;font-family:${FONT_BODY};font-size:16px;line-height:26px;color:${b.text};`;

  const button = (label: string, url: string) => `
<tr>
<td style="padding:0 0 12px 0;">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="border-collapse:separate;">
<tr>
<td align="center" bgcolor="${b.primaryTeal}" style="background-color:${b.primaryTeal};border-radius:8px;mso-padding-alt:14px 20px;">
<a href="${e(url)}" target="_blank" style="display:block;padding:14px 20px;font-family:${FONT_BODY};font-size:16px;line-height:22px;font-weight:700;color:${b.deepTeal};text-decoration:none;border-radius:8px;background-color:${b.primaryTeal};">${e(label)}</a>
</td>
</tr>
</table>
</td>
</tr>`;

  return `<!doctype html>
<html lang="en" dir="ltr" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;width:100%;background-color:${b.pageBg};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${e(PREHEADER)}${'&#8204;&nbsp;'.repeat(60)}</div>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${b.pageBg}" style="background-color:${b.pageBg};">
<tr>
<td align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="600" align="center" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:600px;border-collapse:separate;">
<tr>
<td align="center" bgcolor="${b.deepTeal}" style="background-color:${b.deepTeal};border-radius:12px 12px 0 0;padding:8px 24px;">
<a href="${e(site)}" target="_blank" style="text-decoration:none;color:${b.white};"><img src="${LOGO.url}" width="${LOGO.width}" height="${LOGO.height}" alt="Examly" style="display:block;border:0;outline:none;width:${LOGO.width}px;height:${LOGO.height}px;font-family:${FONT_HEAD};font-size:28px;line-height:112px;font-weight:700;color:${b.white};text-align:center;background-color:${b.deepTeal};"></a>
</td>
</tr>
<tr>
<td height="4" bgcolor="${b.primaryTeal}" style="background-color:${b.primaryTeal};height:4px;line-height:4px;font-size:4px;">&nbsp;</td>
</tr>
<tr>
<td bgcolor="${b.white}" style="background-color:${b.white};border-radius:0 0 12px 12px;padding:36px 32px 32px 32px;">
<h1 style="margin:0 0 24px 0;font-family:${FONT_HEAD};font-size:24px;line-height:32px;font-weight:600;color:${b.deepTeal};">${e(SUBJECT)}</h1>
<p style="${para}">Dear ${e(name)},</p>
<p style="${para}">We are writing to inform you that Examly has updated its Privacy Policy and Terms, and has revised its plans.</p>
<p style="${para}">We encourage you to review the updated information on our website:</p>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">${button('Privacy Policy', PRIVACY_URL)}${button('Terms', TERMS_URL)}${button('Plans', PRICING_URL)}
</table>
<p style="${para}margin-top:12px;">If you have any questions, please contact us through <a href="${e(CONTACT_URL)}" target="_blank" style="color:${b.deepTeal};font-weight:700;text-decoration:underline;">${e(CONTACT_URL)}</a>.</p>
<p style="${para}">Thank you for using Examly.</p>
<p style="${para}margin-bottom:0;">Sincerely,<br><span style="font-weight:700;color:${b.deepTeal};">The Examly Team</span></p>
</td>
</tr>
<tr>
<td align="center" style="padding:24px 16px 0 16px;font-family:${FONT_BODY};font-size:13px;line-height:20px;color:${b.muted};">
<p style="margin:0 0 4px 0;font-family:${FONT_BODY};font-size:13px;line-height:20px;color:${b.muted};">This is an automated message. Please do not reply to this email.</p>
<p style="margin:0;font-family:${FONT_BODY};font-size:13px;line-height:20px;"><a href="${e(site)}" target="_blank" style="color:${b.muted};text-decoration:underline;">${e(siteLabel)}</a></p>
</td>
</tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td>
</tr>
</table>
</body>
</html>
`;
}

/** Resend request body for exactly one recipient. No cc, bcc or reply_to, ever. */
export function buildPayload(from: string, to: string, email: RenderedEmail) {
  if (typeof to !== 'string' || !EMAIL_RE.test(to) || /[,;]/.test(to)) {
    throw new Error('invalid_recipient');
  }
  return { from, to: [to], subject: email.subject, html: email.html, text: email.text };
}

// ── Recipient selection ───────────────────────────────────────────────────────

export interface TeacherRow {
  id: string;
  name: string | null;
  email: string | null;
  subdomain: string | null;
  status: string | null;
}
export interface AuthInfo {
  email_confirmed_at?: string | null;
  banned_until?: string | null;
  deleted_at?: string | null;
}
export interface Recipient {
  email: string;
  firstName: string | null;
}
export type ExclusionReason =
  | 'not_active'
  | 'no_auth_user'
  | 'email_unconfirmed'
  | 'banned_or_deleted'
  | 'test_or_demo'
  | 'invalid_email'
  | 'duplicate';

const TEST_EMAIL_RE = /(^|[._+-])(test|demo|example|fake|dummy|qa)([0-9._+-]|@)/i;
const TEST_DOMAIN_RE = /@(example\.(com|org|net)|test\.com|mailinator\.com|examly\.site)$/i;
const TEST_NAME_RE = /\b(test|demo|fake|dummy)\b/i;
const TEST_SUBDOMAIN_RE = /(test|demo)/i;

/** Agreed demo/test rule: email, name or subdomain pattern (same rule as the Step 1 counts). */
export function isTestAccount(t: Pick<TeacherRow, 'email' | 'name' | 'subdomain'>): boolean {
  const email = t.email ?? '';
  return (
    TEST_EMAIL_RE.test(email) ||
    TEST_DOMAIN_RE.test(email) ||
    TEST_NAME_RE.test(t.name ?? '') ||
    TEST_SUBDOMAIN_RE.test(t.subdomain ?? '')
  );
}

export function selectRecipients(
  teachers: TeacherRow[],
  authById: Map<string, AuthInfo>,
  now: Date = new Date(),
): { recipients: Recipient[]; excluded: Record<ExclusionReason, number> } {
  const excluded: Record<ExclusionReason, number> = {
    not_active: 0,
    no_auth_user: 0,
    email_unconfirmed: 0,
    banned_or_deleted: 0,
    test_or_demo: 0,
    invalid_email: 0,
    duplicate: 0,
  };
  const seen = new Set<string>();
  const recipients: Recipient[] = [];
  for (const t of teachers) {
    const email = (t.email ?? '').trim();
    const auth = authById.get(t.id);
    let reason: ExclusionReason | null = null;
    if (t.status !== 'active') reason = 'not_active';
    else if (!EMAIL_RE.test(email)) reason = 'invalid_email';
    else if (!auth) reason = 'no_auth_user';
    else if (auth.deleted_at || (auth.banned_until && new Date(auth.banned_until) > now)) reason = 'banned_or_deleted';
    else if (!auth.email_confirmed_at) reason = 'email_unconfirmed';
    else if (isTestAccount(t)) reason = 'test_or_demo';
    else if (seen.has(email.toLowerCase())) reason = 'duplicate';
    if (reason) {
      excluded[reason]++;
      continue;
    }
    seen.add(email.toLowerCase());
    recipients.push({ email, firstName: firstNameFrom(t.name) });
  }
  return { recipients, excluded };
}

// ── Privacy-safe identifiers and errors ─────────────────────────────────────────

/** e.g. "j***@g***.com". Only for the dry-run screen output, never for the log file. */
export function maskEmail(email: string): string {
  const [local, domain = ''] = email.split('@');
  const labels = domain.split('.');
  const tld = labels.length > 1 ? labels[labels.length - 1] : '';
  return `${local.slice(0, 1)}***@${(labels[0] ?? '').slice(0, 1)}***${tld ? '.' + tld : ''}`;
}

export function newSalt(): string {
  return randomBytes(32).toString('hex');
}

/** Keyed hash of the normalised address: the only per-recipient identifier ever stored. */
export function recipientHash(salt: string, email: string): string {
  return createHmac('sha256', salt).update(`${CAMPAIGN_ID}:${email.trim().toLowerCase()}`).digest('hex');
}

const ANY_EMAIL_RE = /[^\s@<>"']+@[^\s@<>"']+/g;
export function redactEmails(s: string): string {
  return s.replace(ANY_EMAIL_RE, '[redacted]');
}

// ── Sending with retry ──────────────────────────────────────────────────────────

export type SendOutcome =
  | { ok: true; id: string | null; attempts: number }
  | { ok: false; errorType: string; attempts: number; abort: boolean };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface SendOptions {
  apiKey: string;
  idempotencyKey: string;
  fetchFn: FetchLike;
  sleep: (ms: number) => Promise<void>;
  maxAttempts?: number;
}

const RETRYABLE_STATUS = new Set([408, 500, 502, 503, 504]);
const QUOTA_ERRORS = new Set(['daily_quota_exceeded', 'monthly_quota_exceeded']);

export function retryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  const ra = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(ra) && ra >= 0) return Math.min(Math.ceil(ra * 1000) + 250, 60_000);
  return Math.min(1000 * 2 ** (attempt - 1), 30_000);
}

export async function sendOne(payload: object, opts: SendOptions): Promise<SendOutcome> {
  const maxAttempts = opts.maxAttempts ?? 4;
  let lastType = 'unknown_error';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res;
    try {
      res = await opts.fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': opts.idempotencyKey,
        },
        body: JSON.stringify(payload),
      });
    } catch {
      lastType = 'network_error';
      if (attempt < maxAttempts) await opts.sleep(retryDelayMs(attempt, null));
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string; name?: string };
    if (res.status >= 200 && res.status < 300) return { ok: true, id: body.id ?? null, attempts: attempt };

    const name = typeof body.name === 'string' && /^[a-z_]{1,64}$/.test(body.name) ? body.name : 'error';
    lastType = `http_${res.status}_${name}`;
    if (QUOTA_ERRORS.has(name)) return { ok: false, errorType: lastType, attempts: attempt, abort: true };
    if (res.status === 401 || res.status === 403) return { ok: false, errorType: lastType, attempts: attempt, abort: true };
    const retryable = RETRYABLE_STATUS.has(res.status) || res.status === 429 || name === 'concurrent_idempotent_requests';
    if (!retryable) return { ok: false, errorType: lastType, attempts: attempt, abort: false };
    if (attempt < maxAttempts) await opts.sleep(retryDelayMs(attempt, res.headers.get('retry-after')));
  }
  return { ok: false, errorType: lastType, attempts: maxAttempts, abort: false };
}

// ── Campaign run (send log + rate limit) ────────────────────────────────────────

export interface LogEntry {
  status: 'sent' | 'failed';
  attempts: number;
  resendId?: string | null;
  errorType?: string;
  updatedAt: string;
}
export interface SendLog {
  campaign: string;
  salt: string;
  createdAt: string;
  entries: Record<string, LogEntry>;
}

export function newSendLog(now: Date = new Date()): SendLog {
  return { campaign: CAMPAIGN_ID, salt: newSalt(), createdAt: now.toISOString(), entries: {} };
}

/** Recipients that still need the email (anything not already logged as sent). */
export function pendingRecipients(recipients: Recipient[], log: SendLog): Recipient[] {
  return recipients.filter((r) => log.entries[recipientHash(log.salt, r.email)]?.status !== 'sent');
}

export interface RunDeps {
  apiKey: string;
  from: string;
  config: EmailConfig;
  fetchFn: FetchLike;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  saveLog: (log: SendLog) => void;
  log: (line: string) => void;
  minIntervalMs?: number;
}

export interface RunSummary {
  sent: number;
  failed: number;
  skippedAlreadySent: number;
  notAttempted: number;
  aborted: boolean;
  errorTypes: Record<string, number>;
}

export async function runCampaign(recipients: Recipient[], sendLog: SendLog, deps: RunDeps): Promise<RunSummary> {
  const minInterval = deps.minIntervalMs ?? 500;
  const pending = pendingRecipients(recipients, sendLog);
  const summary: RunSummary = {
    sent: 0,
    failed: 0,
    skippedAlreadySent: recipients.length - pending.length,
    notAttempted: 0,
    aborted: false,
    errorTypes: {},
  };
  let lastStart = -Infinity;
  for (let i = 0; i < pending.length; i++) {
    const r = pending[i];
    const wait = lastStart + minInterval - deps.now();
    if (wait > 0) await deps.sleep(wait);
    lastStart = deps.now();

    const hash = recipientHash(sendLog.salt, r.email);
    let outcome: SendOutcome;
    try {
      const payload = buildPayload(deps.from, r.email, renderEmail(r.firstName, deps.config));
      outcome = await sendOne(payload, {
        apiKey: deps.apiKey,
        idempotencyKey: `${CAMPAIGN_ID}/${hash.slice(0, 48)}`,
        fetchFn: deps.fetchFn,
        sleep: deps.sleep,
      });
    } catch (err) {
      const t = err instanceof Error && /^[a-z_]+$/.test(err.message) ? err.message : 'internal_error';
      outcome = { ok: false, errorType: t, attempts: 0, abort: false };
    }

    const updatedAt = new Date(deps.now()).toISOString();
    if (outcome.ok) {
      sendLog.entries[hash] = { status: 'sent', attempts: outcome.attempts, resendId: outcome.id, updatedAt };
      summary.sent++;
    } else {
      sendLog.entries[hash] = { status: 'failed', attempts: outcome.attempts, errorType: outcome.errorType, updatedAt };
      summary.failed++;
      summary.errorTypes[outcome.errorType] = (summary.errorTypes[outcome.errorType] ?? 0) + 1;
    }
    deps.saveLog(sendLog);
    deps.log(`[${i + 1}/${pending.length}] ${outcome.ok ? 'sent' : `failed (${outcome.errorType})`}`);

    if (!outcome.ok && outcome.abort) {
      summary.aborted = true;
      summary.notAttempted = pending.length - i - 1;
      deps.log(`Stopping: ${outcome.errorType}. Fix the cause, then re-run with --resume.`);
      break;
    }
  }
  return summary;
}
