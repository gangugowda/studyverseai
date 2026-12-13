import { getCurrentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { markdownToPdf, safeFilename } from "@/lib/pdf";
import type { Material } from "@/lib/types";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const current = await getCurrentUser();
    if (!current) return new Response("Unauthorized", { status: 401 });
    const { id } = await params;
    const material = await one<Material>("SELECT * FROM materials WHERE id = ? AND user_id = ?", id, current.user.id);
    if (!material) return new Response("Not found", { status: 404 });
    const content = material.ai_notes || material.notes;
    if (!content) return new Response("No notes have been generated yet.", { status: 409 });
    const pdf = markdownToPdf(material.title, content);
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${safeFilename(material.title)}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch {
    return new Response("Internal server error", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}
