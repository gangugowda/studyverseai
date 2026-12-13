import { requireOnboarded } from "@/lib/auth";
import { all, dateKey } from "@/lib/db";
import type { Formula, FormulaProgress } from "@/lib/types";
import { FormulaVault } from "@/components/formulas/FormulaVault";

type Row = Formula & {
  p_id: string | null; due_date: string | null; interval_days: number | null; ease: number | null;
  reps: number | null; lapses: number | null; last_result: string | null; updated_at: string | null;
};

export default async function FormulasPage() {
  const { user } = await requireOnboarded();
  const rows = await all<Row>(
    `SELECT f.*, p.formula_id AS p_id, p.due_date, p.interval_days, p.ease, p.reps, p.lapses, p.last_result, p.updated_at
     FROM formulas f LEFT JOIN formula_progress p ON p.formula_id = f.id AND p.user_id = ?
     ORDER BY CASE WHEN p.due_date IS NULL THEN 0 WHEN p.due_date <= ? THEN 1 ELSE 2 END, p.due_date, f.subject, f.name`,
    user.id, dateKey(),
  );
  const items = rows.map(({ p_id, due_date, interval_days, ease, reps, lapses, last_result, updated_at, ...formula }) => ({
    formula,
    progress: p_id ? { user_id: user.id, formula_id: p_id, due_date: due_date || "", interval_days: interval_days ?? 0, ease: ease ?? 2.5, reps: reps ?? 0, lapses: lapses ?? 0, last_result, updated_at: updated_at || "" } as FormulaProgress : null,
  }));
  return <FormulaVault items={items} today={dateKey()} />;
}
