"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { all, one, run, nowIso, parseJson } from "@/lib/db";
import { aiChat, aiStatus, AiError, AiNotConfiguredError, buildTutorSystem, consumeAiUsage, type ChatMsg } from "@/lib/ai";
import type { ActionResult, ChatMessage, GameQuestion, Material, Note } from "@/lib/types";

const MODES = ["simple", "examples", "steps", "story", "diagram", "test"] as const;

const askInput = z.object({
  message: z.string().trim().min(1, "Type a question").max(4000, "Keep questions under 4,000 characters"),
  chatId: z.string().max(40).optional(),
  mode: z.enum(MODES).optional(),
  materialId: z.string().max(40).optional(),
});

function friendlyAiError(err: unknown): ActionResult<never> {
  if (err instanceof AiNotConfiguredError) {
    return { ok: false, code: "not_configured", error: err.message };
  }
  if (err instanceof AiError) return { ok: false, code: "ai_error", error: err.message };
  return { ok: false, code: "ai_error", error: "The AI request failed unexpectedly. Please try again." };
}

export async function askTutorAction(input: z.infer<typeof askInput>): Promise<ActionResult<{ chatId: string; answer: string; used: number; limit: number; provider: string | null; model: string | null; materialUsed: boolean }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = askInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const status = aiStatus();
  if (!status.configured) {
    return {
      ok: false,
      code: "not_configured",
      error: "The AI tutor is not connected yet. Add OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY or GROQ_API_KEY to your .env file (server-side) and restart.",
    };
  }
  const usage = await consumeAiUsage(current.user.id, status.limit);
  if (!usage.allowed) return { ok: false, code: "limit", error: `You've reached today's AI limit (${usage.limit} messages). It resets tomorrow.`, used: usage.used, limit: usage.limit };

  let chatId = parsed.data.chatId;
  if (chatId) {
    const owned = await one<{ id: string }>("SELECT id FROM ai_chats WHERE id = ? AND user_id = ?", chatId, current.user.id);
    if (!owned) return { ok: false, error: "That conversation no longer exists." };
  } else {
    chatId = `chat_${randomUUID().slice(0, 12)}`;
    const title = parsed.data.message.slice(0, 70);
    await run("INSERT INTO ai_chats (id, user_id, title, material_id, created_at) VALUES (?,?,?,?,?)", chatId, current.user.id, title, parsed.data.materialId ?? null, nowIso());
  }

  let materialText: string | undefined;
  let materialUsed = false;
  if (parsed.data.materialId) {
    const material = await one<Material>("SELECT * FROM materials WHERE id = ? AND user_id = ?", parsed.data.materialId, current.user.id);
    if (material) {
      materialText = [material.transcript, material.notes, material.ai_notes].filter(Boolean).join("\n\n");
      materialUsed = materialText.length > 0;
    }
  }

  const history = (await all<ChatMessage>(
    "SELECT id, role, content, created_at FROM ai_messages WHERE chat_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 10",
    chatId, current.user.id,
  )).reverse();

  const userMessage = parsed.data.message + (parsed.data.mode ? `\n\n[Requested explanation mode: ${parsed.data.mode}]` : "");
  await run("INSERT INTO ai_messages (id, user_id, chat_id, role, content, created_at) VALUES (?,?,?,?,?,?)", `msg_${randomUUID().slice(0, 12)}`, current.user.id, chatId, "user", userMessage, nowIso());

  const messages: ChatMsg[] = [
    { role: "system", content: buildTutorSystem(current.profile, materialText, parsed.data.mode) },
    ...history.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: userMessage },
  ];

  try {
    const answer = await aiChat(messages, { temperature: parsed.data.mode === "test" ? 0.4 : 0.6, maxTokens: 1800 });
    await run("INSERT INTO ai_messages (id, user_id, chat_id, role, content, created_at) VALUES (?,?,?,?,?,?)", `msg_${randomUUID().slice(0, 12)}`, current.user.id, chatId, "assistant", answer, nowIso());
    revalidatePath("/tutor");
    revalidatePath("/dashboard");
    return { ok: true, data: { chatId, answer, used: usage.used, limit: usage.limit, provider: status.provider, model: status.model, materialUsed } };
  } catch (err) {
    return friendlyAiError(err);
  }
}

const quizInput = z.object({
  subject: z.string().trim().min(1).max(60),
  topic: z.string().trim().max(120).optional(),
  count: z.coerce.number().int().min(3).max(15).default(5),
});

function parseAiJson(raw: string): unknown {
  let text = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(text); } catch { /* continue */ }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    text = text.slice(start, end + 1);
    try { return JSON.parse(text); } catch { /* continue */ }
  }
  throw new AiError("The AI response wasn't valid JSON. Please try again.");
}

const aiQuestionSchema = z.object({
  prompt: z.string().min(5).max(600),
  options: z.array(z.string().min(1).max(300)).length(4),
  answer: z.union([z.number(), z.string()]),
  explanation: z.string().max(1200).default(""),
});

export async function aiGenerateQuizAction(input: z.infer<typeof quizInput>): Promise<ActionResult<{ questions: GameQuestion[] }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = quizInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid quiz request." };
  const status = aiStatus();
  if (!status.configured) return { ok: false, code: "not_configured", error: "AI question generation needs a provider key in .env. The built-in question bank and formula games still work without it." };
  const usage = await consumeAiUsage(current.user.id, status.limit);
  if (!usage.allowed) return { ok: false, code: "limit", error: `Daily AI limit reached (${usage.limit}). It resets tomorrow.` };

  const d = parsed.data;
  const prompt = `Create ${d.count} multiple-choice practice questions for a ${current.profile.grade || "secondary school"} student following ${current.profile.board || "their school curriculum"}.
Subject: ${d.subject}. ${d.topic ? `Topic/chapter: ${d.topic}.` : ""}
Difficulty mix: 40% easy, 40% medium, 20% challenging.
These are practice questions only — never claim they are real or predicted exam questions.
Return ONLY a JSON object exactly like:
{"questions":[{"prompt":"...","options":["A","B","C","D"],"answer":0,"explanation":"why the answer is correct"}]}
Rules: exactly 4 distinct options, "answer" is the zero-based index of the correct option, no markdown, no commentary.`;

  try {
    const raw = await aiChat([
      { role: "system", content: "You write accurate, age-appropriate school practice questions. Output strict JSON only." },
      { role: "user", content: prompt },
    ], { temperature: 0.7, maxTokens: 2600, json: true });
    const data = parseAiJson(raw) as { questions?: unknown[] };
    if (!Array.isArray(data.questions)) throw new AiError("The AI did not return a question list.");
    const questions: GameQuestion[] = [];
    for (const item of data.questions.slice(0, d.count)) {
      const q = aiQuestionSchema.safeParse(item);
      if (!q.success) continue;
      let answer = q.data.answer;
      if (typeof answer === "string") {
        if (/^[A-Da-d]$/.test(answer)) answer = answer.toUpperCase().charCodeAt(0) - 65;
        else answer = parseInt(answer, 10);
      }
      if (!Number.isInteger(answer) || Number(answer) < 0 || Number(answer) > 3) continue;
      if (new Set(q.data.options.map((o) => o.trim().toLowerCase())).size !== 4) continue;
      questions.push({
        id: `aiq_${randomUUID().slice(0, 10)}`,
        prompt: q.data.prompt,
        options: q.data.options,
        answer: Number(answer),
        explanation: q.data.explanation,
        subject: d.subject,
      });
    }
    if (!questions.length) throw new AiError("The generated questions didn't pass validation. Please try again.");
    await run(
      "INSERT INTO ai_questions (id, user_id, subject, topic, payload, created_at) VALUES (?,?,?,?,?,?)",
      `aq_${randomUUID().slice(0, 12)}`, current.user.id, d.subject, d.topic ?? "", JSON.stringify(questions), nowIso(),
    );
    return { ok: true, data: { questions }, used: usage.used, limit: usage.limit };
  } catch (err) {
    return friendlyAiError(err);
  }
}

export async function aiSummarizeNoteAction(noteId: string, save = false): Promise<ActionResult<{ summary: string }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const note = await one<Note>("SELECT * FROM notes WHERE id = ? AND user_id = ?", noteId, current.user.id);
  if (!note) return { ok: false, error: "Note not found." };
  const status = aiStatus();
  if (!status.configured) return { ok: false, code: "not_configured", error: "AI summary needs a provider key in .env. You can still use 'Auto notes' (extractive) without AI." };
  const usage = await consumeAiUsage(current.user.id, status.limit);
  if (!usage.allowed) return { ok: false, code: "limit", error: `Daily AI limit reached (${usage.limit}).` };
  try {
    const summary = await aiChat([
      { role: "system", content: buildTutorSystem(current.profile) },
      { role: "user", content: `Summarise these student notes into revision-ready markdown. Include: a 3-sentence overview, 5-8 key points, any definitions, and 3 revision questions. Do not invent facts that are not in the notes.\n\nTitle: ${note.title}\nSubject: ${note.subject}\n\n${note.content.slice(0, 14000)}` },
    ], { temperature: 0.3, maxTokens: 1400 });
    if (save) {
      await run("UPDATE notes SET content = ?, updated_at = ? WHERE id = ? AND user_id = ?", `${note.content}\n\n---\n\n## AI summary\n${summary}`, nowIso(), noteId, current.user.id);
      revalidatePath("/notes");
    }
    return { ok: true, data: { summary }, used: usage.used, limit: usage.limit };
  } catch (err) {
    return friendlyAiError(err);
  }
}

const lyricsInput = z.object({
  topic: z.string().trim().min(2).max(120),
  content: z.string().trim().min(2).max(2000),
  style: z.enum(["rap", "pop", "motivational", "slow", "rhyme", "jingle"]),
});

export async function aiLyricsAction(input: z.infer<typeof lyricsInput>): Promise<ActionResult<{ title: string; lyrics: string; rhyme: string; source: "ai" }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = lyricsInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Add a topic and some content first." };
  const status = aiStatus();
  if (!status.configured) return { ok: false, code: "not_configured", error: "AI lyric writing needs a provider key. The built-in lyric composer still works offline." };
  const usage = await consumeAiUsage(current.user.id, status.limit);
  if (!usage.allowed) return { ok: false, code: "limit", error: `Daily AI limit reached (${usage.limit}).` };
  try {
    const raw = await aiChat([
      { role: "system", content: "You are a songwriter who helps students memorise academic content. Age-appropriate, no profanity, no romance. Return strict JSON only." },
      { role: "user", content: `Write an original educational ${parsed.data.style} song to help a student memorise this. Keep every factual claim accurate to the provided content. Include the exact formula/definition at least once. 12-20 lines, with section labels.\n\nTopic: ${parsed.data.topic}\nContent to memorise: ${parsed.data.content}\n\nReturn JSON: {"title":"...","lyrics":"line1\\nline2...","rhyme":"a short 4-line mnemonic rhyme"}` },
    ], { temperature: 0.8, maxTokens: 1200, json: true });
    const json = parseAiJson(raw) as { title?: string; lyrics?: string; rhyme?: string };
    if (!json.lyrics || json.lyrics.length < 20) throw new AiError("The generated song was too short. Please try again.");
    return { ok: true, data: { title: json.title?.slice(0, 120) || `${parsed.data.topic} — ${parsed.data.style}`, lyrics: json.lyrics, rhyme: json.rhyme || "", source: "ai" }, used: usage.used, limit: usage.limit };
  } catch (err) {
    return friendlyAiError(err);
  }
}

export async function aiStatusAction(): Promise<{ configured: boolean; provider: string | null; model: string | null; limit: number }> {
  return aiStatus();
}

export async function deleteChatAction(chatId: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM ai_messages WHERE chat_id = ? AND user_id = ?", chatId, current.user.id);
  await run("DELETE FROM ai_chats WHERE id = ? AND user_id = ?", chatId, current.user.id);
  revalidatePath("/tutor");
  return { ok: true };
}

export async function listChatsAction(): Promise<{ id: string; title: string; created_at: string }[]> {
  const current = await getCurrentUser();
  if (!current) return [];
  return await all<{ id: string; title: string; created_at: string }>("SELECT id, title, created_at FROM ai_chats WHERE user_id = ? ORDER BY created_at DESC LIMIT 30", current.user.id);
}

export async function unusedParse<T>(value: string): Promise<T | null> {
  return parseJson<T | null>(value, null);
}
