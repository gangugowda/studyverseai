import { one, all, run, nowIso, dateKey } from "./db";
import { ACHIEVEMENT_MAP } from "./content";
import type { Profile } from "./types";

export function levelFromXp(xp: number): number {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 60)) + 1;
}

export function xpForLevel(level: number): number {
  return 60 * Math.pow(Math.max(1, level) - 1, 2);
}

export function levelProgress(xp: number) {
  const level = levelFromXp(xp);
  const base = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const span = Math.max(1, next - base);
  return { level, into: xp - base, needed: next - base, pct: Math.min(100, Math.round(((xp - base) / span) * 100)) };
}

export async function awardXp(userId: string, xp: number, coins = 0) {
  await run("UPDATE profiles SET xp = xp + ?, coins = coins + ?, updated_at = ? WHERE user_id = ?", Math.max(0, Math.round(xp)), Math.max(0, Math.round(coins)), nowIso(), userId);
  return await one<Profile>("SELECT * FROM profiles WHERE user_id = ?", userId);
}

/** Marks today as a study day and maintains the daily streak. */
export async function touchStudyStreak(userId: string): Promise<void> {
  const today = dateKey();
  const p = await one<Profile>("SELECT streak, best_streak, last_study_date FROM profiles WHERE user_id = ?", userId);
  if (!p) return;
  if (p.last_study_date === today) return;
  const y = new Date();
  y.setDate(y.getDate() - 1);
  const yesterday = dateKey(y);
  const streak = p.last_study_date === yesterday ? p.streak + 1 : 1;
  const best = Math.max(streak, p.best_streak || 0);
  await run("UPDATE profiles SET streak = ?, best_streak = ?, last_study_date = ?, updated_at = ? WHERE user_id = ?", streak, best, today, nowIso(), userId);
}

/** Grants any achievements the student now qualifies for and returns the new ones. */
export async function evaluateAchievements(userId: string): Promise<{ key: string; name: string; description: string; icon: string }[]> {
  const p = await one<Profile>("SELECT * FROM profiles WHERE user_id = ?", userId);
  if (!p) return [];
  const focusCount = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM focus_sessions WHERE user_id = ?", userId))?.c ?? 0;
  const gameCount = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM quiz_attempts WHERE user_id = ? AND kind IN ('quiz-battle','boss-battle','speed-test','memory-match','fill-blank','word-scramble')", userId))?.c ?? 0;
  const perfect = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM quiz_attempts WHERE user_id = ? AND score = total AND total >= 5", userId))?.c ?? 0;
  const notesCount = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM notes WHERE user_id = ?", userId))?.c ?? 0;
  const formulaMastered = (await one<{ c: number }>("SELECT COUNT(*) AS c FROM formula_progress WHERE user_id = ? AND reps >= 2", userId))?.c ?? 0;
  const planDays = (await one<{ c: number }>("SELECT COUNT(DISTINCT date) AS c FROM tasks WHERE user_id = ? AND source = 'planner'", userId))?.c ?? 0;
  const level = levelFromXp(p.xp);

  const qualified: string[] = [];
  if (p.onboarded) qualified.push("first-steps");
  if (focusCount >= 1) qualified.push("first-focus");
  if (focusCount >= 10) qualified.push("focus-10");
  if (p.streak >= 3) qualified.push("streak-3");
  if (p.streak >= 7) qualified.push("streak-7");
  if (perfect >= 1) qualified.push("quiz-perfect");
  if (gameCount >= 5) qualified.push("game-5");
  if (notesCount >= 5) qualified.push("notes-5");
  if (formulaMastered >= 10) qualified.push("formula-10");
  if (level >= 5) qualified.push("level-5");
  if (planDays >= 5) qualified.push("plan-week");

  const owned = new Set((await all<{ key: string }>("SELECT key FROM achievements WHERE user_id = ?", userId)).map((r) => r.key));
  const newly: { key: string; name: string; description: string; icon: string }[] = [];
  for (const key of qualified) {
    if (owned.has(key)) continue;
    const def = ACHIEVEMENT_MAP[key];
    if (!def) continue;
    await run("INSERT OR IGNORE INTO achievements (user_id, key, earned_at) VALUES (?,?,?)", userId, key, nowIso());
    await run("UPDATE profiles SET xp = xp + 40, coins = coins + 20, updated_at = ? WHERE user_id = ?", nowIso(), userId);
    newly.push({ key, name: def.name, description: def.description, icon: def.icon });
  }
  return newly;
}

export async function dueRevisionCount(userId: string): Promise<number> {
  return (await one<{ c: number }>("SELECT COUNT(*) AS c FROM formula_progress WHERE user_id = ? AND due_date <= ?", userId, dateKey()))?.c ?? 0;
}
