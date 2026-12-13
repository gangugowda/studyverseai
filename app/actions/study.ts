"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { all, one, run, nowIso, dateKey, addDays, parseJson } from "@/lib/db";
import { awardXp, evaluateAchievements, touchStudyStreak, levelProgress } from "@/lib/progress";
import { generatePlan, rescueToday, fmtTime } from "@/lib/planner";
import type { ActionResult, Exam, Profile, Task } from "@/lib/types";

function revalidateApp() {
  for (const p of ["/dashboard", "/planner", "/focus", "/games", "/analytics", "/upgrade", "/exams", "/formulas", "/settings"]) {
    revalidatePath(p);
  }
}

const taskInput = z.object({
  title: z.string().trim().min(2, "Give the task a name").max(120),
  subject: z.string().trim().max(60).default(""),
  chapter: z.string().trim().max(80).default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date"),
  time: z.string().regex(/^\d{2}:\d{2}$/).default("09:00"),
  duration: z.coerce.number().int().min(5, "At least 5 minutes").max(240, "Max 4 hours"),
});

export async function addTaskAction(input: z.infer<typeof taskInput>): Promise<ActionResult<{ id: string }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired. Sign in again." };
  const parsed = taskInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const [h, m] = d.time.split(":").map(Number);
  const id = `t_${randomUUID().slice(0, 12)}`;
  await run(
    "INSERT INTO tasks (id, user_id, title, subject, chapter, date, start_min, duration, kind, source, done, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)",
    id, current.user.id, d.title, d.subject, d.chapter, d.date, h * 60 + m, d.duration, "study", "manual", nowIso(),
  );
  revalidateApp();
  return { ok: true, data: { id } };
}

export async function toggleTaskAction(taskId: string): Promise<ActionResult<{ done: boolean; level: number; xp: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const task = await one<Task>("SELECT * FROM tasks WHERE id = ? AND user_id = ?", taskId, current.user.id);
  if (!task) return { ok: false, error: "Task not found." };
  const done = task.done ? 0 : 1;
  await run("UPDATE tasks SET done = ? WHERE id = ? AND user_id = ?", done, taskId, current.user.id);
  if (done) {
    await touchStudyStreak(current.user.id);
    await awardXp(current.user.id, 15, 5);
  }
  const achieved = done ? await evaluateAchievements(current.user.id) : [];
  const p = await one<Profile>("SELECT xp FROM profiles WHERE user_id = ?", current.user.id);
  revalidateApp();
  return { ok: true, data: { done: Boolean(done), level: levelProgress(p?.xp ?? 0).level, xp: p?.xp ?? 0 }, newAchievements: achieved };
}

export async function deleteTaskAction(taskId: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM tasks WHERE id = ? AND user_id = ?", taskId, current.user.id);
  revalidateApp();
  return { ok: true };
}

export async function generatePlanAction(days = 7): Promise<ActionResult<{ count: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const safeDays = Math.min(14, Math.max(1, Number(days) || 7));
  const exams = await all<Exam>("SELECT * FROM exams WHERE user_id = ? AND date >= ?", current.user.id, dateKey());
  const start = dateKey();
  const plan = generatePlan(current.profile, exams, start, safeDays);
  const end = addDays(start, safeDays - 1);
  await run("DELETE FROM tasks WHERE user_id = ? AND source = 'planner' AND date >= ? AND date <= ?", current.user.id, start, end);
  for (const t of plan) {
    await run(
      "INSERT INTO tasks (id, user_id, title, subject, chapter, date, start_min, duration, kind, source, done, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)",
      `t_${randomUUID().slice(0, 12)}`, current.user.id, t.title, t.subject, t.chapter, t.date, t.start_min, t.duration, t.kind, "planner", nowIso(),
    );
  }
  const achieved = await evaluateAchievements(current.user.id);
  revalidateApp();
  return { ok: true, data: { count: plan.length }, newAchievements: achieved, message: `${plan.length} blocks planned across ${safeDays} days.` };
}

export async function rescueDayAction(): Promise<ActionResult<{ count: number; summary: string }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const exams = await all<Exam>("SELECT * FROM exams WHERE user_id = ? AND date >= ?", current.user.id, dateKey());
  const plan = rescueToday(current.profile, exams);
  const today = dateKey();
  await run("DELETE FROM tasks WHERE user_id = ? AND source = 'planner' AND date = ? AND done = 0 AND kind IN ('study','revision','exam-prep')", current.user.id, today);
  for (const t of plan) {
    await run(
      "INSERT INTO tasks (id, user_id, title, subject, chapter, date, start_min, duration, kind, source, done, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)",
      `t_${randomUUID().slice(0, 12)}`, current.user.id, t.title, t.subject, t.chapter, t.date, t.start_min, t.duration, t.kind, "planner", nowIso(),
    );
  }
  revalidateApp();
  const summary = plan.length
    ? plan.map((t) => `${fmtTime(t.start_min)} — ${t.title} (${t.duration}m)`).join(" · ")
    : "There's very little time left today. One 10-minute recall session is still a win.";
  return { ok: true, data: { count: plan.length, summary }, message: "Your rescue plan is ready. Small steps count." };
}

const focusInput = z.object({
  minutes: z.coerce.number().int().min(1).max(240),
  task: z.string().trim().max(120).default(""),
  subject: z.string().trim().max(60).default(""),
  distractions: z.coerce.number().int().min(0).max(100).default(0),
  startedAt: z.string().min(10),
});

export async function saveFocusSessionAction(input: z.infer<typeof focusInput>): Promise<ActionResult<{ xp: number; level: number; pct: number; streak: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = focusInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That focus session looks invalid." };
  const d = parsed.data;
  const started = new Date(d.startedAt);
  if (isNaN(started.getTime())) return { ok: false, error: "Invalid start time." };
  await run(
    "INSERT INTO focus_sessions (id, user_id, minutes, task, subject, distractions, started_at, ended_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    `f_${randomUUID().slice(0, 12)}`, current.user.id, d.minutes, d.task, d.subject, d.distractions, started.toISOString(), nowIso(), nowIso(),
  );
  const gained = 20 + d.minutes * 2;
  await awardXp(current.user.id, gained, Math.max(5, Math.round(d.minutes / 4)));
  await touchStudyStreak(current.user.id);
  const achieved = await evaluateAchievements(current.user.id);
  const p = await one<Profile>("SELECT xp, streak FROM profiles WHERE user_id = ?", current.user.id);
  const lp = levelProgress(p?.xp ?? 0);
  revalidateApp();
  return {
    ok: true,
    data: { xp: p?.xp ?? 0, level: lp.level, pct: lp.pct, streak: p?.streak ?? 0 },
    newAchievements: achieved,
    message: `+${gained} XP for ${d.minutes} focused minutes.`,
  };
}

const quizInput = z.object({
  kind: z.enum(["quiz-battle", "boss-battle", "speed-test", "memory-match", "fill-blank", "word-scramble", "exam", "practice", "quiz"]),
  subject: z.string().trim().max(60).default(""),
  total: z.coerce.number().int().min(1).max(100),
  score: z.coerce.number().int().min(0).max(100),
  duration: z.coerce.number().int().min(0).max(7200).default(0),
  details: z.array(z.object({ prompt: z.string().max(300), chosen: z.number().int(), correct: z.number().int() })).max(100).default([]),
});

export async function saveQuizResultAction(input: z.infer<typeof quizInput>): Promise<ActionResult<{ xp: number; level: number; coins: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = quizInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid quiz result." };
  const d = parsed.data;
  if (d.score > d.total) return { ok: false, error: "Score cannot exceed total." };
  await run(
    "INSERT INTO quiz_attempts (id, user_id, subject, kind, total, score, duration_sec, details, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
    `q_${randomUUID().slice(0, 12)}`, current.user.id, d.subject, d.kind, d.total, d.score, d.duration, JSON.stringify(d.details), nowIso(),
  );
  const perfect = d.score === d.total && d.total >= 5;
  const gained = d.score * 8 + d.total * 3 + (perfect ? 50 : 0);
  await awardXp(current.user.id, gained, d.score * 2 + (perfect ? 20 : 0));
  await touchStudyStreak(current.user.id);
  const achieved = await evaluateAchievements(current.user.id);
  const p = await one<Profile>("SELECT xp, coins FROM profiles WHERE user_id = ?", current.user.id);
  revalidateApp();
  return {
    ok: true,
    data: { xp: p?.xp ?? 0, level: levelProgress(p?.xp ?? 0).level, coins: p?.coins ?? 0 },
    newAchievements: achieved,
    message: `+${gained} XP · ${d.score}/${d.total} correct`,
  };
}

export async function logHabitAction(habit: string, value = 1): Promise<ActionResult<{ total: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const safeHabit = String(habit).slice(0, 40);
  if (!safeHabit) return { ok: false, error: "Unknown habit." };
  const today = dateKey();
  await run(
    `INSERT INTO habit_logs (id, user_id, habit, date, value) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, habit, date) DO UPDATE SET value = value + excluded.value`,
    `h_${randomUUID().slice(0, 12)}`, current.user.id, safeHabit, today, Math.max(0, Number(value) || 1),
  );
  await touchStudyStreak(current.user.id);
  await awardXp(current.user.id, 5, 1);
  const row = await one<{ value: number }>("SELECT value FROM habit_logs WHERE user_id = ? AND habit = ? AND date = ?", current.user.id, safeHabit, today);
  revalidateApp();
  return { ok: true, data: { total: row?.value ?? 0 } };
}

export async function setHabitValueAction(habit: string, value: number): Promise<ActionResult<{ value: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const safeHabit = String(habit).slice(0, 40);
  if (!safeHabit) return { ok: false, error: "Unknown habit." };
  const safeValue = Math.max(0, Math.min(1000, Number(value) || 0));
  const today = dateKey();
  await run(
    `INSERT INTO habit_logs (id, user_id, habit, date, value) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, habit, date) DO UPDATE SET value = excluded.value`,
    `h_${randomUUID().slice(0, 12)}`, current.user.id, safeHabit, today, safeValue,
  );
  await touchStudyStreak(current.user.id);
  await awardXp(current.user.id, 3, 1);
  revalidateApp();
  return { ok: true, data: { value: safeValue } };
}

export async function toggleLifeTaskAction(problem: string): Promise<ActionResult<{ done: boolean }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const today = dateKey();
  const existing = await one<{ id: string; done: number }>("SELECT id, done FROM life_tasks WHERE user_id = ? AND problem = ? AND date = ?", current.user.id, problem, today);
  if (existing) {
    const done = existing.done ? 0 : 1;
    await run("UPDATE life_tasks SET done = ? WHERE id = ?", done, existing.id);
    if (done) { await awardXp(current.user.id, 10, 3); await touchStudyStreak(current.user.id); }
    await evaluateAchievements(current.user.id);
    revalidateApp();
    return { ok: true, data: { done: Boolean(done) } };
  }
  await run("INSERT INTO life_tasks (id, user_id, problem, date, done, note) VALUES (?,?,?,?,1,'')", `l_${randomUUID().slice(0, 12)}`, current.user.id, problem, today);
  await awardXp(current.user.id, 10, 3);
  await touchStudyStreak(current.user.id);
  await evaluateAchievements(current.user.id);
  revalidateApp();
  return { ok: true, data: { done: true } };
}

const goalInput = z.object({
  title: z.string().trim().min(3, "Describe the goal").max(120),
  metric: z.enum(["sessions", "minutes", "quizzes", "pages", "custom"]),
  target: z.coerce.number().min(1, "Target must be at least 1").max(10000),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("")),
});

export async function addGoalAction(input: z.infer<typeof goalInput>): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = goalInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  await run(
    "INSERT INTO goals (id, user_id, title, metric, target, current, due, created_at) VALUES (?,?,?,?,?,0,?,?)",
    `g_${randomUUID().slice(0, 12)}`, current.user.id, d.title, d.metric, d.target, d.due || null, nowIso(),
  );
  revalidateApp();
  return { ok: true, message: "Goal added." };
}

export async function updateGoalProgressAction(goalId: string, delta: number): Promise<ActionResult<{ current: number; target: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const goal = await one<{ current: number; target: number }>("SELECT current, target FROM goals WHERE id = ? AND user_id = ?", goalId, current.user.id);
  if (!goal) return { ok: false, error: "Goal not found." };
  const next = Math.max(0, Math.min(goal.target, goal.current + (Number(delta) || 0)));
  await run("UPDATE goals SET current = ? WHERE id = ? AND user_id = ?", next, goalId, current.user.id);
  if (next >= goal.target && goal.current < goal.target) { await awardXp(current.user.id, 30, 10); await evaluateAchievements(current.user.id); }
  revalidateApp();
  return { ok: true, data: { current: next, target: goal.target } };
}

export async function deleteGoalAction(goalId: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM goals WHERE id = ? AND user_id = ?", goalId, current.user.id);
  revalidateApp();
  return { ok: true };
}

const budgetInput = z.object({
  amount: z.coerce.number().positive("Amount must be greater than 0").max(1_000_000),
  kind: z.enum(["expense", "income", "saving"]),
  category: z.string().trim().max(40).default("other"),
  note: z.string().trim().max(120).default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function addBudgetAction(input: z.infer<typeof budgetInput>): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = budgetInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  await run(
    "INSERT INTO budget (id, user_id, date, kind, category, amount, note, created_at) VALUES (?,?,?,?,?,?,?,?)",
    `b_${randomUUID().slice(0, 12)}`, current.user.id, d.date, d.kind, d.category, d.amount, d.note, nowIso(),
  );
  revalidateApp();
  return { ok: true };
}

export async function deleteBudgetAction(id: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM budget WHERE id = ? AND user_id = ?", id, current.user.id);
  revalidateApp();
  return { ok: true };
}

const examInput = z.object({
  title: z.string().trim().min(2, "Name the exam").max(100),
  subject: z.string().trim().min(1, "Pick a subject").max(60),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date"),
  syllabus: z.string().trim().max(2000).default(""),
});

export async function addExamAction(input: z.infer<typeof examInput>): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = examInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const syllabus = d.syllabus.split("\n").map((s) => s.trim()).filter(Boolean);
  await run(
    "INSERT INTO exams (id, user_id, title, subject, date, syllabus, created_at) VALUES (?,?,?,?,?,?,?)",
    `ex_${randomUUID().slice(0, 12)}`, current.user.id, d.title, d.subject, d.date, JSON.stringify(syllabus), nowIso(),
  );
  revalidateApp();
  return { ok: true, message: "Exam added. Your planner can now prioritise it." };
}

export async function deleteExamAction(id: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM exams WHERE id = ? AND user_id = ?", id, current.user.id);
  revalidateApp();
  return { ok: true };
}

const settingsInput = z.object({
  focus_target: z.coerce.number().int().min(15).max(480),
  distraction_budget: z.coerce.number().int().min(0).max(1440),
});

export async function updateFocusSettingsAction(input: z.infer<typeof settingsInput>): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = settingsInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check your settings values." };
  await run("UPDATE profiles SET focus_target = ?, distraction_budget = ?, updated_at = ? WHERE user_id = ?", parsed.data.focus_target, parsed.data.distraction_budget, nowIso(), current.user.id);
  revalidateApp();
  return { ok: true, message: "Focus settings saved." };
}

export async function resetTodayPlanAction(): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM tasks WHERE user_id = ? AND date = ? AND source = 'planner'", current.user.id, dateKey());
  revalidateApp();
  return { ok: true, message: "Today's plan cleared." };
}

export async function toggleSyllabusItemAction(examId: string, index: number): Promise<ActionResult<{ done: boolean }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const exam = await one<Exam>("SELECT * FROM exams WHERE id = ? AND user_id = ?", examId, current.user.id);
  if (!exam) return { ok: false, error: "Exam not found." };
  const items = parseJson<{ text?: string; done?: boolean }[] | string[]>(exam.syllabus, []);
  if (!items[index]) return { ok: false, error: "Syllabus item not found." };
  const normalized = items.map((item) => (typeof item === "string" ? { text: item, done: false } : { text: item.text || "", done: Boolean(item.done) }));
  normalized[index].done = !normalized[index].done;
  await run("UPDATE exams SET syllabus = ? WHERE id = ? AND user_id = ?", JSON.stringify(normalized), examId, current.user.id);
  revalidatePath("/exams");
  return { ok: true, data: { done: normalized[index].done } };
}

export async function getTasksForDate(date: string): Promise<Task[]> {
  const current = await getCurrentUser();
  if (!current) return [];
  return await all<Task>("SELECT * FROM tasks WHERE user_id = ? AND date = ? ORDER BY start_min", current.user.id, date);
}

export async function getPlannerTasksAction(): Promise<Task[]> {
  const current = await getCurrentUser();
  if (!current) return [];
  const today = dateKey();
  return await all<Task>(
    "SELECT * FROM tasks WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date, start_min",
    current.user.id, addDays(today, -1), addDays(today, 20),
  );
}

export async function getWeakSubjectsAction(): Promise<string[]> {
  const current = await getCurrentUser();
  return current ? parseJson<string[]>(current.profile.weak_subjects, []) : [];
}
