import { getRateLimiter } from '@/lib/rateLimit';
import { telegramLimits } from '@/lib/telegram/config';

/**
 * ONE daily PDF-import budget per teacher, shared by the web importer
 * (/api/exam/generate-from-pdf) and the Telegram bot. Both must use this function: the
 * limiter registry is keyed by name, so they count against the same window and key.
 * Max = PDF_IMPORT_LIMITS.maxPerDayPerTeacher (lib/plans.ts), overridable with
 * TELEGRAM_MAX_PDFS_PER_DAY (kept for compatibility; it now sets the shared budget).
 */
export const PDF_IMPORT_DAILY_LIMITER_NAME = 'pdf-import-teacher-day';

export function pdfImportDailyLimiter() {
  return getRateLimiter({ name: PDF_IMPORT_DAILY_LIMITER_NAME, max: telegramLimits().maxPdfsPerDay, windowMs: 24 * 60 * 60 * 1000 });
}

/** Key used by both callers (the Telegram bot already used `teacher:<id>`). */
export function pdfImportBudgetKey(teacherId: string): string {
  return `teacher:${teacherId}`;
}
