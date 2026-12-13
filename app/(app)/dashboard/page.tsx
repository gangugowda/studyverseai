import Link from "next/link";
import {
  ArrowRight, BarChart3, BookOpen, Bot, CalendarRange, Coins, Crown, Flame, Gamepad2, GraduationCap,
  ListTodo, NotebookPen, Play, RotateCcw, Rocket, Sigma, Sparkles, Star, Target, Timer, TrendingUp, Zap,
} from "lucide-react";
import { requireOnboarded } from "@/lib/auth";
import { all, dateKey, addDays, parseJson } from "@/lib/db";
import { levelProgress, dueRevisionCount } from "@/lib/progress";
import { LIFE_PROBLEMS, ACHIEVEMENT_MAP } from "@/lib/content";
import { aiStatus } from "@/lib/ai";
import { daysUntil, dayOfYear, fmtDate, fmtMinutes, greeting, pct, relDay } from "@/lib/format";
import type { Exam, FocusSession, LifeTask, QuizAttempt, Task } from "@/lib/types";
import { ProgressRing, SectionHeading, Stat, EmptyState } from "@/components/ui/Primitives";
import { BarSeries, MiniBars } from "@/components/ui/Charts";
import { TodayTasks } from "@/components/dashboard/TodayTasks";
import { HabitStrip } from "@/components/dashboard/HabitStrip";
import { DailyChallenge } from "@/components/dashboard/DailyChallenge";

const ACH_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Rocket, Timer, Zap, Flame, Crown, Target, Gamepad2, NotebookPen, Sigma, Star, CalendarRange,
};

export default async function DashboardPage() {
  const { user, profile } = await requireOnboarded();
  const today = dateKey();
  const weekAgo = addDays(today, -6);
  const tasks = await all<Task>("SELECT * FROM tasks WHERE user_id = ? AND date = ? ORDER BY start_min", user.id, today);
  const exams = await all<Exam>("SELECT * FROM exams WHERE user_id = ? AND date >= ? ORDER BY date ASC LIMIT 4", user.id, today);
  const focusRows = await all<FocusSession>("SELECT * FROM focus_sessions WHERE user_id = ? AND started_at >= ? ORDER BY started_at DESC", user.id, new Date(Date.now() - 7 * 86400000).toISOString());
  const attempts = await all<QuizAttempt>("SELECT * FROM quiz_attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 5", user.id);
  const achievedRows = await all<{ key: string; earned_at: string }>("SELECT key, earned_at FROM achievements WHERE user_id = ? ORDER BY earned_at DESC LIMIT 6", user.id);
  const habits = await all<{ habit: string; date: string; value: number }>("SELECT habit, date, value FROM habit_logs WHERE user_id = ? AND date >= ?", user.id, weekAgo);
  const due = await dueRevisionCount(user.id);
  const weak = parseJson<string[]>(profile.weak_subjects, []);
  const lp = levelProgress(profile.xp);
  const ai = aiStatus();

  const todayFocus = focusRows.filter((f) => dateKey(new Date(f.started_at)) === today).reduce((s, f) => s + f.minutes, 0);
  const doneTasks = tasks.filter((t) => t.done).length;
  const focusPct = pct(todayFocus, profile.focus_target);
  const habitToday: Record<string, number> = {};
  for (const h of habits) if (h.date === today) habitToday[h.habit] = h.value;

  const weekly = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(today, i - 6);
    const minutes = focusRows.filter((f) => dateKey(new Date(f.started_at)) === d).reduce((s, f) => s + f.minutes, 0);
    return { label: new Date(d + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 2), value: minutes };
  });

  const lifeProblem = LIFE_PROBLEMS[dayOfYear() % LIFE_PROBLEMS.length];
  const lifeRows = await all<LifeTask>("SELECT * FROM life_tasks WHERE user_id = ? AND problem = ? AND date = ?", user.id, lifeProblem.key, today);
  const lifeDone = lifeRows.some((t) => t.done);

  const nearestExam = exams[0];
  const suggestions: { icon: React.ComponentType<{ className?: string }>; text: string; href: string; cta: string }[] = [];
  if (due > 0) suggestions.push({ icon: RotateCcw, text: `${due} formula ${due === 1 ? "review is" : "reviews are"} due. A 4-minute recall sprint will clear the queue.`, href: "/formulas", cta: "Review now" });
  if (nearestExam) suggestions.push({ icon: GraduationCap, text: `${nearestExam.title} is ${relDay(nearestExam.date).toLowerCase()}. Try one timed practice set this week.`, href: "/exams", cta: "Practice" });
  if (weak.length) suggestions.push({ icon: Target, text: `You marked ${weak[0]} as tricky. One targeted block today beats a long unfocused session.`, href: `/tutor?q=${encodeURIComponent(`Explain a confusing ${weak[0]} topic simply`)}`, cta: "Ask Sage" });
  if (tasks.some((t) => !t.done)) suggestions.push({ icon: ListTodo, text: tasks.some((t) => !t.done) ? `${tasks.filter((t) => !t.done).length} blocks remain today. Start with the smallest one — momentum first.` : "", href: "/planner", cta: "Open day" });
  if (!suggestions.length) suggestions.push({ icon: Sparkles, text: "You're on track. Lock in the day with a 5-question speed test and keep the streak alive.", href: "/games", cta: "Play now" });

  const weekMinutes = weekly.reduce((s, d) => s + d.value, 0);
  const avgQuiz = attempts.length ? Math.round((attempts.reduce((s, a) => s + (a.total ? (a.score / a.total) * 100 : 0), 0) / attempts.length)) : 0;

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</span>
            {profile.streak > 0 ? <span className="chip !border-amber-400/30 !bg-amber-400/10 !text-amber-200"><Flame className="h-3 w-3" /> {profile.streak}-day streak</span> : null}
          </div>
          <h1 className="mt-2.5 text-2xl font-extrabold tracking-tight sm:text-3xl">
            {greeting()}, <span className="gradient-text">{user.name.split(" ")[0]}</span>
          </h1>
          <p className="mt-1 text-sm text-muted">Small steps, compounding. Here's your universe today.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/focus" className="btn-primary"><Play className="h-4 w-4" /> Start focus</Link>
          <Link href="/tutor" className="btn-ghost"><Bot className="h-4 w-4" /> Ask Sage</Link>
        </div>
      </header>

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        <section className="card relative overflow-hidden p-5 sm:p-6">
          <div className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-violet-600/25 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-20 left-10 h-40 w-40 rounded-full bg-blue-500/15 blur-3xl" />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center">
            <ProgressRing value={focusPct} size={148} stroke={11}>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">Focus</span>
              <span className="text-2xl font-extrabold">{fmtMinutes(todayFocus)}</span>
              <span className="text-[10px] text-muted">of {fmtMinutes(profile.focus_target)}</span>
            </ProgressRing>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip !bg-emerald-400/10 !border-emerald-400/25 !text-emerald-200"><TrendingUp className="h-3 w-3" /> Level {lp.level}</span>
                <span className="text-[11px] text-muted">{lp.needed - lp.into} XP to level {lp.level + 1}</span>
              </div>
              <h2 className="mt-2 text-lg font-bold">Today's study goal</h2>
              <p className="mt-1 text-sm text-muted">
                {focusPct >= 100 ? "Daily focus target smashed. Anything else today is a bonus — protect your energy." : focusPct >= 50 ? "You're past halfway. One more focused block would seal the day." : todayFocus > 0 ? "Good start. Keep the next block phone-free and you'll hit target." : "No focused minutes yet. A 25-minute Pomodoro is enough to change the day."}
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-line/50 bg-white/[0.03] px-2 py-2">
                  <p className="text-lg font-bold">{doneTasks}<span className="text-xs font-medium text-muted">/{tasks.length}</span></p>
                  <p className="text-[10px] text-muted">Tasks done</p>
                </div>
                <div className="rounded-xl border border-line/50 bg-white/[0.03] px-2 py-2">
                  <p className="text-lg font-bold">{Math.round(weekMinutes / 60 * 10) / 10}<span className="text-xs font-medium text-muted">h</span></p>
                  <p className="text-[10px] text-muted">This week</p>
                </div>
                <div className="rounded-xl border border-line/50 bg-white/[0.03] px-2 py-2">
                  <p className="text-lg font-bold">{avgQuiz}<span className="text-xs font-medium text-muted">%</span></p>
                  <p className="text-[10px] text-muted">Recent quiz avg</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="card flex flex-col p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-blue-500 text-white"><Sparkles className="h-4 w-4" /></span>
              <div>
                <h2 className="text-sm font-bold">Sage's companion notes</h2>
                <p className="text-[10px] text-muted">Rule-based nudges from your data</p>
              </div>
            </div>
            {!ai.configured ? <span className="chip !border-amber-400/30 !bg-amber-400/10 !px-2 !text-[9px] !text-amber-200">AI: setup needed</span> : <span className="chip !border-emerald-400/30 !bg-emerald-400/10 !px-2 !text-[9px] !text-emerald-200">AI live</span>}
          </div>
          <div className="mt-3 flex-1 space-y-2">
            {suggestions.slice(0, 3).map((s, i) => {
              const Icon = s.icon;
              return (
                <Link key={i} href={s.href} className="group flex items-start gap-2.5 rounded-xl border border-line/40 bg-white/[0.025] p-2.5 transition-colors hover:border-violet-400/40 hover:bg-white/[0.05]">
                  <span className="mt-0.5 rounded-lg bg-violet-500/15 p-1.5 text-violet-300"><Icon className="h-3.5 w-3.5" /></span>
                  <span className="flex-1">
                    <span className="block text-xs leading-snug text-ink/90">{s.text}</span>
                    <span className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-violet-300">{s.cta} <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" /></span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Streak" value={<>{profile.streak}<span className="text-sm font-medium text-muted"> days</span></>} hint={`Best ${profile.best_streak} days`} icon={<Flame className="h-4 w-4" />} accent="amber" />
        <Stat label="Focus today" value={fmtMinutes(todayFocus)} hint={`Target ${fmtMinutes(profile.focus_target)}`} icon={<Timer className="h-4 w-4" />} accent="violet" />
        <Stat label="XP" value={profile.xp.toLocaleString()} hint={`Level ${lp.level} · ${lp.pct}%`} icon={<Zap className="h-4 w-4" />} accent="blue" />
        <Stat label="Coins" value={profile.coins} hint="Earned by showing up" icon={<Coins className="h-4 w-4" />} accent="emerald" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <section className="card p-5">
            <SectionHeading title="Today's timetable" subtitle="Tap the circle to complete a block" action={<Link href="/planner" className="text-xs font-semibold text-violet-300">Full planner</Link>} />
            <TodayTasks tasks={tasks} date={today} />
          </section>

          <section className="card p-5">
            <SectionHeading title="Focus rhythm" subtitle="Focused minutes over the last 7 days" action={<Link href="/analytics" className="text-xs font-semibold text-violet-300">Analytics</Link>} />
            <div className="flex items-end justify-between gap-4">
              <div className="flex-1"><BarSeries data={weekly} height={120} suffix="m" /></div>
              <div className="hidden shrink-0 rounded-xl border border-line/50 bg-white/[0.03] p-3 text-center sm:block">
                <MiniBars values={weekly.map((w) => w.value)} />
                <p className="mt-2 text-[10px] text-muted">7-day total</p>
                <p className="text-sm font-bold">{fmtMinutes(weekMinutes)}</p>
              </div>
            </div>
          </section>

          <section className="card p-5">
            <SectionHeading title="Recent achievements" subtitle="Proof that tiny reps stack up" action={<Link href="/analytics" className="text-xs font-semibold text-violet-300">See all</Link>} />
            {achievedRows.length ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {achievedRows.slice(0, 4).map((a) => {
                  const def = ACHIEVEMENT_MAP[a.key];
                  const Icon = ACH_ICONS[def?.icon || "Star"] || Star;
                  return (
                    <div key={a.key} className="flex items-center gap-3 rounded-xl border border-line/50 bg-white/[0.03] p-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-amber-400/25 to-orange-500/10 text-amber-300"><Icon className="h-4 w-4" /></span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold">{def?.name ?? a.key}</p>
                        <p className="truncate text-[10px] text-muted">{def?.description ?? "Achievement unlocked"}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <EmptyState icon={<Star className="h-5 w-5" />} title="Your trophy shelf is waiting" description="Finish a focus session or quiz to unlock your first achievement." action={<Link href="/focus" className="btn-primary btn-sm">Start focusing</Link>} />
            )}
          </section>
        </div>

        <div className="space-y-4">
          <section className="card p-5">
            <SectionHeading title="Exam countdown" subtitle="Plan backwards from the date" action={<Link href="/exams" className="text-xs font-semibold text-violet-300">Centre</Link>} />
            {exams.length ? (
              <div className="space-y-2">
                {exams.map((e) => {
                  const d = daysUntil(e.date);
                  return (
                    <Link key={e.id} href="/exams" className="flex items-center justify-between gap-3 rounded-xl border border-line/50 bg-white/[0.03] p-3 transition-colors hover:border-violet-400/40">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{e.title}</p>
                        <p className="text-[11px] text-muted">{e.subject} · {fmtDate(e.date, { day: "numeric", month: "short" })}</p>
                      </div>
                      <div className={`shrink-0 rounded-lg px-2.5 py-1 text-center ${d <= 3 ? "bg-rose-500/15 text-rose-200" : d <= 10 ? "bg-amber-500/15 text-amber-200" : "bg-violet-500/15 text-violet-200"}`}>
                        <p className="text-base font-bold leading-none">{d < 0 ? 0 : d}</p>
                        <p className="text-[8px] uppercase tracking-wider">days</p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <EmptyState icon={<GraduationCap className="h-5 w-5" />} title="No exams added" description="Add your dates so the planner can prioritise your subjects." action={<Link href="/exams" className="btn-ghost btn-sm">Add exam</Link>} />
            )}
          </section>

          <section className="card p-5">
            <SectionHeading title="Habit pulse" subtitle="Tap to log — 5 XP each" />
            <HabitStrip values={habitToday} />
          </section>

          <section><DailyChallenge problem={lifeProblem} done={lifeDone} /></section>

          <section className="card p-5">
            <SectionHeading title="Quick launch" />
            <div className="grid grid-cols-4 gap-2">
              {[
                { href: "/games", label: "Games", icon: Gamepad2 },
                { href: "/notes", label: "Notes", icon: BookOpen },
                { href: "/formulas", label: "Formulas", icon: Sigma },
                { href: "/analytics", label: "Stats", icon: BarChart3 },
                { href: "/music", label: "Music", icon: Zap },
                { href: "/video-notes", label: "Video", icon: Play },
                { href: "/upgrade", label: "Upgrade", icon: Sparkles },
                { href: "/planner", label: "Plan", icon: CalendarRange },
              ].map((q) => {
                const Icon = q.icon;
                return (
                  <Link key={q.href} href={q.href} className="flex flex-col items-center gap-1.5 rounded-xl border border-line/40 bg-white/[0.025] py-2.5 text-[10px] font-medium text-muted transition-colors hover:border-violet-400/40 hover:text-ink">
                    <Icon className="h-4 w-4 text-violet-300" /> {q.label}
                  </Link>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
