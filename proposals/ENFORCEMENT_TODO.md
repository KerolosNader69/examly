# Plan enforcement - remaining work (separate task, NOT started)

`lib/plans.ts` defines the limits; only the **Telegram bot** gate is enforced
today (`lib/telegram/bot.ts` -> `planHasFeature`, plus `/api/teacher/telegram`).
Everything below is displayed only:

1. **AI oral session counting** - no per-teacher usage counter exists. Needs a
   defined counting point (one student attempt at an audio/video/AI-graded exam,
   MCQ excluded), an idempotent increment, and a monthly reset (Free = one-time
   30, never resets).
2. **Session quota gate** - block or flag session start when a teacher's
   allowance is exhausted (and decide: hard block vs. overage at the extra-session price).
3. **Extra-session purchase / overage billing** - no payment system exists.
4. **Free plan MCQ cap** - 100 students per MCQ exam is not checked at join/submit.
5. **Billing page usage meter** - needs (1) first; page currently says usage is not shown.
6. **Payments, invoices, plan changes** - plan changes are manual via /admin/teachers.
7. **Apply `proposals/001_teachers_plan_status_checks.sql`** after checking existing rows.
