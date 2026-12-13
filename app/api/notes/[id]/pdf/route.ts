import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { markdownToPdf, safeFilename } from "@/lib/pdf";
import type { Note } from "@/lib/types";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const current = await getCurrentUser();
    if (!current) return new Response("Unauthorized", { status: 401 });
    const { id } = await params;
    const note = await one<Note>("SELECT * FROM notes WHERE id = ? AND user_id = ?", id, current.user.id);
    if (!note) return new Response("Not found", { status: 404 });
    const pdf = markdownToPdf(note.title, `Subject: ${note.subject}\nChapter: ${note.chapter}\n\n${note.content}`);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${safeFilename(note.title)}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch {
    return new Response("Internal server error", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
