import React from 'react';
import { MESSAGES, getFreeQuotaMode } from '@/lib/plans';

/** The session definition (EN + AR). Shown near the top of /pricing and the landing pricing section. */
export function SessionDefinition() {
  return (
    <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-4 text-center max-w-2xl mx-auto space-y-1">
      <p className="text-sm font-semibold text-deep-teal dark:text-light-mint">{MESSAGES.sessionDefinition.en}</p>
      <p className="text-sm font-semibold text-deep-teal dark:text-light-mint" dir="rtl" lang="ar">
        {MESSAGES.sessionDefinition.ar}
      </p>
    </div>
  );
}

/** "What counts" + "what happens when sessions run out". Shared by /pricing and the landing page. */
export default function PlanNotes() {
  const freeLifetime = getFreeQuotaMode() === 'lifetime';
  return (
    <div className="max-w-4xl mx-auto mt-12 grid grid-cols-1 md:grid-cols-2 gap-4 text-left">
      <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-5">
        <h3 className="font-semibold font-poppins text-deep-teal dark:text-light-mint mb-1">What counts as a session?</h3>
        <p className="text-sm text-text-dark/80 dark:text-light-mint/80">
          One student taking one recorded (audio or video) exam. Retaking an exam counts as a new session. MCQ and essay
          exams do not use sessions.
        </p>
      </div>
      <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-5">
        <h3 className="font-semibold font-poppins text-deep-teal dark:text-light-mint mb-1">What if I run out of sessions?</h3>
        <p className="text-sm text-text-dark/80 dark:text-light-mint/80">
          New students cannot start recorded exams until your sessions reset on the 1st of the month (Cairo time) or you
          upgrade{freeLifetime ? ' (the Free plan is a one-time trial and does not reset)' : ''}. Students who already
          started can finish. Contact us to change your plan.
        </p>
      </div>
    </div>
  );
}
