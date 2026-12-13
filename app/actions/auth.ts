"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { checkLoginRate, clearLoginRate, createSession, createUser, getCurrentUser, verifyPassword, destroySession } from "@/lib/auth";
import { one, run, nowIso, StorageConfigError } from "@/lib/db";
import { evaluateAchievements } from "@/lib/progress";
import type { ActionResult } from "@/lib/types";

export type AuthState = { error?: string; fieldErrors?: Record<string, string>; ok?: boolean };

const signupSchema = z.object({
  name: z.string().trim().min(2, "Enter your name (at least 2 characters)").max(60),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(100)
    .regex(/[A-Za-z]/, "Include at least one letter")
    .regex(/[0-9]/, "Include at least one number"),
});

export async function signupAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const confirm = String(formData.get("confirm") || "");
  const parsed = signupSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] = issue.message;
    return { error: "Please fix the highlighted fields.", fieldErrors };
  }
  if (parsed.data.password !== confirm) return { fieldErrors: { confirm: "Passwords do not match" }, error: "Passwords do not match." };

  let existing: { id: string } | undefined;
  try {
    existing = await one<{ id: string }>("SELECT id FROM users WHERE email = ?", parsed.data.email);
  } catch (err) {
    if (err instanceof StorageConfigError) return { error: err.message };
    return { error: "We could not create your account. Please try again." };
  }
  if (existing) return { error: "An account with this email already exists. Try signing in." };

  try {
    const id = await createUser(parsed.data.email, parsed.data.password, parsed.data.name);
    await createSession(id);
    await evaluateAchievements(id);
  } catch (err) {
    if (err instanceof StorageConfigError) return { error: err.message };
    return { error: "We could not create your account. Please try again." };
  }
  redirect("/onboarding");
}

export async function loginAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") || "").trim().toLowerCase();
  const password = String(formData.get("password") || "");
  const next = String(formData.get("next") || "/dashboard");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  if (!email || !password) return { error: "Enter your email and password." };
  let row: { id: string; password_hash: string; onboarding: number } | undefined;
  try {
    if (!await checkLoginRate(`login:${email}`)) return { error: "Too many attempts. Please wait 15 minutes and try again." };
    row = await one<{ id: string; password_hash: string; onboarding: number }>(
      `SELECT u.id, u.password_hash, p.onboarded AS onboarding FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.email = ?`,
      email,
    );
    if (!row || !verifyPassword(password, row.password_hash)) {
      return { error: "Email or password is incorrect." };
    }
    await clearLoginRate(`login:${email}`);
    await createSession(row.id);
  } catch (err) {
    if (err instanceof StorageConfigError) return { error: err.message };
    return { error: "Sign in is temporarily unavailable. Please try again." };
  }
  redirect(row.onboarding ? safeNext : "/onboarding");
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/");
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const profileSchema = z.object({
  age: z.coerce.number().int().min(10, "Age must be between 10 and 80").max(80, "Age must be between 10 and 80"),
  grade: z.string().trim().min(1, "Select or enter your class/year").max(40),
  institution: z.string().trim().max(120),
  board: z.string().trim().max(80),
  language: z.string().trim().min(1).max(40),
  wake_time: z.string().regex(HHMM, "Use HH:MM (24-hour)"),
  sleep_time: z.string().regex(HHMM, "Use HH:MM (24-hour)"),
  school_start: z.string().regex(HHMM, "Use HH:MM (24-hour)"),
  school_end: z.string().regex(HHMM, "Use HH:MM (24-hour)"),
  study_hours: z.coerce.number().min(0.5, "At least 30 minutes").max(12, "Maximum 12 hours"),
  screen_time: z.coerce.number().min(0).max(24),
  goals: z.string().trim().max(500).default(""),
  weak_chapters: z.string().trim().max(300).default(""),
  subjects: z.array(z.string().trim().min(1).max(60)).min(1, "Pick at least one subject").max(20),
  weak_subjects: z.array(z.string().trim().min(1).max(60)).max(20),
});

export async function saveProfileAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  let current: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    current = await getCurrentUser();
  } catch (err) {
    if (err instanceof StorageConfigError) return { error: err.message };
    return { error: "We could not save your profile. Please try again." };
  }
  if (!current) return { error: "Your session expired. Please sign in again." };

  const parsed = profileSchema.safeParse({
    age: formData.get("age"),
    grade: formData.get("grade"),
    institution: formData.get("institution") ?? "",
    board: formData.get("board") ?? "",
    language: formData.get("language") ?? "English",
    wake_time: formData.get("wake_time") ?? "07:00",
    sleep_time: formData.get("sleep_time") ?? "23:00",
    school_start: formData.get("school_start") ?? "08:30",
    school_end: formData.get("school_end") ?? "14:30",
    study_hours: formData.get("study_hours"),
    screen_time: formData.get("screen_time") ?? 4,
    goals: formData.get("goals") ?? "",
    weak_chapters: formData.get("weak_chapters") ?? "",
    subjects: formData.getAll("subjects"),
    weak_subjects: formData.getAll("weak_subjects"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] = issue.message;
    return { error: "Please check the highlighted fields.", fieldErrors };
  }
  if (parsed.data.sleep_time <= parsed.data.wake_time) {
    return { fieldErrors: { sleep_time: "Sleep time should be after wake-up time" }, error: "Your sleep and wake times don't leave a valid day." };
  }
  const d = parsed.data;
  const wasOnboarded = current.profile.onboarded;
  try {
    await run(
      `UPDATE profiles SET age=?, grade=?, institution=?, board=?, language=?, wake_time=?, sleep_time=?,
        school_start=?, school_end=?, study_hours=?, screen_time=?, goals=?, weak_chapters=?, subjects=?, weak_subjects=?,
        onboarded=1, updated_at=? WHERE user_id=?`,
      d.age, d.grade, d.institution, d.board, d.language, d.wake_time, d.sleep_time,
      d.school_start, d.school_end, d.study_hours, d.screen_time, d.goals, d.weak_chapters,
      JSON.stringify(d.subjects), JSON.stringify(d.weak_subjects), nowIso(), current.user.id,
    );

    // Optional initial exam rows (onboarding form)
    const subjects = formData.getAll("exam_subject").map(String);
    const titles = formData.getAll("exam_title").map(String);
    const dates = formData.getAll("exam_date").map(String);
    for (let i = 0; i < Math.min(subjects.length, 3); i++) {
      if (!titles[i] || !dates[i] || !subjects[i]) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dates[i])) continue;
      await run(
        "INSERT INTO exams (id, user_id, title, subject, date, syllabus, created_at) VALUES (?,?,?,?,?,?,?)",
        `ex_${crypto.randomUUID().slice(0, 12)}`, current.user.id, titles[i].slice(0, 100), subjects[i].slice(0, 60), dates[i], "[]", nowIso(),
      );
    }

    await evaluateAchievements(current.user.id);
    revalidatePath("/", "layout");
  } catch (err) {
    if (err instanceof StorageConfigError) return { error: err.message };
    return { error: "We could not save your profile. Please try again." };
  }
  if (!wasOnboarded) redirect("/dashboard");
  return { ok: true };
}

export async function setThemeAction(theme: "dark" | "light"): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Not signed in" };
  try {
    await run("UPDATE profiles SET theme = ?, updated_at = ? WHERE user_id = ?", theme, nowIso(), current.user.id);
    const store = await cookies();
    store.set("sv_theme", theme, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    revalidatePath("/", "layout");
  } catch { return { ok: false, error: "Could not save your theme. Please try again." }; }
  return { ok: true };
}
