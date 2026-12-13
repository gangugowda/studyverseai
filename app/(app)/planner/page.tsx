import { requireOnboarded } from "@/lib/auth";
import { all, dateKey, addDays, parseJson } from "@/lib/db";
import type { Exam, Goal, Task } from "@/lib/types";
import { PlannerView } from "@/components/planner/PlannerView";

export default async function PlannerPage() {
  const { profile } = await requireOnboarded();
  const today = dateKey();
  const from = addDays(today, -1);
  const to = addDays(today, 20);
  const tasks = await all<Task>("SELECT * FROM tasks WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date, start_min", profile.user_id, from, to);
  const exams = await all<Exam>("SELECT * FROM exams WHERE user_id = ? AND date >= ? ORDER BY date", profile.user_id, today);
  const goals = await all<Goal>("SELECT * FROM goals WHERE user_id = ? ORDER BY created_at DESC", profile.user_id);
  return (
    <PlannerView
      today={today}
      tasks={tasks}
      exams={exams}
      goals={goals}
      subjects={parseJson<string[]>(profile.subjects, [])}
      weak={parseJson<string[]>(profile.weak_subjects, [])}
      studyHours={profile.study_hours}
      wake={profile.wake_time}
      sleep={profile.sleep_time}
      schoolStart={profile.school_start}
      schoolEnd={profile.school_end}
    />
  );
}
