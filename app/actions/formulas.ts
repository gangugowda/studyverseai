"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { all, dateKey, one, parseJson, run, nowIso } from "@/lib/db";
import { awardXp, evaluateAchievements } from "@/lib/progress";
import type { ActionResult, Formula, FormulaProgress } from "@/lib/types";

const input = z.object({
  formulaId: z.string().min(1).max(40),
  result: z.enum(["remembered", "hard", "forgot"]),
});

function addDays(date: string, n: number) {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + Math.max(1, Math.round(n)));
  return dateKey(d);
}

export async function reviewFormulaAction(payload: z.infer<typeof input>): Promise<ActionResult<{ due: string; interval: number; reps: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = input.safeParse(payload);
  if (!parsed.success) return { ok: false, error: "Invalid review." };
  const { formulaId, result } = parsed.data;
  const formula = await one<Formula>("SELECT * FROM formulas WHERE id = ?", formulaId);
  if (!formula) return { ok: false, error: "Formula not found." };

  const today = dateKey();
  const prev = await one<FormulaProgress>("SELECT * FROM formula_progress WHERE user_id = ? AND formula_id = ?", current.user.id, formulaId);
  let interval = prev?.interval_days ?? 0;
  let ease = prev?.ease ?? 2.5;
  let reps = prev?.reps ?? 0;
  let lapses = prev?.lapses ?? 0;

  if (result === "remembered") {
    interval = reps === 0 ? 1 : reps === 1 ? 3 : Math.round(Math.max(1, interval) * ease);
    ease = Math.min(3, ease + 0.1);
    reps += 1;
  } else if (result === "hard") {
    interval = Math.max(1, Math.round((interval || 1) * 1.2));
    ease = Math.max(1.3, ease - 0.05);
    reps += 1;
  } else {
    interval = 1;
    ease = Math.max(1.3, ease - 0.2);
    lapses += 1;
    reps = 0;
  }
  const due = addDays(today, interval);
  await run(
    `INSERT INTO formula_progress (user_id, formula_id, due_date, interval_days, ease, reps, lapses, last_result, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id, formula_id) DO UPDATE SET due_date=excluded.due_date, interval_days=excluded.interval_days,
       ease=excluded.ease, reps=excluded.reps, lapses=excluded.lapses, last_result=excluded.last_result, updated_at=excluded.updated_at`,
    current.user.id, formulaId, due, interval, ease, reps, lapses, result, nowIso(),
  );
  await awardXp(current.user.id, result === "remembered" ? 6 : 3, 1);
  const achieved = await evaluateAchievements(current.user.id);
  revalidatePath("/formulas");
  revalidatePath("/dashboard");
  revalidatePath("/analytics");
  return { ok: true, data: { due, interval, reps }, newAchievements: achieved };
}

export async function getDueFormulasAction(): Promise<{ formula: Formula; progress: FormulaProgress | null }[]> {
  const current = await getCurrentUser();
  if (!current) return [];
  const rows = await all<Formula & { p_id: string | null; due_date: string | null; interval_days: number | null; ease: number | null; reps: number | null; lapses: number | null; last_result: string | null; updated_at: string | null }>(
    `SELECT f.*, p.formula_id AS p_id, p.due_date, p.interval_days, p.ease, p.reps, p.lapses, p.last_result, p.updated_at
     FROM formulas f LEFT JOIN formula_progress p ON p.formula_id = f.id AND p.user_id = ?
     ORDER BY CASE WHEN p.due_date IS NULL THEN 0 WHEN p.due_date <= ? THEN 1 ELSE 2 END, p.due_date ASC, f.subject`,
    current.user.id, dateKey(),
  );
  return rows.map(({ p_id, due_date, interval_days, ease, reps, lapses, last_result, updated_at, ...formula }) => ({
    formula,
    progress: p_id
      ? { user_id: current.user.id, formula_id: p_id, due_date: due_date || "", interval_days: interval_days ?? 0, ease: ease ?? 2.5, reps: reps ?? 0, lapses: lapses ?? 0, last_result, updated_at: updated_at || "" }
      : null,
  }));
}

export async function getFormulaStatsAction(): Promise<{ total: number; mastered: number; due: number; weak: number }> {
  const current = await getCurrentUser();
  if (!current) return { total: 0, mastered: 0, due: 0, weak: 0 };
  const total = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM formulas"))?.c ?? 0;
  const mastered = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM formula_progress WHERE user_id = ? AND reps >= 2", current.user.id))?.c ?? 0;
  const due = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM formula_progress WHERE user_id = ? AND due_date <= ?", current.user.id, dateKey()))?.c ?? 0;
  const weak = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM formula_progress WHERE user_id = ? AND lapses >= 2", current.user.id))?.c ?? 0;
  return { total, mastered, due, weak };
}

export async function formulaSubjectsAction(): Promise<string[]> {
  const rows = await all<{ subject: string }>("SELECT DISTINCT subject FROM formulas ORDER BY subject");
  return rows.map((r) => r.subject);
}
