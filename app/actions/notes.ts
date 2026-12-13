"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { one, run, nowIso } from "@/lib/db";
import { awardXp } from "@/lib/progress";
import { deriveNotes } from "@/lib/extract";
import { consumeAiUsage } from "@/lib/ai";
import type { ActionResult, Note } from "@/lib/types";

const noteInput = z.object({
  title: z.string().trim().min(2, "Give your note a title").max(140),
  subject: z.string().trim().min(1, "Choose a subject").max(60),
  chapter: z.string().trim().max(80).default(""),
  content: z.string().trim().min(1, "Write something first").max(60000, "Notes are limited to 60,000 characters"),
  source: z.enum(["manual", "ocr", "material", "tutor"]).default("manual"),
});

export async function createNoteAction(input: z.infer<typeof noteInput>): Promise<ActionResult<{ id: string }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = noteInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const id = `n_${randomUUID().slice(0, 12)}`;
  const at = nowIso();
  await run(
    "INSERT INTO notes (id, user_id, subject, chapter, title, content, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
    id, current.user.id, d.subject, d.chapter, d.title, d.content, d.source, at, at,
  );
  await awardXp(current.user.id, 8, 2);
  revalidatePath("/notes");
  revalidatePath("/dashboard");
  return { ok: true, data: { id }, message: "Note saved." };
}

const noteUpdate = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(2).max(140),
  subject: z.string().trim().min(1).max(60),
  chapter: z.string().trim().max(80).default(""),
  content: z.string().trim().min(1).max(60000),
});

export async function updateNoteAction(input: z.infer<typeof noteUpdate>): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = noteUpdate.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const note = await one<Note>("SELECT id FROM notes WHERE id = ? AND user_id = ?", d.id, current.user.id);
  if (!note) return { ok: false, error: "Note not found." };
  await run("UPDATE notes SET title=?, subject=?, chapter=?, content=?, updated_at=? WHERE id=? AND user_id=?", d.title, d.subject, d.chapter, d.content, nowIso(), d.id, current.user.id);
  revalidatePath("/notes");
  return { ok: true, message: "Note updated." };
}

export async function deleteNoteAction(id: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  await run("DELETE FROM notes WHERE id = ? AND user_id = ?", id, current.user.id);
  revalidatePath("/notes");
  revalidatePath("/dashboard");
  return { ok: true };
}

export type NoteAssetResult = {
  summary: string;
  keyPoints: string[];
  flashcards: { front: string; back: string }[];
  questions: { id: string; prompt: string; options: string[]; answer: number; explanation: string }[];
  markdown: string;
};

export async function deriveNoteAssetsAction(noteId: string): Promise<ActionResult<NoteAssetResult>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const note = await one<Note>("SELECT * FROM notes WHERE id = ? AND user_id = ?", noteId, current.user.id);
  if (!note) return { ok: false, error: "Note not found." };
  try {
    const derived = deriveNotes(note.content);
    return {
      ok: true,
      data: {
        summary: derived.summary,
        keyPoints: derived.keyPoints,
        flashcards: derived.flashcards,
        questions: derived.questions.map((q) => ({ id: q.id, prompt: q.prompt, options: q.options, answer: q.answer, explanation: q.explanation })),
        markdown: derived.markdown,
      },
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

/** OCR via a vision-capable OpenAI-compatible endpoint. Never fabricates text. */
export async function ocrImageAction(formData: FormData): Promise<ActionResult<{ text: string }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const file = formData.get("image");
  if (!(file instanceof File)) return { ok: false, error: "Choose an image of your handwritten notes." };
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) return { ok: false, error: "Upload a PNG, JPG or WebP image." };
  if (file.size > 4 * 1024 * 1024) return { ok: false, error: "Images must be 4 MB or smaller." };
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    return {
      ok: false,
      code: "not_configured",
      error: "Handwriting OCR needs a vision-capable AI provider. Add OPENAI_API_KEY to your .env file (or type the text manually).",
    };
  }
  const usage = await consumeAiUsage(current.user.id);
  if (!usage.allowed) return { ok: false, code: "limit", error: `Daily AI limit reached (${usage.limit}). Try again tomorrow or increase AI_DAILY_LIMIT.`, used: usage.used, limit: usage.limit };
  const buffer = Buffer.from(await file.arrayBuffer());
  const base64 = buffer.toString("base64");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const res = await fetch(`${(process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      signal: controller.signal,
      body: JSON.stringify({
        model: process.env.OPENAI_VISION_MODEL || "gpt-4o-mini",
        temperature: 0,
        max_tokens: 2000,
        messages: [
          { role: "system", content: "You transcribe handwritten study notes exactly as written. Output only the transcribed text. Preserve headings, formulas and bullet structure. If a part is illegible, write [illegible]. Never invent content." },
          { role: "user", content: [
            { type: "text", text: "Transcribe this handwritten note faithfully." },
            { type: "image_url", image_url: { url: `data:${file.type};base64,${base64}` } },
          ] },
        ],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      return { ok: false, error: `Vision service error (${res.status}). ${body.slice(0, 160)}` };
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) return { ok: false, error: "No text was detected in that image." };
    return { ok: true, data: { text } };
  } catch {
    return { ok: false, error: "Could not reach the OCR service. Check your connection and key." };
  } finally {
    clearTimeout(timer);
  }
}
