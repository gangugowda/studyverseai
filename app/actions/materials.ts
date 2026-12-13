"use server";

import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { one, run, nowIso, StorageConfigError } from "@/lib/db";
import { saveUpload, readUpload, deleteUpload } from "@/lib/storage";
import { deriveNotes } from "@/lib/extract";
import { aiChat, aiStatus, AiError, buildTutorSystem, consumeAiUsage } from "@/lib/ai";
import type { ActionResult, Material } from "@/lib/types";

const MAX_BYTES = 24 * 1024 * 1024;

function extFor(name: string, mime: string): string {
  const ext = path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, "");
  if (ext && ext.length <= 6) return ext;
  if (mime.includes("mp4")) return ".mp4";
  if (mime.includes("mpeg")) return ".mp3";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("webm")) return ".webm";
  return ".bin";
}

function isTextLike(name: string, mime: string): boolean {
  return mime.startsWith("text/") || /\.(txt|srt|vtt)$/i.test(name);
}

export async function uploadMaterialAction(formData: FormData): Promise<ActionResult<{ id: string; status: string; notesReady: boolean }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a video, audio or transcript file." };
  if (file.size > MAX_BYTES) return { ok: false, error: "Files must be 24 MB or smaller for upload. For longer lectures, paste the transcript instead." };
  const allowed = file.type.startsWith("video/") || file.type.startsWith("audio/") || isTextLike(file.name, file.type);
  if (!allowed) return { ok: false, error: "Supported: video (MP4/WebM), audio (MP3/WAV/M4A) or text transcripts (.txt/.srt/.vtt)." };

  const id = `mat_${randomUUID().slice(0, 12)}`;
  const ext = extFor(file.name, file.type);
  const safeName = `${id}${ext}`;
  let buffer: Buffer;
  let storageRef: string | undefined;
  try {
    buffer = Buffer.from(await file.arrayBuffer());
    storageRef = await saveUpload(safeName, buffer, file.type || "application/octet-stream");
  } catch (err) {
    if (err instanceof StorageConfigError) return { ok: false, error: err.message };
    return { ok: false, error: "Could not save this file to storage. Please try again." };
  }

  const title = String(formData.get("title") || file.name.replace(/\.[^.]+$/, "")).slice(0, 140) || "Untitled lecture";
  const at = nowIso();
  let transcript = "";
  let notes = "";
  let status = "uploaded";
  let error = "";

  if (isTextLike(file.name, file.type)) {
    transcript = buffer.toString("utf8").slice(0, 500_000);
    try {
      notes = deriveNotes(transcript).markdown;
      status = "ready";
    } catch (err) {
      status = "error";
      error = (err as Error).message;
    }
  }

  try { await run(
    "INSERT INTO materials (id, user_id, title, kind, filename, mime, transcript, status, notes, ai_notes, error, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    id, current.user.id, title, file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "transcript",
    storageRef, file.type || "application/octet-stream", transcript, status, notes, "", error, at, at,
  ); } catch {
    if (storageRef) { try { await deleteUpload(storageRef); } catch { /* best effort cleanup */ } }
    return { ok: false, error: "Could not save this upload. Please try again." };
  }
  revalidatePath("/video-notes");
  return {
    ok: true,
    data: { id, status, notesReady: status === "ready" },
    message: status === "ready" ? "Transcript processed and notes generated." : "Upload saved. Next, transcribe it or paste a transcript.",
  };
}

export async function processMaterialAction(materialId: string): Promise<ActionResult<{ notesReady: boolean; words: number }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  let material: Material | undefined;
  try { material = await one<Material>("SELECT * FROM materials WHERE id = ? AND user_id = ?", materialId, current.user.id); }
  catch { return { ok: false, error: "Storage is unavailable. Please try again." }; }
  if (!material) return { ok: false, error: "Upload not found." };
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    return {
      ok: false,
      code: "not_configured",
      error: "Automatic speech-to-text requires OPENAI_API_KEY (Whisper) in .env. You can still paste an existing transcript below and generate notes instantly.",
    };
  }
  if (!material.filename) return { ok: false, error: "No stored file for this upload." };
  let buffer: Buffer;
  try {
    const stored = await readUpload(material.filename);
    if (!stored) return { ok: false, error: "The uploaded file is missing from storage. Please upload it again." };
    buffer = stored;
  } catch (err) {
    if (err instanceof StorageConfigError) return { ok: false, error: err.message };
    return { ok: false, error: "The uploaded file is missing from storage. Please upload it again." };
  }
  if (buffer.length > 25 * 1024 * 1024) return { ok: false, error: "Whisper accepts up to 25 MB per request. Trim the audio or paste a transcript." };

  let usage: Awaited<ReturnType<typeof consumeAiUsage>>;
  try { usage = await consumeAiUsage(current.user.id); }
  catch { return { ok: false, error: "Storage is unavailable. Please try again." }; }
  if (!usage.allowed) return { ok: false, code: "limit", error: `Daily AI limit reached (${usage.limit}).` };

  try { await run("UPDATE materials SET status = 'processing', error = '', updated_at = ? WHERE id = ?", nowIso(), materialId); }
  catch { return { ok: false, error: "Could not update this upload. Please try again." }; }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    const uploadName = path.basename(material.filename.split("?")[0]) || `${materialId}.bin`;
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)], { type: material.mime || "application/octet-stream" }), uploadName);
    form.append("model", process.env.OPENAI_WHISPER_MODEL || "whisper-1");
    form.append("response_format", "verbose_json");
    const res = await fetch(`${(process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "")}/audio/transcriptions`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text();
      const msg = `Transcription failed (${res.status}). ${body.slice(0, 200)}`;
      try { await run("UPDATE materials SET status = 'error', error = ?, updated_at = ? WHERE id = ?", msg, nowIso(), materialId); } catch { /* return the service error either way */ }
      return { ok: false, error: msg };
    }
    const data = (await res.json()) as { text?: string; segments?: { start: number; text: string }[] };
    const text = (data.text || "").trim();
    if (!text) {
      try { await run("UPDATE materials SET status = 'error', error = 'No speech detected', updated_at = ? WHERE id = ?", nowIso(), materialId); } catch { /* preserve controlled response */ }
      return { ok: false, error: "No speech was detected in this recording." };
    }
    const transcript = data.segments?.length
      ? data.segments.map((s) => {
          const mm = Math.floor(s.start / 60);
          const ss = Math.floor(s.start % 60);
          return `[${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}] ${s.text.trim()}`;
        }).join("\n")
      : text;
    const derived = deriveNotes(transcript);
    try { await run("UPDATE materials SET transcript = ?, notes = ?, status = 'ready', error = '', updated_at = ? WHERE id = ?", transcript, derived.markdown, nowIso(), materialId); }
    catch { return { ok: false, error: "Could not save the transcript. Please try again." }; }
    revalidatePath("/video-notes");
    return { ok: true, data: { notesReady: true, words: derived.wordCount }, message: "Transcribed and notes generated." };
  } catch (err) {
    const msg = (err as Error).name === "AbortError" ? "Transcription timed out. Try a shorter recording." : "Could not reach the transcription service.";
    try { await run("UPDATE materials SET status = 'error', error = ?, updated_at = ? WHERE id = ?", msg, nowIso(), materialId); } catch { /* preserve controlled response */ }
    return { ok: false, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

const transcriptInput = z.object({
  materialId: z.string().min(1),
  transcript: z.string().trim().min(40, "Paste at least a few sentences").max(400_000),
});

export async function saveTranscriptAction(input: z.infer<typeof transcriptInput>): Promise<ActionResult<{ notesReady: boolean }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  const parsed = transcriptInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  let material: { id: string } | undefined;
  try {
    material = await one<Material>("SELECT id FROM materials WHERE id = ? AND user_id = ?", parsed.data.materialId, current.user.id);
  } catch {
    return { ok: false, error: "Storage is unavailable. Please try again." };
  }
  if (!material) return { ok: false, error: "Upload not found." };
  try {
    const derived = deriveNotes(parsed.data.transcript);
    await run("UPDATE materials SET transcript = ?, notes = ?, status = 'ready', error = '', updated_at = ? WHERE id = ?", parsed.data.transcript, derived.markdown, nowIso(), parsed.data.materialId);
    revalidatePath("/video-notes");
    return { ok: true, data: { notesReady: true }, message: "Notes generated from your transcript." };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function polishMaterialNotesAction(materialId: string): Promise<ActionResult<{ notes: string }>> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  let material: Material | undefined;
  try { material = await one<Material>("SELECT * FROM materials WHERE id = ? AND user_id = ?", materialId, current.user.id); }
  catch { return { ok: false, error: "Storage is unavailable. Please try again." }; }
  if (!material) return { ok: false, error: "Upload not found." };
  if (!material.transcript) return { ok: false, error: "Transcribe or paste a transcript first." };
  const status = aiStatus();
  if (!status.configured) return { ok: false, code: "not_configured", error: "AI study notes need a provider key in .env. Extractive notes are already available." };
  let usage: Awaited<ReturnType<typeof consumeAiUsage>>;
  try {
    usage = await consumeAiUsage(current.user.id, status.limit);
  } catch {
    return { ok: false, error: "Storage is unavailable. Please try again." };
  }
  if (!usage.allowed) return { ok: false, code: "limit", error: `Daily AI limit reached (${usage.limit}).` };
  try {
    const notes = await aiChat([
      { role: "system", content: buildTutorSystem(current.profile) },
      { role: "user", content: `Turn this lecture transcript into excellent revision notes in markdown. Use only information present in the transcript. Include: concise summary, chapter-wise key points, definitions, formulas/equations, 4 flashcards and 3 practice questions with answers. Add timestamp references like [mm:ss] when the transcript contains them.\n\nTranscript:\n${material.transcript.slice(0, 16000)}` },
    ], { temperature: 0.3, maxTokens: 2200 });
    await run("UPDATE materials SET ai_notes = ?, status = 'ready-ai', updated_at = ? WHERE id = ?", notes, nowIso(), materialId);
    revalidatePath("/video-notes");
    return { ok: true, data: { notes }, message: "AI notes generated from the transcript.", used: usage.used, limit: usage.limit };
  } catch (err) {
    if (err instanceof AiError) return { ok: false, error: err.message };
    return { ok: false, error: "AI note generation failed. The extractive notes are still available." };
  }
}

export async function deleteMaterialAction(materialId: string): Promise<ActionResult> {
  const current = await getCurrentUser();
  if (!current) return { ok: false, error: "Session expired." };
  let material: Material | undefined;
  try { material = await one<Material>("SELECT * FROM materials WHERE id = ? AND user_id = ?", materialId, current.user.id); }
  catch { return { ok: false, error: "Storage is unavailable. Please try again." }; }
  if (!material) return { ok: false, error: "Upload not found." };
  if (material.filename) {
    try { await deleteUpload(material.filename); } catch (err) {
      if (err instanceof StorageConfigError) return { ok: false, error: err.message };
    }
  }
  try { await run("DELETE FROM materials WHERE id = ? AND user_id = ?", materialId, current.user.id); }
  catch { return { ok: false, error: "Could not delete this upload. Please try again." }; }
  revalidatePath("/video-notes");
  return { ok: true, message: "Upload deleted." };
}
