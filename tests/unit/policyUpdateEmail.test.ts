/**
 * Policy-update notification email: config validation, rendering, recipient rules,
 * single-recipient payloads, retry/abort behaviour and "no addresses in logs".
 * Run with: npm run test:unit
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type * as Mod from '../../lib/policyUpdateEmail';

const imp = (p: string) => import(new URL(p, import.meta.url).href);
const m: typeof Mod = await imp('../../lib/policyUpdateEmail.ts');

const ENV = {
  PRIVACY_URL: 'https://examly.site/privacy',
  TERMS_URL: 'https://examly.site/terms',
  PRICING_URL: 'https://examly.site/pricing',
  CONTACT_URL: 'https://examly.site/contact',
  FROM_ADDRESS: 'Examly <noreply@examly.site>',
};
const config = m.loadConfig(ENV);

const EXPECTED_TEXT = `Dear Sam,

We are writing to inform you that Examly has updated its Privacy Policy and Terms, and has revised its plans.

We encourage you to review the updated information on our website:
- Privacy Policy: https://examly.site/privacy
- Terms: https://examly.site/terms
- Plans: https://examly.site/pricing

If you have any questions, please contact us through https://examly.site/contact.

Thank you for using Examly.

Sincerely,
The Examly Team

This is an automated message. Please do not reply to this email.
`;

// ── Config ──────────────────────────────────────────────────────────────────

test('config: every required key missing fails, naming the key but no value', () => {
  for (const key of m.REQUIRED_CONFIG_KEYS) {
    const env: Record<string, string | undefined> = { ...ENV, [key]: undefined };
    assert.throws(() => m.loadConfig(env), (e: Error) => e instanceof m.ConfigError && e.message.includes(key));
    assert.throws(() => m.loadConfig({ ...ENV, [key]: '   ' }), m.ConfigError);
  }
});

test('config: placeholders and non-https links are rejected', () => {
  for (const bad of ['{PRIVACY_URL}', 'http://examly.site/privacy', 'https://example.com/privacy', 'not a url', 'https://examly.site/TODO']) {
    assert.throws(() => m.loadConfig({ ...ENV, PRIVACY_URL: bad }), m.ConfigError, bad);
  }
  assert.throws(() => m.loadConfig({ ...ENV, FROM_ADDRESS: 'Examly <{FROM}>' }), m.ConfigError);
  assert.throws(() => m.loadConfig({ ...ENV, FROM_ADDRESS: 'noreply@example.com' }), m.ConfigError);
  assert.doesNotThrow(() => m.loadConfig({ ...ENV, FROM_ADDRESS: 'noreply@examly.site' }));
});

// ── Rendering ───────────────────────────────────────────────────────────────

test('render: exact wording with name and links filled in, no placeholders left', () => {
  const e = m.renderEmail('Sam', config);
  assert.equal(e.subject, "Updates to Examly's Privacy Policy, Terms and Plans");
  assert.equal(e.text, EXPECTED_TEXT);
  for (const part of [e.text, e.html, e.subject]) {
    assert.doesNotMatch(part, /\{\{|\}\}|\{[A-Z_]+\}|first_name|_URL/);
  }
  for (const url of Object.values(ENV).slice(0, 4)) assert.ok(e.html.includes(`href="${url}"`));
  assert.match(e.html, /Dear Sam,/);
  assert.match(e.html, /dir="ltr"/);
  assert.doesNotMatch(e.html, /dir="rtl"/);
});

test('render: branded HTML is email-client safe', () => {
  const { html } = m.renderEmail('Sam', config);
  // structure: tables + inline styles only
  assert.match(html, /<table role="presentation"/);
  assert.doesNotMatch(html, /<script|<style|<link\b|display:\s*(flex|grid)|javascript:/i);
  // logo: absolute https URL with size and alt text, on the brand band
  assert.match(html, new RegExp(`<img src="${m.LOGO.url}" width="${m.LOGO.width}" height="${m.LOGO.height}" alt="Examly"`));
  assert.equal(m.LOGO.url, 'https://examly.site/assets/logo/examly-email-logo.png');
  assert.ok(html.includes(`bgcolor="${m.BRAND.deepTeal}"`));
  // title, preheader (hidden), three labelled buttons, contact link, sign-off, footer
  assert.ok(html.includes(`<h1 style=`) && html.includes('Updates to Examly&#39;s Privacy Policy, Terms and Plans</h1>'));
  assert.match(html, /<div style="display:none;[^"]*mso-hide:all;">Please review the updated Privacy Policy, Terms and plans on our website\./);
  for (const [label, url] of [['Privacy Policy', ENV.PRIVACY_URL], ['Terms', ENV.TERMS_URL], ['Plans', ENV.PRICING_URL]]) {
    assert.match(html, new RegExp(`<a href="${url}"[^>]*>${label}</a>`));
  }
  assert.match(html, new RegExp(`please contact us through <a href="${ENV.CONTACT_URL}"[^>]*>${ENV.CONTACT_URL}</a>\\.`));
  assert.match(html, /The Examly Team/);
  assert.match(html, /This is an automated message\. Please do not reply to this email\./);
  assert.match(html, /<a href="https:\/\/examly\.site"[^>]*>examly\.site<\/a>/);
  assert.doesNotMatch(html, /click here/i);
  // body text is at least 16px; only the footer is smaller
  const sizes = [...html.matchAll(/font-size:(\d+)px/g)].map((x) => Number(x[1]));
  assert.ok(sizes.filter((s) => s < 16).every((s) => s === 13 || s === 4 || s === 1));
});

test('render: plain-text version is unchanged and has no HTML', () => {
  const e = m.renderEmail('Sam', config);
  assert.equal(e.text, EXPECTED_TEXT);
  assert.doesNotMatch(e.text, /<[a-z/]/i);
});

test('render: missing name uses "Dear Teacher,"', () => {
  const e = m.renderEmail(null, config);
  assert.ok(e.text.startsWith('Dear Teacher,\n'));
  assert.match(e.html, /Dear Teacher,/);
});

test('render: name is HTML-escaped', () => {
  const e = m.renderEmail('<b>x', config);
  assert.ok(e.html.includes('Dear &lt;b&gt;x,'));
  assert.ok(!e.html.includes('<b>x'));
});

test('firstNameFrom: first word, fallback for empty or email-like names', () => {
  assert.equal(m.firstNameFrom('Mona Ahmed Ali'), 'Mona');
  assert.equal(m.firstNameFrom('  Sara  '), 'Sara');
  assert.equal(m.firstNameFrom('محمد علي'), 'محمد');
  assert.equal(m.firstNameFrom(''), null);
  assert.equal(m.firstNameFrom(null), null);
  assert.equal(m.firstNameFrom('someone@mail.test'), null);
  assert.equal(m.firstNameFrom('123 456'), null);
});

// ── Payload ─────────────────────────────────────────────────────────────────

test('payload: exactly one recipient, no cc/bcc/reply_to', () => {
  const p = m.buildPayload(ENV.FROM_ADDRESS, 'a.person@mail.test', m.renderEmail('Sam', config));
  assert.deepEqual(Object.keys(p).sort(), ['from', 'html', 'subject', 'text', 'to']);
  assert.deepEqual(p.to, ['a.person@mail.test']);
  assert.throws(() => m.buildPayload(ENV.FROM_ADDRESS, 'a@mail.test, b@mail.test', m.renderEmail('Sam', config)));
  assert.throws(() => m.buildPayload(ENV.FROM_ADDRESS, 'not-an-address', m.renderEmail('Sam', config)));
});

// ── Recipient selection ─────────────────────────────────────────────────────

test('selectRecipients: applies the agreed exclusion rule', () => {
  const ok = { email_confirmed_at: '2026-01-01T00:00:00Z' };
  const teachers = [
    { id: '1', name: 'Mona Ali', email: 'mona@mail.test', subdomain: 'mona', status: 'active' },
    { id: '2', name: 'Omar', email: 'MONA@mail.test', subdomain: 'omar', status: 'active' }, // duplicate
    { id: '3', name: 'Test Teacher', email: 'x@mail.test', subdomain: 'x', status: 'active' }, // test name
    { id: '4', name: 'Real', email: 'demo1@mail.test', subdomain: 'r', status: 'active' }, // test email
    { id: '5', name: 'Real', email: 'r5@mail.test', subdomain: 'mydemo', status: 'active' }, // test subdomain
    { id: '6', name: 'Unconf', email: 'u@mail.test', subdomain: 'u', status: 'active' },
    { id: '7', name: 'Sus', email: 's@mail.test', subdomain: 's', status: 'suspended' },
    { id: '8', name: 'Ban', email: 'b@mail.test', subdomain: 'b', status: 'active' },
    { id: '9', name: '', email: 'n@mail.test', subdomain: 'n', status: 'active' },
    { id: '10', name: 'Ghost', email: 'g@mail.test', subdomain: 'g', status: 'active' }, // no auth user
  ];
  const auth = new Map<string, Mod.AuthInfo>([
    ['1', ok], ['2', ok], ['3', ok], ['4', ok], ['5', ok],
    ['6', { email_confirmed_at: null }],
    ['7', ok],
    ['8', { ...ok, banned_until: '2999-01-01T00:00:00Z' }],
    ['9', ok],
  ]);
  const { recipients, excluded } = m.selectRecipients(teachers, auth, new Date('2026-12-17'));
  assert.deepEqual(recipients, [
    { email: 'mona@mail.test', firstName: 'Mona' },
    { email: 'n@mail.test', firstName: null },
  ]);
  assert.deepEqual(excluded, {
    not_active: 1, no_auth_user: 1, email_unconfirmed: 1, banned_or_deleted: 1,
    test_or_demo: 3, invalid_email: 0, duplicate: 1,
  });
});

test('maskEmail and recipientHash never expose the address', () => {
  assert.equal(m.maskEmail('jane.doe@mailhost.com'), 'j***@m***.com');
  const salt = m.newSalt();
  const h = m.recipientHash(salt, ' Someone@Mail.test ');
  assert.equal(h, m.recipientHash(salt, 'someone@mail.test'));
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.notEqual(h, m.recipientHash(m.newSalt(), 'someone@mail.test'));
  assert.equal(m.redactEmails('bad to: a.b@c.de here'), 'bad to: [redacted] here');
});

// ── Sending ─────────────────────────────────────────────────────────────────

type Resp = { status: number; body: object; headers?: Record<string, string> };
function fakeFetch(responses: Array<Resp | 'network'>) {
  const calls: Array<{ body: Record<string, unknown>; headers: Record<string, string> }> = [];
  const fn = async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    calls.push({ body: JSON.parse(init.body), headers: init.headers });
    const r = responses.shift() ?? { status: 200, body: { id: 'em_default' } };
    if (r === 'network') throw new Error('ECONNRESET a@b.test');
    return {
      status: r.status,
      headers: { get: (k: string) => r.headers?.[k.toLowerCase()] ?? null },
      json: async () => r.body,
    };
  };
  return { fn, calls };
}
const noSleep = async () => {};

test('sendOne: retries temporary errors, then succeeds', async () => {
  const f = fakeFetch(['network', { status: 503, body: {} }, { status: 429, body: { name: 'rate_limit_exceeded' }, headers: { 'retry-after': '1' } }, { status: 200, body: { id: 'em_1' } }]);
  const out = await m.sendOne({}, { apiKey: 'k', idempotencyKey: 'i', fetchFn: f.fn, sleep: noSleep });
  assert.deepEqual(out, { ok: true, id: 'em_1', attempts: 4 });
  assert.ok(f.calls.every((c) => c.headers['Idempotency-Key'] === 'i'));
});

test('sendOne: quota and auth errors abort; validation errors do not retry', async () => {
  const q = await m.sendOne({}, { apiKey: 'k', idempotencyKey: 'i', fetchFn: fakeFetch([{ status: 429, body: { name: 'daily_quota_exceeded' } }]).fn, sleep: noSleep });
  assert.deepEqual(q, { ok: false, errorType: 'http_429_daily_quota_exceeded', attempts: 1, abort: true });
  const a = await m.sendOne({}, { apiKey: 'k', idempotencyKey: 'i', fetchFn: fakeFetch([{ status: 401, body: { name: 'invalid_api_key' } }]).fn, sleep: noSleep });
  assert.equal(a.ok === false && a.abort, true);
  const f = fakeFetch([{ status: 422, body: { name: 'validation_error', message: 'bad x@y.test' } }]);
  const v = await m.sendOne({}, { apiKey: 'k', idempotencyKey: 'i', fetchFn: f.fn, sleep: noSleep });
  assert.deepEqual(v, { ok: false, errorType: 'http_422_validation_error', attempts: 1, abort: false });
  assert.equal(f.calls.length, 1);
});

function deps(fetchFn: ReturnType<typeof fakeFetch>['fn'], lines: string[], saved: string[]) {
  let t = 0;
  return {
    apiKey: 're_secret_key_value',
    from: ENV.FROM_ADDRESS,
    config,
    fetchFn,
    sleep: async (ms: number) => { t += ms; },
    now: () => t,
    saveLog: (l: Mod.SendLog) => { saved.push(JSON.stringify(l)); },
    log: (s: string) => { lines.push(s); },
  };
}

test('runCampaign: one email each, continues after failure, logs contain no addresses or key', async () => {
  const recipients = [
    { email: 'alice.one@mail.test', firstName: 'Alice' },
    { email: 'bob.two@mail.test', firstName: null },
    { email: 'carol.three@mail.test', firstName: 'Carol' },
  ];
  const f = fakeFetch([{ status: 200, body: { id: 'em_a' } }, { status: 422, body: { name: 'validation_error', message: 'bob.two@mail.test invalid' } }, { status: 200, body: { id: 'em_c' } }]);
  const lines: string[] = [];
  const saved: string[] = [];
  const log = m.newSendLog();
  const s = await m.runCampaign(recipients, log, deps(f.fn, lines, saved));

  assert.equal(s.sent, 2);
  assert.equal(s.failed, 1);
  assert.deepEqual(s.errorTypes, { http_422_validation_error: 1 });
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls.map((c) => c.body.to), [['alice.one@mail.test'], ['bob.two@mail.test'], ['carol.three@mail.test']]);
  for (const c of f.calls) {
    assert.equal('cc' in c.body || 'bcc' in c.body || 'reply_to' in c.body || 'replyTo' in c.body, false);
  }
  assert.match(String(f.calls[1].body.text), /^Dear Teacher,/);

  const everything = [...lines, ...saved, JSON.stringify(s)].join('\n');
  assert.doesNotMatch(everything, /@/);
  assert.doesNotMatch(everything, /alice|bob|carol|re_secret_key_value/i);
});

test('runCampaign: idempotent — a second run with the same log sends only what is not sent', async () => {
  const recipients = [
    { email: 'alice.one@mail.test', firstName: 'Alice' },
    { email: 'bob.two@mail.test', firstName: 'Bob' },
  ];
  const log = m.newSendLog();
  await m.runCampaign(recipients, log, deps(fakeFetch([{ status: 200, body: { id: 'a' } }, { status: 503, body: {} }, { status: 503, body: {} }, { status: 503, body: {} }, { status: 503, body: {} }]).fn, [], []));
  assert.equal(m.pendingRecipients(recipients, log).length, 1);

  const f2 = fakeFetch([{ status: 200, body: { id: 'b' } }]);
  const s2 = await m.runCampaign(recipients, log, deps(f2.fn, [], []));
  assert.equal(f2.calls.length, 1);
  assert.deepEqual(f2.calls[0].body.to, ['bob.two@mail.test']);
  assert.equal(s2.skippedAlreadySent, 1);
  assert.equal(m.pendingRecipients(recipients, log).length, 0);

  const f3 = fakeFetch([]);
  const s3 = await m.runCampaign(recipients, log, deps(f3.fn, [], []));
  assert.equal(f3.calls.length, 0);
  assert.equal(s3.sent, 0);
});

test('runCampaign: quota error stops the run and leaves the rest pending', async () => {
  const recipients = [1, 2, 3].map((i) => ({ email: `t${i}@mail.test`, firstName: 'X' }));
  const log = m.newSendLog();
  const lines: string[] = [];
  const s = await m.runCampaign(recipients, log, deps(fakeFetch([{ status: 200, body: { id: 'a' } }, { status: 429, body: { name: 'monthly_quota_exceeded' } }]).fn, lines, []));
  assert.equal(s.aborted, true);
  assert.equal(s.sent, 1);
  assert.equal(s.notAttempted, 1);
  assert.equal(m.pendingRecipients(recipients, log).length, 2);
});

test('runCampaign: rate limit keeps at least minIntervalMs between sends', async () => {
  const recipients = [1, 2, 3, 4].map((i) => ({ email: `t${i}@mail.test`, firstName: 'X' }));
  const starts: number[] = [];
  let t = 0;
  const f = fakeFetch([]);
  const d = {
    ...deps(async (u, i) => { starts.push(t); return f.fn(u, i); }, [], []),
    sleep: async (ms: number) => { t += ms; },
    now: () => t,
    minIntervalMs: 500,
  };
  await m.runCampaign(recipients, m.newSendLog(), d);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 500);
});
