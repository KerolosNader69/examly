import React from 'react';
import { SESSION_DEFINITION, EXTRA_SESSION_PRICE, formatMoney } from '@/lib/plans';

/** "What counts as a session" + "what happens when sessions run out". Shared by /pricing and the landing page. */
export default function PlanNotes() {
  return (
    <div className="max-w-4xl mx-auto mt-12 grid grid-cols-1 md:grid-cols-2 gap-4 text-left">
      <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-5">
        <h3 className="font-semibold font-poppins text-deep-teal dark:text-light-mint mb-1">What is an AI oral session?</h3>
        <p className="text-sm text-text-dark/80 dark:text-light-mint/80">{SESSION_DEFINITION.en}</p>
      </div>
      <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-5">
        <h3 className="font-semibold font-poppins text-deep-teal dark:text-light-mint mb-1">
          What if I run out of sessions?
        </h3>
        <p className="text-sm text-text-dark/80 dark:text-light-mint/80">
          Upgrade your plan, or add extra AI sessions at {formatMoney(EXTRA_SESSION_PRICE)} each. Contact us and we
          will set it up for you.
        </p>
      </div>
    </div>
  );
}
