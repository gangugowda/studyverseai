import Link from "next/link";
import {
  Activity, BarChart3, BookOpen, CalendarRange, Clock3, Crown, Flame, Gamepad2, GraduationCap,
  NotebookPen, RotateCcw, Rocket, Sigma, Star, Target, Timer, TrendingUp, Trophy, Zap,
} from "lucide-react";
import { requireOnboarded } from "@/lib/auth";
import { all, addDays, dateKey } from "@/lib/db";
import { levelProgress } from "@/lib/progress";
import { ACHIEVEMENTS, ACHIEVEMENT_MAP } from "@/lib/content";
import { fmtDate, fmtMinutes } from "@/lib/format";
import type { FocusSession, QuizAttempt, Task } from "@/lib/types";
import { EmptyState, ProgressRing, SectionHeading, Stat, cn } from "@/components/ui/Primitives";
import { BarSeries, LineChart, MiniBars } from "@/components/ui/Charts";

const ACH_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Rocket, Timer, Zap, Flame, Crown, Target, Gamepad2, NotebookPen, Sigma, Star, CalendarRange,
};

type FormulaRow = { formula_id: string; reps: number; lapses: number; due_date: string };
type HabitRow = { habit: string; date: string; value: number };

export default async function AnalyticsPage() {
  const { user, profile } = await requireOnboarded();
  const today = dateKey();
  const from30 = new Date(Date.now() - 29 * 86400000).toISOString();
  const focus = await all<FocusSession>("SELECT * FROM focus_sessions WHERE user_id = ? AND started_at >= ? ORDER BY started_at ASC", user.id, from30);
  const quizzes = await all<QuizAttempt>("SELECT * FROM quiz_attempts WHERE user_id = ? ORDER BY created_at ASC LIMIT 200", user.id);
  const tasks = await all<Task>("SELECT * FROM tasks WHERE user_id = ? AND date >= ? ORDER BY date", user.id, addDays(today, -13));
  const formulas = await all<FormulaRow>("SELECT formula_id, reps, lapses, due_date FROM formula_progress WHERE user_id = ?", user.id);
  const habitRows = await all<HabitRow>("SELECT habit, date, value FROM habit_logs WHERE user_id = ? AND date >= ?", user.id, addDays(today, -13));
  const achievements = await all<{ key: string; earned_at: string }>("SELECT key, earned_at FROM achievements WHERE user_id = ? ORDER BY earned_at DESC", user.id);
  const notesCount = (await all<{ user_id: string }>("SELECT user_id FROM notes WHERE user_id = ?", user.id)).length;
  const materialsCount = (await all<{ user_id: string }>("SELECT user_id FROM materials WHERE user_id = ?", user.id)).length;

  const lp = levelProgress(profile.xp);
  const focusByDay = new Map<string, number>();
  for (const f of focus) {
    const d = dateKey(new Date(f.started_at));
    focusByDay.set(d, (focusByDay.get(d) || 0) + f.minutes);
  }
  const last14 = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(today, i - 13);
    return { date: d, minutes: focusByDay.get(d) || 0 };
  });
  const totalFocus = focus.reduce((s, f) => s + f.minutes, 0);
  const activeDays = Array.from(focusByDay.values()).filter((m) => m > 0).length;
  const avgFocus = activeDays ? Math.round(totalFocus / activeDays) : 0;
  const bestDay = Array.from(focusByDay.entries()).sort((a, b) => b[1] - a[1])[0];
  const todayFocus = focusByDay.get(today) || 0;
  const distractionTotal = focus.reduce((s, f) => s + f.distractions, 0);

  const quizBySubject = new Map<string, { score: number; total: number; count: number }>();
  for (const q of quizzes) {
    const row = quizBySubject.get(q.subject || "Mixed") || { score: 0, total: 0, count: 0 };
    row.score += q.score;
    row.total += q.total;
    row.count += 1;
    quizBySubject.set(q.subject || "Mixed", row);
  }
  const subjectRows = Array.from(quizBySubject.entries())
    .map(([subject, v]) => ({ subject, pct: v.total ? Math.round((v.score / v.total) * 100) : 0, count: v.count, score: v.score, total: v.total }))
    .sort((a, b) => b.pct - a.pct);
  const quizTotal = quizzes.reduce((s, q) => s + q.total, 0);
  const quizScore = quizzes.reduce((s, q) => s + q.score, 0);
  const quizPct = quizTotal ? Math.round((quizScore / quizTotal) * 100) : 0;
  const recentQuizzes = quizzes.slice(-12);

  const taskDays = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(today, i - 6);
    const dayTasks = tasks.filter((t) => t.date === d);
    return { date: d, total: dayTasks.length, done: dayTasks.filter((t) => t.done).length };
  });
  const taskTotal = taskDays.reduce((s, d) => s + d.total, 0);
  const taskDone = taskDays.reduce((s, d) => s + d.done, 0);

  const mastered = formulas.filter((f) => f.reps >= 2).length;
  const learning = formulas.filter((f) => f.reps > 0 && f.reps < 2).length;
  const due = formulas.filter((f) => f.due_date <= today).length;
  const lapses = formulas.reduce((s, f) => s + f.lapses, 0);

  const habitAgg = new Map<string, { total: number; days: number }>();
  for (const h of habitRows) {
    const row = habitAgg.get(h.habit) || { total: 0, days: 0 };
    row.total += h.value;
    row.days += 1;
    habitAgg.set(h.habit, row);
  }
  const habitList = Array.from(habitAgg.entries()).sort((a, b) => b[1].days - a[1].days);
  const habitDays = new Set(habitRows.map((h) => h.date)).size;

  const own = new Set(achievements.map((a) => a.key));
  const momentum = Math.round(
    Math.min(100, activeDays * 3) * 0.3 +
    quizPct * 0.25 +
    (taskTotal ? (taskDone / taskTotal) * 100 : 0) * 0.25 +
    Math.min(100, (mastered / Math.max(1, formulas.length || 1)) * 100) * 0.2,
  );

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="chip"><BarChart3 className="h-3 w-3" /> Analytics</span>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">Evidence, not vibes.</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Every number on this page comes from actions you logged in STUDYVERSE. No inflated estimates, no invented study hours.</p>
        </div>
        <Link href="/focus" className="btn-primary"><Timer className="h-4 w-4" /> Add focus time</Link>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Focus · 30 days" value={fmtMinutes(totalFocus)} hint={`${activeDays} active day${activeDays === 1 ? "" : "s"}`} icon={<Timer className="h-4 w-4" />} accent="violet" />
        <Stat label="Quiz accuracy" value={`${quizPct}%`} hint={`${quizScore}/${quizTotal} correct`} icon={<Target className="h-4 w-4" />} accent="emerald" />
        <Stat label="Tasks · 7 days" value={`${taskDone}/${taskTotal}`} hint={taskTotal ? `${Math.round((taskDone / taskTotal) * 100)}% complete` : "No blocks planned"} icon={<CalendarRange className="h-4 w-4" />} accent="amber" />
        <Stat label="Level" value={lp.level} hint={`${profile.xp.toLocaleString()} XP · ${lp.pct}%`} icon={<TrendingUp className="h-4 w-4" />} accent="blue" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <section className="card p-5">
          <SectionHeading title="Focus minutes" subtitle="Last 14 days — only completed or ended sessions" action={<span className="chip !px-2 !text-[9px]">{avgFocus} min avg / active day</span>} />
          <BarSeries
            data={last14.map((d) => ({ label: fmtDate(d.date, { weekday: "short" }).slice(0, 2), value: d.minutes }))}
            height={150}
            suffix="m"
            emptyLabel="No focus sessions yet"
          />
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-line/50 bg-white/[0.03] p-2"><p className="text-[9px] text-muted">Today</p><p className="text-xs font-bold">{fmtMinutes(todayFocus)}</p></div>
            <div className="rounded-xl border border-line/50 bg-white/[0.03] p-2"><p className="text-[9px] text-muted">Best day</p><p className="text-xs font-bold">{bestDay ? fmtMinutes(bestDay[1]) : "—"}</p></div>
            <div className="rounded-xl border border-line/50 bg-white/[0.03] p-2"><p className="text-[9px] text-muted">Distractions</p><p className="text-xs font-bold">{distractionTotal}</p></div>
          </div>
        </section>

        <section className="card flex flex-col items-center justify-center p-5 text-center">
          <p className="label-text">Momentum score</p>
          <div className="mt-2">
            <ProgressRing value={momentum} size={150} stroke={11}>
              <span className="text-3xl font-extrabold">{momentum}</span>
              <span className="text-[9px] uppercase tracking-wider text-muted">out of 100</span>
            </ProgressRing>
          </div>
          <p className="mt-3 max-w-xs text-[11px] leading-relaxed text-muted">
            A weighted blend of active focus days, quiz accuracy, task completion and formula mastery. It is a reflection of recent inputs, not a prediction of marks.
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            <span className="chip !px-2 !py-0.5 !text-[9px]"><Flame className="h-3 w-3" /> {profile.streak}-day streak</span>
            <span className="chip !px-2 !py-0.5 !text-[9px]"><Trophy className="h-3 w-3" /> {achievements.length} badges</span>
          </div>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <SectionHeading title="Quiz accuracy by subject" subtitle="Across every game and practice set" />
          {subjectRows.length === 0 ? (
            <EmptyState icon={<Gamepad2 className="h-5 w-5" />} title="No quiz data yet" description="Play a quiz battle, speed test or exam practice set to unlock this breakdown." action={<Link href="/games" className="btn-primary btn-sm">Open games</Link>} />
          ) : (
            <div className="space-y-3">
              {subjectRows.slice(0, 8).map((s) => (
                <div key={s.subject}>
                  <div className="flex justify-between text-[11px]"><span className="font-medium">{s.subject}</span><span className="text-muted">{s.pct}% · {s.score}/{s.total} · {s.count} set{s.count === 1 ? "" : "s"}</span></div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10"><div className={cn("h-full rounded-full bg-gradient-to-r", s.pct >= 75 ? "from-emerald-400 to-teal-400" : s.pct >= 50 ? "from-violet-400 to-blue-400" : "from-amber-400 to-orange-400")} style={{ width: `${s.pct}%` }} /></div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card p-5">
          <SectionHeading title="Quiz trend" subtitle="Score percentage of your last 12 attempts" action={<MiniBars values={recentQuizzes.map((q) => (q.total ? Math.round((q.score / q.total) * 100) : 0))} />} />
          <LineChart
            points={recentQuizzes.map((q) => (q.total ? Math.round((q.score / q.total) * 100) : 0))}
            labels={recentQuizzes.length ? [fmtDate(recentQuizzes[0].created_at, { day: "numeric", month: "short" }), fmtDate(recentQuizzes[recentQuizzes.length - 1].created_at, { day: "numeric", month: "short" })] : []}
            height={170}
            suffix="%"
          />
          <p className="mt-2 text-[10px] text-muted">Recent attempts, oldest to newest. A dip after a hard topic is information, not a verdict.</p>
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card p-5">
          <SectionHeading title="Task completion" subtitle="Last 7 days of planned blocks" />
          <div className="space-y-2">
            {taskDays.map((d) => {
              const p = d.total ? Math.round((d.done / d.total) * 100) : 0;
              return (
                <div key={d.date}>
                  <div className="flex justify-between text-[11px]"><span className="text-muted">{fmtDate(d.date, { weekday: "short", day: "numeric" })}</span><span className="font-semibold">{d.total ? `${d.done}/${d.total}` : "—"}</span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-400" style={{ width: `${p}%` }} /></div>
                </div>
              );
            })}
          </div>
          {taskTotal === 0 ? <p className="mt-3 text-center text-[11px] text-muted">Generate a planner week to start tracking completion.</p> : null}
        </section>

        <section className="card p-5">
          <SectionHeading title="Formula retention" subtitle="Spaced repetition across the vault" action={<Link href="/formulas" className="text-xs font-semibold text-violet-300">Review</Link>} />
          <div className="flex items-center gap-4">
            <ProgressRing value={formulas.length ? Math.round((mastered / formulas.length) * 100) : 0} size={112} stroke={9}>
              <span className="text-xl font-extrabold">{formulas.length ? Math.round((mastered / formulas.length) * 100) : 0}%</span>
              <span className="text-[8px] uppercase tracking-wider text-muted">mastered</span>
            </ProgressRing>
            <div className="flex-1 space-y-2 text-[11px]">
              <div className="flex justify-between"><span className="text-muted">Mastered (2+ recalls)</span><span className="font-bold text-emerald-300">{mastered}</span></div>
              <div className="flex justify-between"><span className="text-muted">Learning</span><span className="font-bold text-amber-300">{learning}</span></div>
              <div className="flex justify-between"><span className="text-muted">Due now</span><span className="font-bold text-violet-300">{due}</span></div>
              <div className="flex justify-between"><span className="text-muted">Lapses logged</span><span className="font-bold text-rose-300">{lapses}</span></div>
            </div>
          </div>
          {formulas.length === 0 ? <p className="mt-3 text-center text-[11px] text-muted">Review a formula card to start building retention data.</p> : null}
        </section>

        <section className="card p-5">
          <SectionHeading title="Habit consistency" subtitle="Days logged in the last 14" />
          {habitList.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line/60 px-3 py-5 text-center text-[11px] text-muted">No habit logs yet. Tap a habit on the dashboard to start.</p>
          ) : (
            <div className="space-y-2.5">
              {habitList.slice(0, 6).map(([habit, v]) => (
                <div key={habit}>
                  <div className="flex justify-between text-[11px] capitalize"><span className="font-medium">{habit}</span><span className="text-muted">{v.days}/14 days · {v.total} total</span></div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-blue-400" style={{ width: `${Math.min(100, (v.days / 14) * 100)}%` }} /></div>
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-[10px] text-muted">{habitDays} distinct habit day{habitDays === 1 ? "" : "s"} logged in this window.</p>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <section className="card p-5">
          <SectionHeading title="Achievements" subtitle={`${achievements.length} of ${ACHIEVEMENTS.length} unlocked`} />
          <div className="grid gap-2 sm:grid-cols-2">
            {ACHIEVEMENTS.map((a) => {
              const Icon = ACH_ICONS[a.icon] || Star;
              const unlocked = own.has(a.key);
              const earned = achievements.find((x) => x.key === a.key);
              return (
                <div key={a.key} className={cn("flex items-center gap-2.5 rounded-xl border p-2.5", unlocked ? "border-amber-400/25 bg-amber-400/5" : "border-line/40 bg-white/[0.02] opacity-60")}>
                  <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl", unlocked ? "bg-gradient-to-br from-amber-400/25 to-orange-500/10 text-amber-300" : "bg-white/5 text-muted")}><Icon className="h-4 w-4" /></span>
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-bold">{a.name}</p>
                    <p className="truncate text-[9px] text-muted">{unlocked && earned ? `Earned ${fmtDate(earned.earned_at, { day: "numeric", month: "short" })}` : ACHIEVEMENT_MAP[a.key]?.description ?? a.description}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="space-y-4">
          <section className="card p-5">
            <SectionHeading title="Your content" subtitle="What you have built so far" />
            <div className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-xl border border-line/50 bg-white/[0.03] p-3"><BookOpen className="mx-auto h-4 w-4 text-violet-300" /><p className="mt-1 text-lg font-bold">{notesCount}</p><p className="text-[9px] text-muted">Notes</p></div>
              <div className="rounded-xl border border-line/50 bg-white/[0.03] p-3"><Activity className="mx-auto h-4 w-4 text-blue-300" /><p className="mt-1 text-lg font-bold">{materialsCount}</p><p className="text-[9px] text-muted">Video/audio uploads</p></div>
              <div className="rounded-xl border border-line/50 bg-white/[0.03] p-3"><RotateCcw className="mx-auto h-4 w-4 text-amber-300" /><p className="mt-1 text-lg font-bold">{quizzes.length}</p><p className="text-[9px] text-muted">Quiz attempts</p></div>
              <div className="rounded-xl border border-line/50 bg-white/[0.03] p-3"><GraduationCap className="mx-auto h-4 w-4 text-emerald-300" /><p className="mt-1 text-lg font-bold">{focus.length}</p><p className="text-[9px] text-muted">Focus sessions</p></div>
            </div>
          </section>

          <section className="rounded-2xl border border-line/60 bg-white/[0.025] p-4">
            <p className="flex items-center gap-2 text-xs font-bold"><Clock3 className="h-4 w-4 text-violet-300" /> How to read this</p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
              More minutes are not automatically better. Look for a stable weekly rhythm, improving quiz accuracy after revision, and formulas you can recall without hints.
              If a metric makes you anxious, ignore it for a week and focus on the daily action instead.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
