/**
 * SINGLE SOURCE OF TRUTH for Examly plans, prices and limits.
 *
 * Every plan name, price, session allowance or feature flag shown anywhere
 * (pricing page, landing page, billing page, admin dashboards, Telegram bot
 * gate) must be read from here. Do not hardcode prices or limits elsewhere.
 *
 * NOTE: limits below are what we ADVERTISE. Only `telegramBot` is enforced
 * by the backend today (see lib/telegram/bot.ts). Session quotas and the MCQ
 * student cap are NOT enforced yet - see proposals/ENFORCEMENT_TODO.md.
 *
 * Keep this file dependency-free and use erasable TypeScript only (no enums),
 * because the node test runner imports it directly with type stripping.
 */

export const PLAN_IDS = ['free', 'basic', 'pro', 'enterprise'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/** Values allowed in teachers.status. */
export const TEACHER_STATUSES = ['invited', 'active', 'suspended'] as const;
export type TeacherStatus = (typeof TEACHER_STATUSES)[number];

export type Currency = 'USD';
export const CURRENCY: Currency = 'USD';

export type Lang = 'en' | 'ar';
export interface Localized {
  en: string;
  ar: string;
}

/** How the included AI sessions are counted. */
export type SessionPeriod = 'one-time' | 'monthly' | 'custom';

export interface PlanFeatures {
  /** Telegram bot (PDF -> MCQ exam). The only plan feature enforced in the backend today. */
  telegramBot: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: Localized;
  tagline: Localized;
  /** Monthly price in `currency`; 0 for free; null = custom pricing (contact sales). */
  priceMonthly: number | null;
  currency: Currency;
  /** Included AI oral sessions; null = negotiated per contract. */
  includedAiSessions: number | null;
  sessionPeriod: SessionPeriod;
  /** Max students for MCQ exams; null = unlimited. */
  mcqStudentLimit: number | null;
  features: PlanFeatures;
}

export const PLANS: Readonly<Record<PlanId, PlanDefinition>> = {
  free: {
    id: 'free',
    name: { en: 'Free', ar: 'مجاني' },
    tagline: { en: 'Try Examly with a one-time trial', ar: 'جرّب إكسملي بتجربة لمرة واحدة' },
    priceMonthly: 0,
    currency: CURRENCY,
    includedAiSessions: 30,
    sessionPeriod: 'one-time',
    mcqStudentLimit: 100,
    features: { telegramBot: false },
  },
  basic: {
    id: 'basic',
    name: { en: 'Basic', ar: 'أساسي' },
    tagline: { en: 'For individual teachers', ar: 'للمعلمين الأفراد' },
    priceMonthly: 15,
    currency: CURRENCY,
    includedAiSessions: 100,
    sessionPeriod: 'monthly',
    mcqStudentLimit: null,
    features: { telegramBot: false },
  },
  pro: {
    id: 'pro',
    name: { en: 'Pro', ar: 'احترافي' },
    tagline: { en: 'For teachers running frequent oral exams', ar: 'للمعلمين الذين يُجرون امتحانات شفهية بكثرة' },
    priceMonthly: 45,
    currency: CURRENCY,
    includedAiSessions: 300,
    sessionPeriod: 'monthly',
    mcqStudentLimit: null,
    features: { telegramBot: true },
  },
  enterprise: {
    id: 'enterprise',
    name: { en: 'Enterprise / Institutions', ar: 'المؤسسات' },
    tagline: { en: 'For schools and universities', ar: 'للمدارس والجامعات' },
    priceMonthly: null,
    currency: CURRENCY,
    includedAiSessions: null,
    sessionPeriod: 'custom',
    mcqStudentLimit: null,
    // Assumption (see handover questions): institutions get everything Pro has.
    features: { telegramBot: true },
  },
};

/** Price of one AI oral session beyond the plan's included allowance. */
export const EXTRA_SESSION_PRICE = 0.18;

/** Enterprise volume pricing range per AI session (indicative, negotiated by sales). */
export const ENTERPRISE_SESSION_PRICE_RANGE = { min: 0.12, max: 0.15 } as const;

/**
 * Internal planning estimate of OUR cost per completed AI oral session
 * (speech-to-text + AI grading). Base case ~$0.03, worst case ~$0.13; 0.05 is
 * the planning figure. It is an estimate for admin dashboards only, NOT billing
 * data, and is never shown to teachers.
 */
export const AI_COST_PER_SESSION_ESTIMATE = 0.05;

export const SESSION_DEFINITION: Localized = {
  en: 'An AI oral session is one student attempt at an audio, video or AI-graded exam. MCQ attempts are not counted.',
  ar: 'جلسة الشفهي بالذكاء الاصطناعي = محاولة واحدة من طالب في امتحان صوتي أو فيديو أو مُصحَّح بالذكاء الاصطناعي. محاولات الاختيار من متعدد (MCQ) لا تُحتسب.',
};

export const PLAN_FALLBACK: PlanId = 'free';

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value);
}

export function isTeacherStatus(value: unknown): value is TeacherStatus {
  return typeof value === 'string' && (TEACHER_STATUSES as readonly string[]).includes(value);
}

/**
 * Read a plan id from a DB/free-text value. Case-insensitive; unknown or
 * missing values fall back to `free` (never grants paid features).
 */
export function normalizePlan(value: unknown): PlanId {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return isPlanId(v) ? v : PLAN_FALLBACK;
}

export function getPlan(id: PlanId): PlanDefinition {
  return PLANS[id];
}

export function planHasFeature(id: PlanId, feature: keyof PlanFeatures): boolean {
  return PLANS[id].features[feature];
}

export function formatMoney(amount: number, currency: Currency = CURRENCY, maxFractionDigits = 2): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: maxFractionDigits,
  }).format(amount);
}

/** "$45" | "$0" | "Custom" - price only, without the period. */
export function formatPlanPrice(id: PlanId, lang: Lang = 'en'): string {
  const p = PLANS[id];
  if (p.priceMonthly === null) return lang === 'ar' ? 'سعر مخصص' : 'Custom';
  return formatMoney(p.priceMonthly, p.currency);
}

/** Period under the price: "per month" / "one-time trial" / "contact us". */
export function planPricePeriod(id: PlanId, lang: Lang = 'en'): string {
  const p = PLANS[id];
  if (p.priceMonthly === null) return lang === 'ar' ? 'تواصل معنا' : 'contact sales';
  if (p.priceMonthly === 0) return lang === 'ar' ? 'تجربة لمرة واحدة' : 'one-time trial';
  return lang === 'ar' ? 'شهريًا' : 'per month';
}

/** Human readable AI-session allowance, e.g. "100 AI oral sessions / month". */
export function describeIncludedSessions(id: PlanId): string {
  const p = PLANS[id];
  if (p.includedAiSessions === null) return 'AI oral sessions: volume agreed per contract';
  const n = p.includedAiSessions.toLocaleString('en-US');
  return p.sessionPeriod === 'one-time'
    ? `${n} AI oral sessions (one-time trial, not monthly)`
    : `${n} AI oral sessions per month`;
}

export function describeMcqLimit(id: PlanId): string {
  const limit = PLANS[id].mcqStudentLimit;
  return limit === null ? 'Unlimited MCQ exams' : `MCQ exams limited to ${limit.toLocaleString('en-US')} students`;
}

/** Monthly price used for admin MRR estimates; custom/free plans contribute 0. */
export function monthlyPriceForEstimate(id: PlanId): number {
  return PLANS[id].priceMonthly ?? 0;
}

/** Bulleted feature list (English) used by the public pricing cards. */
export function planFeatureList(id: PlanId): string[] {
  const p = PLANS[id];
  const list = [describeIncludedSessions(id), describeMcqLimit(id)];
  if (p.features.telegramBot) list.push('Telegram bot: create MCQ exams from a PDF');
  if (id === 'enterprise') {
    list.push(
      `Volume pricing from ${formatMoney(ENTERPRISE_SESSION_PRICE_RANGE.min)} to ${formatMoney(ENTERPRISE_SESSION_PRICE_RANGE.max)} per AI session`,
    );
  } else if (id !== 'free') {
    list.push(`Extra AI sessions: ${formatMoney(EXTRA_SESSION_PRICE)} each`);
  }
  return list;
}

export function paidPlanIds(): PlanId[] {
  return PLAN_IDS.filter((id) => PLANS[id].priceMonthly !== null && PLANS[id].priceMonthly > 0);
}
