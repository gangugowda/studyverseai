import { requireOnboarded } from "@/lib/auth";
import { all, parseJson } from "@/lib/db";
import type { Exam, QuizAttempt } from "@/lib/types";
import { ExamCentre } from "@/components/exams/ExamCentre";

type Q = { id: string; subject: string; topic: string; difficulty: string; prompt: string; options: string; answer: number; explanation: string };

export default async function ExamsPage() {
  const { user, profile } = await requireOnboarded();
  const exams = await all<Exam>("SELECT * FROM exams WHERE user_id = ? ORDER BY date ASC", user.id);
  const questions = await all<Q>("SELECT * FROM question_bank ORDER BY subject, topic");
  const attempts = await all<QuizAttempt>("SELECT * FROM quiz_attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 50", user.id);
  return (
    <ExamCentre
      exams={exams}
      subjects={parseJson<string[]>(profile.subjects, [])}
      questions={questions.map((q) => ({ ...q, options: parseJson<string[]>(q.options, []) }))}
      attempts={attempts}
      grade={profile.grade || "your grade"}
    />
  );
}
