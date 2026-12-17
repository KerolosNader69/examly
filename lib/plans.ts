/**
 * SINGLE SOURCE OF TRUTH for Examly plans, quotas, feature gates and session caps.
 *
 * Every plan name, price, session quota, feature flag or cap used anywhere (pricing page,
 * landing page, billing page, dashboard usage meter, admin dashboards, /api/exam/join,
 * /api/exam/transcribe, /api/exam/evaluate, /api/exam/submit, PDF import, class insights,
 * Telegram bot) is read from here. Change a value here and every caller follows.
 *
 * A "session" = one student taking one exam attempt (the unit that costs us money:
 * Deepgram transcription + Gemini grading). A retake counts as a new session.
 * Only recorded, AI-graded exams (audio / video / audio_video) use quota. MCQ and essay
 * attempts make no AI call and are not counted.
 *
 * Schools and universities ("Contact sales") are NOT a priced plan. Accounts that an admin
 * puts on the `enterprise` plan have no session quota (the quota check is skipped); the
 * session caps (SESSION_CAPS) still apply to them like to everyone else.
 *
 * Keep this file dependency-free and use erasable TypeScript only (no enums), because the
 * node test runner imports it directly with type stripping.
 */

// ─── Plans ──────────────────────────────────────────────────────────────────

export const PLAN_IDS = ['free', 'starter', 'pro', 'business', 'enterprise'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/** Self-serve teacher plans, in the order shown on the pricing page. */
export const TEACHER_PLAN_IDS = ['free', 'starter', 'pro', 'business'] as const satisfies readonly PlanId[];

/** Schools and universities: set by an admin only, no session quota, never shown with a price. */
export const INSTITUTION_PLAN_ID: PlanId = 'enterprise';

/** Values allowed in teachers.status. */
export const TEACHER_STATUSES = ['invited', 'active', 'suspended'] as const;
export type TeacherStatus = (typeof TEACHER_STATUSES)[number];

export type Currency = 'EGP';
export const CURRENCY: Currency = 'EGP';

export type Lang = 'en' | 'ar';
export interface Localized {
  en: string;
  ar: string;
}

/** Features that are really gated per plan in the backend. */
export interface PlanFeatures {
  /** Web "import questions from a PDF/DOCX" (/api/exam/generate-from-pdf). */
  webPdfImport: boolean;
  /** AI class insights (/api/exam/generate-insights). Already generated insights stay visible. */
  classInsights: boolean;
  /** Telegram bot (PDF -> MCQ exam). */
  telegramBot: boolean;
}
export type PlanFeature = keyof PlanFeatures;

export interface PlanDefinition {
  id: PlanId;
  name: Localized;
  /** Monthly price in EGP; 0 = free; null = not sold online (institutions, contact sales). */
  priceMonthlyEgp: number | null;
  /** Approximate USD equivalent of the price (admin estimates only); null = not priced. */
  approxUsdMonthly: number | null;
  /** Sessions per quota period; null = no quota (institutions). */
  sessionQuota: number | null;
  features: PlanFeatures;
}

export const PLANS: Readonly<Record<PlanId, PlanDefinition>> = {
  free: {
    id: 'free',
    name: { en: 'Free', ar: 'مجاني' },
    priceMonthlyEgp: 0,
    approxUsdMonthly: 0,
    sessionQuota: 15,
    features: { webPdfImport: false, classInsights: false, telegramBot: false },
  },
  starter: {
    id: 'starter',
    name: { en: 'Starter', ar: 'المبتدئ' },
    priceMonthlyEgp: 1_000,
    approxUsdMonthly: 19,
    sessionQuota: 120,
    features: { webPdfImport: true, classInsights: false, telegramBot: false },
  },
  pro: {
    id: 'pro',
    name: { en: 'Pro', ar: 'احترافي' },
    priceMonthlyEgp: 2_700,
    approxUsdMonthly: 49,
    sessionQuota: 350,
    features: { webPdfImport: true, classInsights: true, telegramBot: true },
  },
  business: {
    id: 'business',
    name: { en: 'Business', ar: 'الأعمال' },
    priceMonthlyEgp: 8_000,
    approxUsdMonthly: 149,
    sessionQuota: 1_000,
    features: { webPdfImport: true, classInsights: true, telegramBot: true },
  },
  enterprise: {
    id: 'enterprise',
    name: { en: 'Schools & Universities', ar: 'المدارس والجامعات' },
    priceMonthlyEgp: null,
    approxUsdMonthly: null,
    sessionQuota: null,
    features: { webPdfImport: true, classInsights: true, telegramBot: true },
  },
};

/** Old plan ids still accepted when reading the database. */
const PLAN_ALIASES: Readonly<Record<string, PlanId>> = { basic: 'starter' };

export const PLAN_FALLBACK: PlanId = 'free';

// ─── Quota period ───────────────────────────────────────────────────────────

/**
 * Free quota mode: 'monthly' = FREE plan quota resets every calendar month (default);
 * 'lifetime' = the FREE quota is a one-time trial that never resets.
 * Paid plans are always monthly. Override with env FREE_QUOTA_MODE=lifetime.
 */
export type FreeQuotaMode = 'monthly' | 'lifetime';
export const DEFAULT_FREE_QUOTA_MODE: FreeQuotaMode = 'monthly';

export function getFreeQuotaMode(raw: string | undefined | null = process.env.FREE_QUOTA_MODE): FreeQuotaMode {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'lifetime' || v === 'monthly' ? v : DEFAULT_FREE_QUOTA_MODE;
}

/** Monthly quotas reset at 00:00 on the 1st, in this time zone. Must match the SQL (proposals/003). */
export const QUOTA_TIME_ZONE = 'Africa/Cairo';

/** The teacher is warned once usage reaches this share of the quota. */
export const USAGE_WARNING_RATIO = 0.8;

// ─── Session caps (apply to EVERY account, institutions included) ──────────

export const SESSION_CAPS = {
  /**
   * Questions per variant of a recorded (AI-graded) exam. Typical session = 5 answers, so 10
   * bounds one session at ~2x the typical cost. Exams over the cap refuse new sessions until
   * the teacher edits them. MCQ and essay exams make no AI call and are not capped.
   */
  maxQuestionsPerAiExam: 10,
  /** Longest spoken answer (seconds). Longer stored limits are clamped to this when served. */
  maxAnswerSeconds: 90,
  /** Slack on top of maxAnswerSeconds for stop/upload latency before audio is rejected. */
  answerUploadGraceSeconds: 10,
  /**
   * Decoded audio accepted by /api/exam/transcribe, checked BEFORE Deepgram is called.
   * 100 s at 128 kbps (Safari AAC, the highest bitrate a browser picks) is ~1.6 MB; the
   * requested 32 kbps Opus is ~0.4 MB. 2 MB leaves headroom without paying for long audio.
   */
  maxTranscribeAudioBytes: 2 * 1024 * 1024,
  /**
   * Gemini output tokens per grading call (includes the model's thinking tokens). The cost
   * analysis measured ~500 typical and ~2,000 worst case; 2048 bounds the worst case without
   * truncating normal replies. A truncated reply ends as pending_review (teacher grades).
   */
  gradingMaxOutputTokens: 2048,
  /** Legacy combined recording (audioBase64) in /api/exam/submit. Larger files are not stored. */
  maxLegacyRecordingBytes: 20 * 1024 * 1024,
} as const;

/** Web and Telegram PDF imports (one shared daily budget per teacher). */
export const PDF_IMPORT_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxPages: 30,
  /** Shared by the web importer and the Telegram bot. */
  maxPerDayPerTeacher: 5,
} as const;

// ─── Cost estimate (admin only) ─────────────────────────────────────────────

/**
 * PLANNING ESTIMATE of OUR cost per AI session (Deepgram + Gemini), in USD. Typical session
 * (5 answers x 45 s) ~= $0.049; worst case with the caps above is higher. Used by admin
 * dashboards only, always labelled as an estimate, never shown to teachers.
 */
export const AI_COST_PER_SESSION_ESTIMATE_USD = 0.05;

// ─── Messages (English + Arabic) ────────────────────────────────────────────

export const MESSAGES = {
  sessionDefinition: {
    en: 'A session = one student taking one exam. Retaking an exam counts as a new session.',
    ar: 'الجلسة = طالب واحد يؤدي امتحانًا واحدًا. إعادة الامتحان تُحتسب جلسة جديدة.',
  },
  /** Students never see plan or billing details. */
  studentExamUnavailable: {
    en: 'This exam is temporarily unavailable. Please contact your teacher.',
    ar: 'هذا الامتحان غير متاح مؤقتًا. يُرجى التواصل مع معلمك.',
  },
  teacherQuotaReached: {
    en: 'You have used all the sessions in your plan. New students cannot start exams until your quota resets or you upgrade.',
    ar: 'لقد استخدمت كل الجلسات المتاحة في خطتك. لن يتمكن طلاب جدد من بدء الامتحانات حتى تتجدد الحصة أو تقوم بالترقية.',
  },
  teacherQuotaWarning: {
    en: 'You have used 80% or more of the sessions in your plan.',
    ar: 'لقد استخدمت 80% أو أكثر من الجلسات المتاحة في خطتك.',
  },
  upgradeCta: { en: 'Contact us to upgrade', ar: 'تواصل معنا للترقية' },
  teacherTooManyQuestions: {
    en: `Recorded exams can have at most ${SESSION_CAPS.maxQuestionsPerAiExam} questions per model. Students cannot start this exam until you remove questions.`,
    ar: `يمكن أن يحتوي الامتحان المسجَّل على ${SESSION_CAPS.maxQuestionsPerAiExam} أسئلة كحد أقصى لكل نموذج. لن يتمكن الطلاب من بدء هذا الامتحان حتى تحذف بعض الأسئلة.`,
  },
  featureWebPdfImport: {
    en: 'Importing questions from a document is available on paid plans.',
    ar: 'استيراد الأسئلة من ملف متاح في الخطط المدفوعة.',
  },
  featureClassInsights: {
    en: 'Class insights are available on the Pro plan and above.',
    ar: 'تحليلات الفصل متاحة في الخطة الاحترافية وما فوقها.',
  },
  featureTelegramBot: {
    en: 'The Telegram bot is available on the Pro plan and above.',
    ar: 'بوت تيليجرام متاح في الخطة الاحترافية وما فوقها.',
  },
  pdfDailyLimit: {
    en: `You can import up to ${PDF_IMPORT_LIMITS.maxPerDayPerTeacher} documents per day (website and Telegram together). Please try again tomorrow.`,
    ar: `يمكنك استيراد ${PDF_IMPORT_LIMITS.maxPerDayPerTeacher} ملفات كحد أقصى يوميًا (الموقع وتيليجرام معًا). يُرجى المحاولة غدًا.`,
  },
} as const satisfies Record<string, Localized>;

/** "English text / النص العربي" for places without a language switch (API errors, dashboard). */
export function bilingual(m: Localized): string {
  return `${m.en} / ${m.ar}`;
}

/** Where the upgrade path goes (no online payment yet: plans are changed by an admin). */
export const UPGRADE_HREF = '/contact?subject=sales';

// ─── Helpers ────────────────────────────────────────────────────────────────

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value);
}

export function isTeacherStatus(value: unknown): value is TeacherStatus {
  return typeof value === 'string' && (TEACHER_STATUSES as readonly string[]).includes(value);
}

/**
 * Read a plan id from a DB/free-text value. Case-insensitive; old ids are mapped (basic ->
 * starter); unknown or missing values fall back to `free` (never grants paid features).
 */
export function normalizePlan(value: unknown): PlanId {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (isPlanId(v)) return v;
  return PLAN_ALIASES[v] ?? PLAN_FALLBACK;
}

export function getPlan(id: PlanId): PlanDefinition {
  return PLANS[id];
}

export function planHasFeature(id: PlanId, feature: PlanFeature): boolean {
  return PLANS[id].features[feature];
}

export function isInstitutionPlan(id: PlanId): boolean {
  return PLANS[id].sessionQuota === null;
}

/** Quota and how it is counted. `limit: null` = no quota (institutions). */
export function sessionQuotaFor(
  id: PlanId,
  freeMode: FreeQuotaMode = getFreeQuotaMode()
): { limit: number | null; period: 'month' | 'lifetime' } {
  const limit = PLANS[id].sessionQuota;
  return { limit, period: id === 'free' && freeMode === 'lifetime' ? 'lifetime' : 'month' };
}

/** "1,000 EGP" | "0 EGP"; null for plans without a public price. */
export function formatEgp(amount: number): string {
  return `${amount.toLocaleString('en-US')} EGP`;
}

export function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Price label for a plan card: "1,000 EGP", "Free" or "Contact sales". */
export function formatPlanPrice(id: PlanId, lang: Lang = 'en'): string {
  const p = PLANS[id].priceMonthlyEgp;
  if (p === null) return lang === 'ar' ? 'تواصل مع المبيعات' : 'Contact sales';
  if (p === 0) return lang === 'ar' ? 'مجاني' : 'Free';
  return lang === 'ar' ? `${p.toLocaleString('en-US')} جنيه` : formatEgp(p);
}

/** "per month" under the price (Free has no price period). */
export function planPricePeriod(id: PlanId, lang: Lang = 'en'): string {
  const p = PLANS[id].priceMonthlyEgp;
  if (p === null) return lang === 'ar' ? 'سعر مخصص' : 'custom pricing';
  if (p === 0) return lang === 'ar' ? 'بدون دفع' : 'no payment';
  return lang === 'ar' ? 'شهريًا' : 'per month';
}

/** "120 sessions per month" / "15 sessions (one-time trial)" / "No session quota". */
export function describeSessionQuota(id: PlanId, lang: Lang = 'en', freeMode: FreeQuotaMode = getFreeQuotaMode()): string {
  const { limit, period } = sessionQuotaFor(id, freeMode);
  if (limit === null) return lang === 'ar' ? 'بدون حد للجلسات' : 'No session quota';
  const n = limit.toLocaleString('en-US');
  if (period === 'lifetime') return lang === 'ar' ? `${n} جلسة (تجربة لمرة واحدة)` : `${n} sessions (one-time trial)`;
  return lang === 'ar' ? `${n} جلسة شهريًا` : `${n} sessions per month`;
}

const FEATURE_LABELS: Record<PlanFeature, Localized> = {
  webPdfImport: { en: 'Import questions from a PDF or Word file', ar: 'استيراد الأسئلة من ملف PDF أو Word' },
  classInsights: { en: 'AI class insights', ar: 'تحليلات الفصل بالذكاء الاصطناعي' },
  telegramBot: { en: 'Telegram bot: create MCQ exams from a PDF', ar: 'بوت تيليجرام: إنشاء امتحانات اختيار من متعدد من ملف PDF' },
};

/** Card bullets: the session quota, then only the gated features this plan includes. */
export function planFeatureList(id: PlanId, lang: Lang = 'en', freeMode: FreeQuotaMode = getFreeQuotaMode()): string[] {
  const list = [describeSessionQuota(id, lang, freeMode)];
  for (const f of Object.keys(FEATURE_LABELS) as PlanFeature[]) {
    if (PLANS[id].features[f]) list.push(FEATURE_LABELS[f][lang]);
  }
  return list;
}

/** Monthly price used for admin MRR estimates; free and institution plans contribute 0. */
export function monthlyPriceEgpForEstimate(id: PlanId): number {
  return PLANS[id].priceMonthlyEgp ?? 0;
}
export function monthlyPriceUsdForEstimate(id: PlanId): number {
  return PLANS[id].approxUsdMonthly ?? 0;
}
