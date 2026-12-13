import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { FORMULAS, QUESTIONS } from "./content.ts";

export class StorageConfigError extends Error {
  constructor(message: string) { super(message); this.name = "StorageConfigError"; }
}
export type DB = unknown;

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  age INTEGER,
  grade TEXT,
  institution TEXT,
  board TEXT,
  language TEXT NOT NULL DEFAULT 'English',
  wake_time TEXT NOT NULL DEFAULT '07:00',
  sleep_time TEXT NOT NULL DEFAULT '23:00',
  study_hours REAL NOT NULL DEFAULT 3,
  school_start TEXT NOT NULL DEFAULT '08:30',
  school_end TEXT NOT NULL DEFAULT '14:30',
  goals TEXT NOT NULL DEFAULT '',
  screen_time REAL NOT NULL DEFAULT 4,
  weak_subjects TEXT NOT NULL DEFAULT '[]',
  weak_chapters TEXT NOT NULL DEFAULT '',
  subjects TEXT NOT NULL DEFAULT '[]',
  exam_dates TEXT NOT NULL DEFAULT '[]',
  onboarded INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  last_study_date TEXT,
  focus_target INTEGER NOT NULL DEFAULT 90,
  distraction_budget INTEGER NOT NULL DEFAULT 120,
  theme TEXT NOT NULL DEFAULT 'dark',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  chapter TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL DEFAULT 480,
  duration INTEGER NOT NULL DEFAULT 45,
  kind TEXT NOT NULL DEFAULT 'study',
  source TEXT NOT NULL DEFAULT 'manual',
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_user_date ON tasks(user_id, date);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  syllabus TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exams_user ON exams(user_id, date);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '',
  chapter TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, updated_at);

CREATE TABLE IF NOT EXISTS formulas (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  chapter TEXT NOT NULL,
  name TEXT NOT NULL,
  expression TEXT NOT NULL,
  meaning TEXT NOT NULL,
  trick TEXT NOT NULL DEFAULT '',
  example TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_formulas_subject ON formulas(subject);

CREATE TABLE IF NOT EXISTS formula_progress (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  formula_id TEXT NOT NULL REFERENCES formulas(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL,
  interval_days INTEGER NOT NULL DEFAULT 1,
  ease REAL NOT NULL DEFAULT 2.5,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_result TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, formula_id)
);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'quiz',
  total INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  details TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_user ON quiz_attempts(user_id, created_at);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  minutes INTEGER NOT NULL,
  task TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  distractions INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_focus_user ON focus_sessions(user_id, started_at);

CREATE TABLE IF NOT EXISTS habit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  habit TEXT NOT NULL,
  date TEXT NOT NULL,
  value REAL NOT NULL DEFAULT 1,
  UNIQUE (user_id, habit, date)
);

CREATE TABLE IF NOT EXISTS life_tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem TEXT NOT NULL,
  date TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  UNIQUE (user_id, problem, date)
);

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  metric TEXT NOT NULL DEFAULT 'sessions',
  target REAL NOT NULL DEFAULT 10,
  current REAL NOT NULL DEFAULT 0,
  due TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'expense',
  category TEXT NOT NULL DEFAULT 'other',
  amount REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'video',
  filename TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'uploaded',
  notes TEXT NOT NULL DEFAULT '',
  ai_notes TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_chats (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  material_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_messages_chat ON ai_messages(chat_id, created_at);

CREATE TABLE IF NOT EXISTS ai_questions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS achievements (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  earned_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS ai_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, date)
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at TEXT NOT NULL
);
`;

function isWritableDir(dir: string): boolean {
  try { fs.mkdirSync(dir, { recursive: true }); const probe = path.join(dir, `.sv-write-${process.pid}-${Date.now()}`); fs.writeFileSync(probe, ""); fs.unlinkSync(probe); return true; } catch { return false; }
}
const remoteUrl = () => process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL;
export function isRemoteDbConfigured(): boolean { return Boolean(remoteUrl()); }
export function getTempDir(): string { return os.tmpdir(); }
export function getDataDir(): string {
  const dir = process.env.STUDYVERSE_DATA_DIR || path.join(process.cwd(), "data");
  if (process.env.VERCEL || process.env.VERCEL_ENV || !isWritableDir(dir)) throw new StorageConfigError("Persistent database is not configured for serverless deployment. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in your environment variables.");
  return dir;
}
const globalForDb = globalThis as typeof globalThis & { __svDbInit?: Promise<any> };
function localInit(): Promise<any> {
  return (async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const dir = getDataDir(); fs.mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(process.env.STUDYVERSE_DB || path.join(dir, "studyverse.db"));
    db.exec("PRAGMA busy_timeout = 5000;"); try { db.exec("PRAGMA journal_mode = WAL;"); } catch { db.exec("PRAGMA journal_mode = DELETE;"); }
    db.exec(SCHEMA); seedLocal(db); return { mode: "local", db };
  })();
}
function seedLocal(db: any) {
  db.exec(`CREATE TABLE IF NOT EXISTS question_bank (id TEXT PRIMARY KEY, subject TEXT NOT NULL, topic TEXT NOT NULL, difficulty TEXT NOT NULL, prompt TEXT NOT NULL, options TEXT NOT NULL, answer INTEGER NOT NULL, explanation TEXT NOT NULL)`);
  if (db.prepare("SELECT COUNT(*) AS c FROM formulas").get().c === 0) { const s = db.prepare("INSERT INTO formulas (id,subject,chapter,name,expression,meaning,trick,example) VALUES (?,?,?,?,?,?,?,?)"); for (const f of FORMULAS) s.run(f.id,f.subject,f.chapter,f.name,f.expression,f.meaning,f.trick,f.example); }
  if (db.prepare("SELECT COUNT(*) AS c FROM question_bank").get().c === 0) { const s = db.prepare("INSERT INTO question_bank (id,subject,topic,difficulty,prompt,options,answer,explanation) VALUES (?,?,?,?,?,?,?,?)"); for (const q of QUESTIONS) s.run(q.id,q.subject,q.topic,q.difficulty,q.prompt,JSON.stringify(q.options),q.answer,q.explanation); }
}
async function remoteInit(): Promise<any> {
  const { createClient } = await import("@libsql/client/web");
  const client = createClient({ url: remoteUrl()!, authToken: process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN });
  for (const stmt of SCHEMA.split(";").map(x=>x.trim()).filter(x=>x && !x.startsWith("PRAGMA"))) await client.execute(stmt);
  await client.execute(`CREATE TABLE IF NOT EXISTS question_bank (id TEXT PRIMARY KEY, subject TEXT NOT NULL, topic TEXT NOT NULL, difficulty TEXT NOT NULL, prompt TEXT NOT NULL, options TEXT NOT NULL, answer INTEGER NOT NULL, explanation TEXT NOT NULL)`);
  const f = await client.execute("SELECT COUNT(*) AS c FROM formulas"); const q = await client.execute("SELECT COUNT(*) AS c FROM question_bank");
  const batch: any[] = [];
  if (Number(f.rows[0]?.c || 0) === 0) for (const x of FORMULAS) batch.push({ sql:"INSERT OR IGNORE INTO formulas (id,subject,chapter,name,expression,meaning,trick,example) VALUES (?,?,?,?,?,?,?,?)", args:[x.id,x.subject,x.chapter,x.name,x.expression,x.meaning,x.trick,x.example] });
  if (Number(q.rows[0]?.c || 0) === 0) for (const x of QUESTIONS) batch.push({ sql:"INSERT OR IGNORE INTO question_bank (id,subject,topic,difficulty,prompt,options,answer,explanation) VALUES (?,?,?,?,?,?,?,?)", args:[x.id,x.subject,x.topic,x.difficulty,x.prompt,JSON.stringify(x.options),x.answer,x.explanation] });
  if (batch.length) await client.batch(batch, "write"); return { mode:"remote", client };
}
async function storage(): Promise<any> { if (!globalForDb.__svDbInit) globalForDb.__svDbInit = isRemoteDbConfigured() ? remoteInit() : localInit(); return globalForDb.__svDbInit; }
function clean(args: unknown[]) { return args.map(x => x === undefined ? null : x); }
export async function one<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> { const s=await storage(); const row=s.mode==="remote" ? (await s.client.execute({sql,args:clean(params)})).rows[0] : s.db.prepare(sql).get(...clean(params)); return row ? ({...row} as T) : undefined; }
export async function all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> { const s=await storage(); const rows=s.mode==="remote" ? (await s.client.execute({sql,args:clean(params)})).rows : s.db.prepare(sql).all(...clean(params)); return rows.map((r:any)=>({...r})) as T[]; }
export async function run(sql: string, ...params: unknown[]): Promise<any> { const s=await storage(); return s.mode==="remote" ? s.client.execute({sql,args:clean(params)}) : s.db.prepare(sql).run(...clean(params)); }
export function uid(prefix = ""): string { return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 20); }
export function nowIso(): string { return new Date().toISOString(); }
export function dateKey(d: Date = new Date()): string { return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
export function addDays(date: string,n:number): string { const d=new Date(date+"T12:00:00"); d.setDate(d.getDate()+n); return dateKey(d); }
export function daysBetween(a:string,b:string):number { return Math.round((new Date(b+"T12:00:00").getTime()-new Date(a+"T12:00:00").getTime())/86400000); }
export function parseJson<T>(value:string|null|undefined,fallback:T):T { if(!value)return fallback; try{return JSON.parse(value) as T;}catch{return fallback;} }
