import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { answeredQuestionIds, checkJoinWindow, isUuid, toStudentQuestions } from '@/lib/examPublic';
import { EXAM_END_GRACE_MS, SESSION_MAX_AGE_MS, generateSessionToken, verifySessionToken } from '@/lib/examSession';
import { getRateLimiter, tooManyRequests } from '@/lib/rateLimit';
import { getTrustedClientIp } from '@/lib/clientIp';
import { normalizeExamLanguage } from '@/lib/examLanguage';
import { examRecords, parseConsent } from '@/lib/consent';
import { randomUUID } from 'node:crypto';
import { admitNewSession, classifyExam, releaseSession } from '@/lib/planEnforcement';
import { MESSAGES, SESSION_CAPS } from '@/lib/plans';
import { getEnforcementDeps } from '@/lib/planEnforcementServer';

export const dynamic = 'force-dynamic';

// Generous per-IP limit: a whole class can join from one school NAT address.
const joinLimiter = getRateLimiter({ name: 'exam-join-ip', max: 60, windowMs: 10 * 60 * 1000 });

const MAX_NAME_CHARS = 100;
const MAX_CODE_CHARS = 64;

/**
 * POST /api/exam/join
 * Body: { examId, studentName, studentCode?, resume?: { sessionId, token }, consent?: { accepted: true, version } }
 *
 * Starts a session and returns { sessionId, sessionToken, questions } where the token
 * is a random secret the browser must present to /transcribe, /evaluate and /submit.
 * Only its SHA-256 hash is stored.
 *
 * Rejoin policy (in-progress session with the same name):
 *   - with the matching token ({ resume }) -> resume THAT session, same variant's
 *     questions, no new token;
 *   - without it -> 409. Issuing a new token to anyone who types the same name would
 *     let them hijack another student's session, so we reject instead.
 *   - sessions older than SESSION_MAX_AGE_MS are abandoned and don't block the name.
 */
export async function POST(request: Request) {
  const rl = await joinLimiter.limit(getTrustedClientIp(request));
  if (!rl.allowed) {
    const r = tooManyRequests(rl.retryAfterSeconds);
    return NextResponse.json(r.body, r.init);
  }

  try {
    const body = await request.json().catch(() => ({}));
    const examId = body?.examId;
    const studentName = typeof body?.studentName === 'string' ? body.studentName.trim().slice(0, MAX_NAME_CHARS) : '';
    const studentCode = typeof body?.studentCode === 'string' ? body.studentCode.trim().slice(0, MAX_CODE_CHARS) : '';

    if (!isUuid(examId) || !studentName) {
      return NextResponse.json({ error: 'A valid exam link and your full name are required.' }, { status: 400 });
    }

    // 1. Exam must exist, be open, and not be past its end time.
    const { data: exam } = await supabaseAdmin
      .from('exams')
      .select('id, teacher_id, title, exam_type, subject, language, status, start_time, end_time')
      .eq('id', examId)
      .maybeSingle();

    if (!exam) return NextResponse.json({ error: 'Exam not found.' }, { status: 404 });

    // Recording exams: the student must accept the recording notice (lib/consent.ts).
    // Stored per session; /upload-url and /transcribe refuse recordings without it.
    const recordsStudent = examRecords(exam.exam_type);
    const consent = parseConsent(body?.consent);
    if (recordsStudent && !consent) {
      return NextResponse.json(
        { error: 'Please read the recording notice and tick “I understand and agree” to start.', code: 'consent_required' },
        { status: 400 }
      );
    }
    const consentAt = recordsStudent && consent ? new Date().toISOString() : null;
    const consentVersion = recordsStudent && consent ? consent.version : null;
    const joinWindow = checkJoinWindow(exam, Date.now(), EXAM_END_GRACE_MS);
    if (!joinWindow.ok) {
      if (joinWindow.reason === 'not_started') {
        return NextResponse.json(
          { error: 'This exam has not started yet.', code: 'not_started', opensAt: joinWindow.opensAt },
          { status: 403 }
        );
      }
      return NextResponse.json({ error: 'This exam is currently not open for submissions.', code: joinWindow.reason }, { status: 403 });
    }

    // 2. Variants and their questions (server-side; answers never leave the server).
    const { data: models, error: modelsError } = await supabaseAdmin
      .from('exam_models')
      .select('id, label, questions(id, question_text, model_answer_text, order_index, time_limit_seconds)')
      .eq('exam_id', exam.id)
      .order('label', { ascending: true });

    if (modelsError || !models || models.length === 0) {
      return NextResponse.json({ error: 'No question models have been created for this exam yet.' }, { status: 400 });
    }

    const examPayload = {
      id: exam.id,
      title: exam.title,
      type: exam.exam_type,
      subject: exam.subject ?? null,
      language: normalizeExamLanguage(exam.language),
    };

    // 3. Existing, still-fresh in-progress session for this name?
    const freshSince = new Date(Date.now() - SESSION_MAX_AGE_MS).toISOString();
    const { data: existing } = await supabaseAdmin
      .from('student_sessions')
      .select('id, exam_model_id, session_token_hash, question_results, consent_at')
      .eq('exam_id', exam.id)
      .eq('student_name', studentName)
      .eq('status', 'in_progress')
      .gte('started_at', freshSince)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const resume = body?.resume;
      const canResume =
        resume && resume.sessionId === existing.id && verifySessionToken(resume.token, existing.session_token_hash);
      if (!canResume) {
        return NextResponse.json(
          {
            error:
              'An exam with this name is already in progress. If this is you, continue in the browser tab where you started. Otherwise, enter your full name exactly as your teacher expects (for example, add your last name).',
            code: 'session_in_progress',
          },
          { status: 409 }
        );
      }
      // Rejoin-bug fix: return the questions of THIS session's assigned variant.
      const model = models.find((m) => m.id === existing.exam_model_id);
      if (!model) return NextResponse.json({ error: 'Exam session could not be resumed.' }, { status: 409 });
      // Session started before the consent notice existed: record the consent given now.
      if (recordsStudent && consent && !existing.consent_at) {
        await supabaseAdmin
          .from('student_sessions')
          .update({ consent_at: new Date().toISOString(), consent_version: consent.version })
          .eq('id', existing.id)
          .is('consent_at', null);
      }
      return NextResponse.json({
        success: true,
        resumed: true,
        sessionId: existing.id,
        exam: examPayload,
        assignedModel: { id: model.id, label: model.label },
        questions: toStudentQuestions(model.questions || [], exam.exam_type),
        // Lets the browser continue at the first unanswered question after a refresh.
        answeredQuestionIds: answeredQuestionIds(existing.question_results),
      });
    }

    // 4. New session: round-robin across variants that have the full question set.
    const { count: sessionCount } = await supabaseAdmin
      .from('student_sessions')
      .select('*', { count: 'exact', head: true })
      .eq('exam_id', exam.id);

    const maxQuestionCount = Math.max(...models.map((m) => m.questions?.length || 0));
    const validModels = models.filter((m) => m.questions && m.questions.length === maxQuestionCount && maxQuestionCount > 0);
    const modelsToUse = validModels.length > 0 ? validModels : models;
    const assignedModel = modelsToUse[(sessionCount || 0) % modelsToUse.length];
    if (!assignedModel.questions || assignedModel.questions.length === 0) {
      // Previously this started a session with zero questions and crashed the exam room.
      return NextResponse.json({ error: 'This exam has no questions yet. Please contact your teacher.' }, { status: 400 });
    }

    // Students never see plan, billing or cap details; the message follows the exam language.
    const unavailable = MESSAGES.studentExamUnavailable[examPayload.language.startsWith('ar') ? 'ar' : 'en'];

    // 4b. Session cap: a recorded (AI-graded) exam with more than SESSION_CAPS.maxQuestionsPerAiExam
    //     questions in any variant starts no NEW sessions until the teacher edits it (the teacher
    //     sees why on the exam page). Checked before any quota is consumed.
    if (classifyExam(exam.exam_type) === 'ai' && maxQuestionCount > SESSION_CAPS.maxQuestionsPerAiExam) {
      return NextResponse.json({ error: unavailable, code: 'exam_unavailable' }, { status: 403 });
    }

    // 5. Teacher status + plan limits (lib/planEnforcement.ts). Only NEW sessions are gated: the
    //    resume path above returned already, so nobody already inside an exam is ever cut off.
    const { data: teacher, error: teacherError } = await supabaseAdmin
      .from('teachers')
      .select('id, plan, status')
      .eq('id', exam.teacher_id)
      .maybeSingle();
    if (teacherError) {
      console.error('join: teacher lookup failed:', teacherError.message);
      return NextResponse.json({ error: 'Failed to start the exam session.' }, { status: 500 });
    }

    const sessionId = randomUUID();
    const codeToUse = studentCode || `STU-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const enforcement = getEnforcementDeps();
    const admit = await admitNewSession(enforcement, {
      teacher,
      exam: { id: exam.id, exam_type: exam.exam_type },
      sessionId,
      studentName,
      studentCode: codeToUse,
    });
    if (!admit.allow) {
      if (admit.code === 'duplicate') {
        // Double click / parallel join of the same student: same answer as the in-progress check.
        return NextResponse.json(
          {
            error:
              'An exam with this name is already in progress. If this is you, continue in the browser tab where you started. Otherwise, enter your full name exactly as your teacher expects (for example, add your last name).',
            code: 'session_in_progress',
          },
          { status: 409 }
        );
      }
      // Same message for every reason: students never see plan or billing details.
      return NextResponse.json({ error: unavailable, code: 'exam_unavailable' }, { status: admit.httpStatus });
    }

    const { token, hash } = generateSessionToken();
    const { data: created, error: insertError } = await supabaseAdmin
      .from('student_sessions')
      .insert([
        {
          id: sessionId,
          exam_id: exam.id,
          exam_model_id: assignedModel.id,
          student_name: studentName,
          student_code: codeToUse,
          status: 'in_progress',
          started_at: new Date().toISOString(),
          session_token_hash: hash,
          consent_at: consentAt,
          consent_version: consentVersion,
        },
      ])
      .select('id')
      .single();

    if (insertError || !created) {
      console.error('Error creating student session:', insertError?.message);
      if (admit.consumed) await releaseSession(enforcement, sessionId); // do not charge a session that never started
      return NextResponse.json({ error: 'Failed to start the exam session.' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      resumed: false,
      sessionId: created.id,
      sessionToken: token,
      exam: examPayload,
      assignedModel: { id: assignedModel.id, label: assignedModel.label },
      // Text, order, time limit and MCQ option texts only (no answers/explanations/correct index).
      questions: toStudentQuestions(assignedModel.questions || [], exam.exam_type),
    });
  } catch (err) {
    console.error('API /exam/join error:', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
