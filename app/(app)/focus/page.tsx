import { requireOnboarded } from "@/lib/auth";
import { all, dateKey, addDays } from "@/lib/db";
import type { FocusSession, Task } from "@/lib/types";
import { FocusTimer } from "@/components/focus/FocusTimer";
import { fmtDate, fmtMinutes } from "@/lib/format";

export default async function FocusPage({ searchParams }: { searchParams: Promise<{ task?: string; subject?: string; minutes?: string }> }) {
  const { user, profile } = await requireOnboarded();
  const sp = await searchParams;
  const today = dateKey();
  const sessions = await all<FocusSession>("SELECT * FROM focus_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 40", user.id);
  const tasks = await all<Task>("SELECT * FROM tasks WHERE user_id = ? AND date = ? AND kind IN ('study','revision','exam-prep') ORDER BY start_min", user.id, today);
  const todaySessions = sessions.filter((s) => dateKey(new Date(s.started_at)) === today);
  const todayMinutes = todaySessions.reduce((s, f) => s + f.minutes, 0);
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(today, i - 6);
    return { date: d, minutes: sessions.filter((s) => dateKey(new Date(s.started_at)) === d).reduce((sum, f) => sum + f.minutes, 0) };
  });

  return (
    <div className="space-y-5">
      <header>
        <span className="chip">Focus Guardian</span>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">Protect the next 25 minutes.</h1>
        <p className="mt-1 text-sm text-muted">Phone in another room, one tab, one task. The rest of the universe can wait.</p>
      </header>

      <FocusTimer
        task={sp.task ?? ""}
        subject={sp.subject ?? ""}
        presetMinutes={Number(sp.minutes) || 25}
        target={profile.focus_target}
        todayMinutes={todayMinutes}
        streak={profile.streak}
        tasks={tasks.map((t) => ({ id: t.id, title: t.title, subject: t.subject }))}
        todaySessionCount={todaySessions.length}
        distractionBudget={profile.distraction_budget}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="text-sm font-bold">Session history</h2>
          <p className="text-[11px] text-muted">Only completed or deliberately ended sessions are logged.</p>
          <div className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
            {sessions.length === 0 ? <p className="py-6 text-center text-xs text-muted">No sessions yet. Your first 25 minutes unlocks the Deep Diver badge.</p> : sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 rounded-xl border border-line/50 bg-white/[0.025] px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium">{s.task || s.subject || "Focus session"}</p>
                  <p className="text-[10px] text-muted">{fmtDate(new Date(s.started_at), { day: "numeric", month: "short" })} · {new Date(s.started_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {s.distractions > 0 ? <span className="text-[9px] text-amber-300">{s.distractions} distractions</span> : null}
                  <span className="rounded-lg bg-violet-500/15 px-2 py-1 text-[10px] font-bold text-violet-200">{s.minutes}m</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="card p-5">
          <h2 className="text-sm font-bold">Your focus week</h2>
          <p className="text-[11px] text-muted">Minutes per day, including today.</p>
          <div className="mt-3 space-y-2.5">
            {week.map((d) => (
              <div key={d.date}>
                <div className="flex justify-between text-[11px]"><span className="text-muted">{fmtDate(d.date, { weekday: "short", day: "numeric" })}</span><span className="font-semibold">{fmtMinutes(d.minutes)}</span></div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-gradient-to-r from-violet-400 to-cyan-300" style={{ width: `${Math.min(100, (d.minutes / Math.max(1, profile.focus_target)) * 100)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="rounded-2xl border border-line/60 bg-white/[0.025] p-5">
        <h2 className="text-sm font-bold">Android screen-time guidance — honest edition</h2>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">This web app cannot see or block other apps on your phone. That requires a native Android companion using UsageStatsManager for tracking and Accessibility/Device Owner permissions for blocking — neither is included in this build. Here is what you can do today with Android's built-in tools:</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {[
            ["Digital Wellbeing", "Settings → Digital Wellbeing → App timers. Set 20 minutes for your most-scrolled app."],
            ["Focus mode", "Add distracting apps to Focus mode and start it before each study block."],
            ["Bedtime mode", "Schedule grayscale + Do Not Disturb from 1 hour before bed."],
            ["Notifications", "Long-press noisy apps → Notifications → turn off non-essential alerts."],
          ].map(([title, text]) => (
            <div key={title} className="rounded-xl border border-line/50 bg-white/[0.02] p-3">
              <p className="text-xs font-semibold">{title}</p>
              <p className="mt-0.5 text-[10px] leading-relaxed text-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
