import { notFound } from "next/navigation";
import { requireOnboarded } from "@/lib/auth";
import { all, addDays, dateKey } from "@/lib/db";
import { LIFE_MAP } from "@/lib/content";
import type { LifeTask } from "@/lib/types";
import { UpgradeDetail } from "@/components/upgrade/UpgradeDetail";

export type BudgetRow = {
  id: string;
  date: string;
  kind: string;
  category: string;
  amount: number;
  note: string;
};

export default async function UpgradeDetailPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const problem = LIFE_MAP[key];
  if (!problem) notFound();

  const { user } = await requireOnboarded();
  const today = dateKey();
  const weekAgo = addDays(today, -6);

  const lifeRows = await all<LifeTask>(
    "SELECT * FROM life_tasks WHERE user_id = ? AND problem = ? AND date >= ? ORDER BY date",
    user.id, key, weekAgo,
  );
  const doneByDate = new Map(lifeRows.map((r) => [r.date, Boolean(r.done)]));
  const history = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, done: doneByDate.get(date) ?? false };
  });

  const budget = key === "pocket-money"
    ? await all<BudgetRow>("SELECT id, date, kind, category, amount, note FROM budget WHERE user_id = ? ORDER BY date DESC, created_at DESC LIMIT 40", user.id)
    : [];

  const habitRows = await all<{ habit: string; date: string; value: number }>(
    "SELECT habit, date, value FROM habit_logs WHERE user_id = ? AND date >= ? AND habit IN ('water','mood','movement','reading','sleep')",
    user.id, weekAgo,
  );
  const habitToday: Record<string, number> = {};
  for (const row of habitRows) if (row.date === today) habitToday[row.habit] = row.value;

  return (
    <UpgradeDetail
      problem={{
        key: problem.key,
        title: problem.title,
        subtitle: problem.subtitle,
        why: problem.why,
        dailyChallenge: problem.dailyChallenge,
        tips: [...problem.tips],
        icon: problem.icon,
        accent: problem.accent,
      }}
      today={today}
      doneToday={doneByDate.get(today) ?? false}
      history={history}
      budget={budget}
      habitToday={habitToday}
      habitWeek={habitRows}
    />
  );
}
