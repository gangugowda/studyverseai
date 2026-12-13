import { requireOnboarded } from "@/lib/auth";
import { all, parseJson } from "@/lib/db";
import { aiStatus } from "@/lib/ai";
import type { Formula, QuizAttempt } from "@/lib/types";
import { GamesArena } from "@/components/games/GamesArena";

type Q = { id: string; subject: string; topic: string; difficulty: string; prompt: string; options: string; answer: number; explanation: string };

export default async function GamesPage() {
  const { user, profile } = await requireOnboarded();
  const questions = await all<Q>("SELECT * FROM question_bank ORDER BY subject, id");
  const formulas = await all<Formula>("SELECT * FROM formulas ORDER BY subject, name");
  const attempts = await all<QuizAttempt>("SELECT * FROM quiz_attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 20", user.id);
  return (
    <GamesArena
      questions={questions.map((q) => ({ ...q, options: parseJson<string[]>(q.options, []) }))}
      formulas={formulas}
      subjects={parseJson<string[]>(profile.subjects, [])}
      xp={profile.xp}
      coins={profile.coins}
      attempts={attempts.map((a) => ({ kind: a.kind, subject: a.subject, score: a.score, total: a.total, created_at: a.created_at }))}
      ai={aiStatus()}
    />
  );
}
