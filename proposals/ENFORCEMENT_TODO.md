# Plan enforcement: status

Done (branch `feat/plan-quotas-launch`, see `lib/plans.ts` and `proposals/README.md`):
- Session quota per teacher plan, enforced server-side at `/api/exam/join` (default `enforce`,
  atomic per teacher, Africa/Cairo monthly reset, Free `monthly` or `lifetime`). Institutions (`enterprise`) are exempt.
- Session caps for everyone: 10 questions per recorded exam, 90 s answers, 2 MB transcription audio,
  2,048 grading output tokens, 20 MB legacy recording.
- Feature gates: web PDF import (paid plans), class insights and the Telegram bot (Pro and above).
  Shared daily PDF budget of 5 for web and Telegram.
- Usage meter in the dashboard with the 80% / 100% warnings.

Not built (out of scope):
- Payments, invoices, self-serve plan changes (plans are changed by an admin in /admin/teachers).
- Buying extra sessions (admins can still grant bonus sessions; nothing is sold).
- Institution plans, pricing or per-student limits.
- AI-suggested essay scores (branch `fix/ai-data-minimisation-essay-grading`, flag-gated) are not
  counted against the quota. Decide before enabling that flag.
