import Link from "next/link";
import {
  Activity, Armchair, ArrowRight, BellOff, BookOpen, CalendarRange, CloudSun, Coffee, Droplets,
  HeartPulse, Moon, NotebookPen, PartyPopper, RotateCcw, Sigma, Smartphone, Sparkles, Sunrise, Target, Timer, Wallet,
} from "lucide-react";
import { requireOnboarded } from "@/lib/auth";
import { all, addDays, dateKey } from "@/lib/db";
import { LIFE_PROBLEMS } from "@/lib/content";
import { cn } from "@/components/ui/Primitives";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Smartphone, Moon, Sunrise, Coffee, Droplets, CalendarRange, Sigma, HeartPulse, Timer, Wallet,
  CloudSun, Activity, BookOpen, NotebookPen, Sparkles, Target, Armchair, RotateCcw, BellOff, PartyPopper,
};

const ACCENTS: Record<string, string> = {
  violet: "from-violet-500/20 to-indigo-500/5 text-violet-300",
  indigo: "from-indigo-500/20 to-blue-500/5 text-indigo-300",
  amber: "from-amber-500/20 to-orange-500/5 text-amber-300",
  orange: "from-orange-500/20 to-amber-500/5 text-orange-300",
  cyan: "from-cyan-500/20 to-sky-500/5 text-cyan-300",
  blue: "from-blue-500/20 to-cyan-500/5 text-blue-300",
  rose: "from-rose-500/20 to-pink-500/5 text-rose-300",
  emerald: "from-emerald-500/20 to-teal-500/5 text-emerald-300",
  sky: "from-sky-500/20 to-blue-500/5 text-sky-300",
  lime: "from-lime-500/20 to-emerald-500/5 text-lime-300",
  fuchsia: "from-fuchsia-500/20 to-purple-500/5 text-fuchsia-300",
  teal: "from-teal-500/20 to-cyan-500/5 text-teal-300",
  pink: "from-pink-500/20 to-rose-500/5 text-pink-300",
};

type LifeRow = { problem: string; date: string; done: number };

export default async function UpgradePage() {
  const { user } = await requireOnboarded();
  const today = dateKey();
  const weekAgo = addDays(today, -6);
  const rows = await all<LifeRow>("SELECT problem, date, done FROM life_tasks WHERE user_id = ? AND date >= ?", user.id, weekAgo);

  const todayDone = new Set(rows.filter((r) => r.date === today && r.done).map((r) => r.problem));
  const weekCount = new Map<string, number>();
  for (const r of rows) if (r.done) weekCount.set(r.problem, (weekCount.get(r.problem) || 0) + 1);
  const completedToday = todayDone.size;
  const weekTotal = rows.filter((r) => r.done).length;
  const best = Array.from(weekCount.entries()).sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="space-y-5">
      <header>
        <span className="chip"><HeartPulse className="h-3 w-3" /> Life Upgrade</span>
        <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">Twenty small systems that change everything.</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Not another lecture about discipline. Each dashboard gives you one honest daily action, plain-language reasoning and a tiny tracker.
          Small enough to do on a bad day.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Done today", value: `${completedToday}/20`, hint: "One action counts", icon: HeartPulse },
          { label: "This week", value: weekTotal, hint: "Completed actions", icon: Sparkles },
          { label: "Strongest area", value: best ? best[0].replace(/-/g, " ") : "—", hint: best ? `${best[1]} days` : "Start today", icon: Target },
          { label: "No streak pressure", value: "Ever", hint: "Missing a day is allowed", icon: RotateCcw },
        ].map((stat) => {
          const Icon = stat.icon;
          return (
            <div key={stat.label} className="card p-3.5">
              <div className="flex items-center justify-between gap-2"><span className="label-text">{stat.label}</span><Icon className="h-4 w-4 text-violet-300" /></div>
              <p className="mt-1 truncate text-lg font-extrabold capitalize">{stat.value}</p>
              <p className="text-[10px] text-muted">{stat.hint}</p>
            </div>
          );
        })}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {LIFE_PROBLEMS.map((p) => {
          const Icon = ICONS[p.icon] || HeartPulse;
          const done = todayDone.has(p.key);
          const count = weekCount.get(p.key) || 0;
          return (
            <Link key={p.key} href={`/upgrade/${p.key}`} className="card card-hover group relative overflow-hidden p-5">
              <div className={cn("pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-gradient-to-br opacity-60 blur-2xl", ACCENTS[p.accent] || ACCENTS.violet)} />
              <div className="relative flex items-start justify-between gap-3">
                <span className={cn("grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br", ACCENTS[p.accent] || ACCENTS.violet)}><Icon className="h-5 w-5" /></span>
                <div className="flex items-center gap-1.5">
                  {done ? <span className="chip !border-emerald-400/30 !bg-emerald-400/10 !px-2 !text-[9px] !text-emerald-200">Done today</span> : null}
                  <span className="rounded-full border border-line/60 px-2 py-0.5 text-[9px] font-semibold text-muted">{count}/7</span>
                </div>
              </div>
              <h2 className="relative mt-3 text-base font-bold">{p.title}</h2>
              <p className="relative mt-1 min-h-[32px] text-xs leading-relaxed text-muted">{p.subtitle}</p>
              <div className="relative mt-3 flex items-center justify-between">
                <span className="text-[10px] text-muted">Daily challenge · {p.key === "pocket-money" ? "budget tracker" : "2 min"}</span>
                <span className="flex items-center gap-1 text-[10px] font-semibold text-violet-300">Open <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" /></span>
              </div>
              <div className="relative mt-2 flex gap-1">
                {Array.from({ length: 7 }).map((_, i) => (
                  <span key={i} className={cn("h-1 flex-1 rounded-full", i < count ? "bg-violet-400/70" : "bg-white/10")} />
                ))}
              </div>
            </Link>
          );
        })}
      </div>

      <section className="rounded-2xl border border-violet-400/20 bg-gradient-to-br from-violet-500/10 to-transparent p-4">
        <p className="flex items-center gap-2 text-xs font-bold text-violet-200"><Sparkles className="h-4 w-4" /> A note on honesty</p>
        <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
          These are evidence-informed habits, not medical treatment. If low mood, anxiety or sleep problems persist, talk to a trusted adult or a qualified professional.
          Nothing here claims to diagnose or cure anything.
        </p>
      </section>
    </div>
  );
}
