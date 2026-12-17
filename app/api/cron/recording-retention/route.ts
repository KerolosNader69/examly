import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { isCronAuthorized } from '@/lib/cronAuth';
import { deleteSessionRecordings } from '@/lib/recordingDeletion';
import {
  RETENTION_BATCH_SIZE,
  RETENTION_MAX_BATCHES_PER_RUN,
  RETENTION_TIME_BUDGET_MS,
  isRetentionDryRun,
  retentionCutoffIso,
} from '@/lib/recordingRetention';
import { RECORDING_RETENTION_DAYS } from '@/lib/consent';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const noStore = { 'Cache-Control': 'no-store' };

/**
 * GET /api/cron/recording-retention   (Vercel Cron, daily; see vercel.json)
 *
 * Deletes the recording FILES of sessions that started more than RECORDING_RETENTION_DAYS
 * ago, via the Storage API, and marks each row (lib/recordingDeletion.ts).
 *
 * Scope: only sessions with recorded consent (consent_at set, i.e. joined through the
 * consent notice). Sessions from before the notice existed are never touched by this job.
 * Only paths inside the session's own `recordings/<session id>` folder (or its legacy
 * `recordings/<session id>-<ts>.<ext>` file) are ever removed (lib/recordingRetention.ts).
 *
 * Safety:
 *  - Requires `Authorization: Bearer <CRON_SECRET>` (fails closed without CRON_SECRET).
 *  - Dry run unless RECORDING_RETENTION_DRY_RUN=false: counts what it WOULD delete.
 *  - Idempotent: already-marked rows are skipped; a failed Storage call marks nothing.
 *  - Logs counts only (no names, ids, paths or transcripts).
 *  - Batches of RETENTION_BATCH_SIZE, walked oldest-first with a started_at cursor (so a dry
 *    run or failed rows never make it loop on the same rows), until RETENTION_TIME_BUDGET_MS or
 *    RETENTION_MAX_BATCHES_PER_RUN; the rest is picked up the next day.
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const dryRun = isRetentionDryRun(process.env);
  const startedAt = Date.now();
  const cutoff = retentionCutoffIso(startedAt);

  let eligible = 0;
  let sessions = 0;
  let files = 0;
  let failed = 0;
  let batches = 0;
  let cursor: string | null = null;
  let moreRemaining = false;

  while (true) {
    let query = supabaseAdmin
      .from('student_sessions')
      .select('id, recording_url, question_results, started_at')
      .is('recording_deleted_at', null)
      .not('consent_at', 'is', null)
      .lt('started_at', cutoff);
    if (cursor) query = query.gt('started_at', cursor);
    const { data: rows, error } = await query.order('started_at', { ascending: true }).limit(RETENTION_BATCH_SIZE);

    if (error) {
      console.error('[recording-retention] query failed:', error.code ?? 'unknown');
      if (batches === 0) return NextResponse.json({ error: 'Query failed' }, { status: 500, headers: noStore });
      moreRemaining = true; // report what was done so far
      break;
    }

    batches += 1;
    const list = rows ?? [];
    eligible += list.length;
    for (const row of list) {
      const outcome = await deleteSessionRecordings(row, 'retention', { dryRun });
      if (!outcome.ok) {
        failed += 1;
        continue;
      }
      sessions += 1;
      files += outcome.files;
    }

    if (list.length < RETENTION_BATCH_SIZE) break; // nothing older is left
    cursor = list[list.length - 1].started_at as string;
    if (batches >= RETENTION_MAX_BATCHES_PER_RUN || Date.now() - startedAt >= RETENTION_TIME_BUDGET_MS) {
      moreRemaining = true;
      break;
    }
  }

  const summary = {
    dryRun,
    retentionDays: RECORDING_RETENTION_DAYS,
    eligibleSessions: eligible,
    [dryRun ? 'wouldDeleteSessions' : 'deletedSessions']: sessions,
    [dryRun ? 'wouldDeleteFiles' : 'deletedFiles']: files,
    failedSessions: failed,
    batches,
    moreRemaining,
  };
  console.info('[recording-retention]', JSON.stringify(summary));
  return NextResponse.json(summary, { headers: noStore });
}
