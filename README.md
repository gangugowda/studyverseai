# STUDYVERSE AI

A complete, local-first AI study platform: tutor, planner, focus timer, study
arcade, formula vault, notes and 20 life-upgrade dashboards — in one premium
glassmorphism interface with dark and light mode.

Built with Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS and a
zero-config SQLite database. AI is optional: without a key every AI surface
shows an explicit "not configured" state and never invents an answer.

---

## Quick start

```bash
npm install
npm run dev
```

Open http://localhost:3000, create an account, and finish the onboarding wizard.

Requirements: **Node.js 22.5+** (the app uses the built-in `node:sqlite`
module). No database server, Docker or external account is required.

```bash
npm run build   # production build (verified)
npm start       # serve the production build
```

The first run creates `data/studyverse.db`, seeds the formula bank and question
bank, and creates `data/uploads/` for media. Delete that folder to start fresh.

---

## What is inside

| Area | What it does |
| --- | --- |
| **AI Tutor** | Six explanation modes (simple, examples, steps, story, diagram, test), voice input, material grounding, daily usage limits, honest missing-key state |
| **Study Planner** | Daily/weekly timetable with sleep, meals, exercise and breaks; auto re-plan; "Rescue My Day" for a lighter restart |
| **Focus Guardian** | Pomodoro, deep-work and custom timers, distraction logging, streaks and session history (no fake app-blocking claims) |
| **Games Arena** | Quiz battle, boss battle, speed round, memory, fill-in-the-blank and word scramble with XP, coins, levels and badges |
| **Video → Notes** | Upload video/audio or paste a transcript; Whisper transcription when configured; timestamps, extractive notes, AI polish, PDF export |
| **Formula Vault** | Built-in formula bank with spaced-repetition scheduling and recall tracking |
| **Notes Organiser** | Subject/chapter notes, OCR-assisted capture when configured, flashcard generation, PDF export |
| **Exam Centre** | Countdowns, syllabus checklists, timed practice sets from the built-in question bank, weak-topic analytics |
| **Life Upgrade** | 20 dashboards (sleep, phone use, stress, pocket money, reading, movement and more) with one daily action and trackers |
| **Analytics** | Real aggregates for focus, quizzes, tasks, formulas, habits, XP and achievements; momentum score is a reflection of inputs, not a marks prediction |
| **Music Studio** | Offline lyric composer plus AI lyrics when configured, browser speech playback, copy/download |
| **Settings** | Profile and study context, focus defaults, theme, AI status, JSON data export, password change, account deletion |

Additional pages: landing, signup, login, onboarding, dashboard.

---

## AI configuration (optional)

Copy `.env.example` to `.env.local`, add **one** provider key, then restart the
dev server.

```env
OPENAI_API_KEY=sk-...
# or GEMINI_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY
AI_PROVIDER=openai        # optional override
AI_DAILY_LIMIT=80         # optional, per user per day
```

Supported providers: OpenAI, Google Gemini, OpenRouter and Groq (OpenAI-compatible
chat completions). Optional model overrides: `OPENAI_MODEL`, `GEMINI_MODEL`,
`OPENROUTER_MODEL`, `GROQ_MODEL`; `OPENAI_BASE_URL` for a compatible gateway.

### Run AI locally with Ollama (no key)

The tutor, quiz generator and lyric writer also work against a local
OpenAI-compatible server such as [Ollama](https://ollama.com). Nothing leaves
the machine and no account is required.

```bash
ollama pull qwen2.5:1.5b
```

Then in `.env.local`:

```env
OPENAI_API_KEY=ollama
OPENAI_BASE_URL=http://localhost:11434/v1
OPENAI_MODEL=qwen2.5:1.5b
AI_PROVIDER=openai
AI_MAX_TOKENS=900       # keeps CPU generation inside the request timeout
```

Keep Ollama running (it starts in the tray after install). Small models are
usable on 8 GB RAM but reply more slowly and with less depth than hosted
models. Settings labels the provider as `ollama`. Switch `AI_PROVIDER` and the
key to Gemini/OpenAI whenever you want hosted quality.

Speech-to-text (Whisper) uses `OPENAI_API_KEY`. OCR-assisted note capture likewise
requires an AI key. Without keys these buttons stay disabled or explain what is
missing — there is no fake transcript or fabricated answer path.

> Keys are read only in server actions and route handlers. They are never sent to
> the browser and never stored in the database.

---

## Data, privacy and security

- Passwords are hashed with scrypt; sessions are random httpOnly cookies with
  hashed session tokens stored server-side.
- Login attempts are rate-limited in the database.
- Every query is scoped to the signed-in user in server code.
- Settings can export all account data as JSON or permanently delete the account.
- This build stores data locally. No third-party analytics or trackers are
  included.

### Deploying on Vercel (durable external storage)

Vercel serverless functions run on a read-only filesystem (`/var/task`), so local `data/studyverse.db` and `data/uploads/` are not writable or durable there. Set these environment variables in Vercel Project Settings:

- `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` — remote libSQL/Turso database used automatically by `lib/db.ts`.
- `BLOB_READ_WRITE_TOKEN` (and optional `BLOB_ACCESS=public|private`) — Vercel Blob store used by `lib/storage.ts` for lecture/audio/video uploads.

### Using Supabase instead

The shipped app uses local SQLite so it works offline and without accounts on a
hosted service. A production-ready PostgreSQL/Supabase schema with Row Level
Security is provided at [`supabase/schema.sql`](supabase/schema.sql). It mirrors
every local table, keys profiles to `auth.users`, and creates a profile
automatically on signup. Run it in the Supabase SQL editor on a fresh project.

The application code is still wired to the local SQLite adapter in `lib/db.ts`;
switching to Supabase means replacing that adapter with Supabase client calls.
Nothing in the current build silently writes to Supabase.

---

## Project structure

```
app/
  (app)/                 authenticated shell and pages
    dashboard/ tutor/ planner/ focus/ games/ formulas/ notes/
    exams/ upgrade/[key]/ analytics/ music/ video-notes/ settings/
  actions/               server actions (auth, study, AI, notes, materials, account)
  api/                   PDF and authenticated media routes
  login/ signup/ onboarding/ page.tsx (landing)
components/              UI by feature (tutor, planner, focus, exams, ...)
lib/
  db.ts                  schema, seeding, date helpers
  types.ts               shared types
  ai.ts                  provider resolution, limits, structured AI calls
  planner.ts             timetable generation and rescue logic
  extract.ts             extractive notes and flashcards from real transcripts
  lyrics.ts              offline lyric composer
  pdf.ts                 dependency-free PDF writer
  content.ts             formula bank, question bank, life problems, presets
supabase/schema.sql      optional hosted Postgres schema with RLS
```

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server on port 3000 |
| `npm run build` | Production build |
| `npm start` | Production server on port 3000 |
| `npm run lint` | Next.js lint |

---

## Honest limitations

- AI, Whisper and OCR need provider keys; without them those features are
  disabled rather than simulated.
- Practice questions come from a built-in bank and are **not** leaked papers,
  official board questions or a prediction of marks.
- Focus Guardian records distractions you log; it does not block other apps.
- Life Upgrade content is evidence-informed habit guidance, not medical advice.
- The momentum score and analytics describe logged inputs only.
- Speech playback uses the browser's text-to-speech voice; no audio files are
  generated or stored.
- `node:sqlite` prints an experimental-feature warning on Node 22; this is
  expected and does not affect the app.

---

## Verification checklist

1. Create an account and complete onboarding.
2. Dashboard shows today's plan, habits, XP and streak.
3. Planner: generate a week, add a task, run **Rescue My Day**.
4. Focus: finish a 5-minute session and confirm it appears in history.
5. Games: play a quiz set and confirm XP/badge feedback.
6. Exams: add an exam with syllabus lines, tick topics, run a timed set.
7. Formula Vault: review a due card and confirm the next due date moves.
8. Notes: create a note, export its PDF, and check the flashcard flow.
9. Video → Notes: paste a transcript and generate notes; try a media upload.
10. Music: compose offline, play it aloud, download the lyrics.
11. Settings: export JSON, toggle theme, change password, and (on a throwaway
    account) delete the account.
