import React from 'react';
import { MESSAGES, getFreeQuotaMode } from '@/lib/plans';
import { ARABIC_TEXT, PRICING_CONTAINER } from './PlanCards';

/**
 * The session definition, English then Arabic. The site has no language switch, so both are
 * shown, each in its own block with its own direction: same size, weight and line height.
 */
export function SessionDefinition() {
  const text = 'text-sm sm:text-base font-semibold leading-relaxed text-deep-teal dark:text-light-mint';
  return (
    <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-4 sm:p-5 max-w-2xl mx-auto space-y-2">
      <p dir="ltr" lang="en" className={`${text} text-left`}>
        {MESSAGES.sessionDefinition.en}
      </p>
      <p dir="rtl" lang="ar" className={`${text} ${ARABIC_TEXT}`}>
        {MESSAGES.sessionDefinition.ar}
      </p>
    </div>
  );
}

/** "What counts" + "what happens when sessions run out". Shared by /pricing and the landing page. */
export default function PlanNotes() {
  const freeLifetime = getFreeQuotaMode() === 'lifetime';
  return (
    <div className={`${PRICING_CONTAINER} mt-12 grid grid-cols-1 md:grid-cols-2 gap-4 text-left`}>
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
