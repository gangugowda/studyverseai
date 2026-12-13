import { dateKey, one, run } from "./db";
import type { Profile } from "./types";

export class AiNotConfiguredError extends Error {
  code = "not_configured" as const;
  constructor() {
    super("No AI provider is configured. Add an API key to your .env file to enable live AI features.");
  }
}

export class AiError extends Error {
  code = "ai_error" as const;
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

type Provider = {
  provider: "openai" | "gemini" | "openrouter" | "groq" | "ollama";
  model: string;
  base: string;
  key: string;
};

function resolveProvider(): Provider | null {
  const preferred = (process.env.AI_PROVIDER || "").toLowerCase();
  const openaiKey = process.env.OPENAI_API_KEY;
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  const openrouterKey = process.env.OPENROUTER_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const openaiBase = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  // A local OpenAI-compatible server (Ollama, LM Studio, llama.cpp) needs no
  // real key and should be labelled honestly in the UI.
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(openaiBase);

  const candidates: Record<string, Provider | null> = {
    openai: openaiKey
      ? {
          provider: isLocal ? "ollama" : "openai",
          key: openaiKey,
          base: openaiBase,
          model: process.env.OPENAI_MODEL || (isLocal ? "qwen2.5:1.5b" : "gpt-4o-mini"),
        }
      : null,
    gemini: geminiKey
      ? { provider: "gemini", key: geminiKey, base: "https://generativelanguage.googleapis.com/v1beta", model: process.env.GEMINI_MODEL || "gemini-2.0-flash" }
      : null,
    openrouter: openrouterKey
      ? { provider: "openrouter", key: openrouterKey, base: "https://openrouter.ai/api/v1", model: process.env.OPENROUTER_MODEL || "google/gemini-2.0-flash-001" }
      : null,
    groq: groqKey
      ? { provider: "groq", key: groqKey, base: "https://api.groq.com/openai/v1", model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile" }
      : null,
  };

  if (preferred) {
    if (candidates[preferred]) return candidates[preferred];
    if (preferred === "ollama" && isLocal && candidates.openai) return candidates.openai;
  }
  return candidates.openai || candidates.gemini || candidates.openrouter || candidates.groq || null;
}

export function aiStatus() {
  const p = resolveProvider();
  return {
    configured: Boolean(p),
    provider: p?.provider ?? null,
    model: p?.model ?? null,
    limit: Number(process.env.AI_DAILY_LIMIT || 80),
  };
}

export type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

export async function aiChat(messages: ChatMsg[], opts: { temperature?: number; maxTokens?: number; json?: boolean } = {}): Promise<string> {
  const p = resolveProvider();
  if (!p) throw new AiNotConfiguredError();
  // Local models can be much slower than hosted APIs. AI_MAX_TOKENS optionally
  // caps every request so generation stays inside the 90s abort window.
  const cap = Number(process.env.AI_MAX_TOKENS || 0);
  const tokenBudget = (requested: number) => (cap > 0 ? Math.min(requested, cap) : requested);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    if (p.provider === "gemini") {
      const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const contents = messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
      const res = await fetch(`${p.base}/models/${p.model}:generateContent?key=${encodeURIComponent(p.key)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents,
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          generationConfig: {
            temperature: opts.temperature ?? 0.6,
            maxOutputTokens: tokenBudget(opts.maxTokens ?? 1600),
            ...(opts.json ? { responseMimeType: "application/json" } : {}),
          },
        }),
      });
      if (!res.ok) throw new AiError(geminiError(await res.text(), res.status), res.status);
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = data.candidates?.[0]?.content?.parts?.map((x) => x.text || "").join("") ?? "";
      if (!text) throw new AiError("The AI service returned an empty response.");
      return text;
    }

    const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${p.key}` };
    if (p.provider === "openrouter") {
      headers["HTTP-Referer"] = process.env.APP_URL || "http://localhost:3000";
      headers["X-Title"] = "STUDYVERSE AI";
    }
    const res = await fetch(`${p.base}/chat/completions`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: p.model,
        messages,
        temperature: opts.temperature ?? 0.6,
        max_tokens: tokenBudget(opts.maxTokens ?? 1600),
        ...(opts.json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    if (!res.ok) throw new AiError(openaiError(await res.text(), res.status), res.status);
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content ?? "";
    if (!text) throw new AiError("The AI service returned an empty response.");
    return text;
  } catch (err) {
    if (err instanceof AiError || err instanceof AiNotConfiguredError) throw err;
    if ((err as Error).name === "AbortError") throw new AiError("The AI request timed out. Please try again.", 504);
    throw new AiError("Could not reach the AI service. Check your connection and provider settings.", 502);
  } finally {
    clearTimeout(timer);
  }
}

function openaiError(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return `AI provider error (${status}): ${parsed.error.message}`;
  } catch { /* ignore */ }
  return `AI provider error (${status}).`;
}

function geminiError(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return `AI provider error (${status}): ${parsed.error.message}`;
  } catch { /* ignore */ }
  return `AI provider error (${status}).`;
}

export async function consumeAiUsage(userId: string, limit = Number(process.env.AI_DAILY_LIMIT || 80)) {
  const today = dateKey();
  const row = await one<{ count: number }>("SELECT count FROM ai_usage WHERE user_id = ? AND date = ?", userId, today);
  const used = row?.count ?? 0;
  if (used >= limit) return { allowed: false, used, limit };
  await run(
    "INSERT INTO ai_usage (user_id, date, count) VALUES (?,?,1) ON CONFLICT(user_id, date) DO UPDATE SET count = count + 1",
    userId,
    today,
  );
  return { allowed: true, used: used + 1, limit };
}

export function buildTutorSystem(profile: Profile, materialText?: string, mode?: string): string {
  const weak = safeParse(profile.weak_subjects, []);
  const goals = profile.goals || "build steady academic confidence";
  const modeGuide: Record<string, string> = {
    simple: "Explain in the simplest possible words, as if to a curious 12-year-old. Short sentences. No jargon without a definition.",
    examples: "Teach through 2-3 concrete real-life examples, then state the underlying rule.",
    steps: "Give a numbered, step-by-step worked solution. Show the reasoning at every step and check the final answer.",
    story: "Explain as an engaging short story with characters and a memorable plot that maps onto the concept.",
    diagram: "Describe a clear text-based diagram or mind-map with ASCII/Unicode structure, then explain each part. Do not pretend to render an image.",
    test: "Do not solve fully. Give 3 questions of increasing difficulty, wait for answers, and provide an answer key hidden at the end under 'Answer key'.",
    quiz: "Create practice questions in the requested format.",
  };
  return `You are Sage, the personal AI teacher inside STUDYVERSE AI. You are warm, encouraging, precise and age-appropriate.

Student context:
- Name: ${profile.age ? "student" : "student"} (age ${profile.age ?? "unknown"}), grade/year: ${profile.grade || "not specified"}
- Board/university: ${profile.board || "not specified"}
- Preferred language: ${profile.language || "English"} (if the student writes in another language, reply in that language)
- Weak subjects: ${weak.join(", ") || "not specified"}
- Academic goals: ${goals}
- Daily study hours: ${profile.study_hours}

Rules:
1. Prioritise the student's syllabus, grade level and any uploaded material. If material is provided, ground your answer in it and say when something is not in the material.
2. Never claim to predict real exam questions or guarantee marks.
3. For maths/science, show reasoning. Check arithmetic before finishing.
4. Be concise unless asked for depth. Use headings, bullets and short paragraphs. Markdown is supported.
5. Never shame the student for missed goals. Encourage the next small step.
6. If a question is outside academics or unsafe for a minor, redirect kindly.
7. Do not use emojis excessively (max 2).
${mode && modeGuide[mode] ? `\nCurrent explanation mode: ${modeGuide[mode]}` : ""}
${materialText ? `\nUploaded study material (student-provided, may be imperfect):\n"""\n${materialText.slice(0, 14000)}\n"""` : ""}`;
}

function safeParse<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T; } catch { return fallback; }
}
