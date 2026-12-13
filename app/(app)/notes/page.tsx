import { requireOnboarded } from "@/lib/auth";
import { all, parseJson } from "@/lib/db";
import type { Note } from "@/lib/types";
import { NotesManager } from "@/components/notes/NotesManager";
import { aiStatus } from "@/lib/ai";

export default async function NotesPage() {
  const { user, profile } = await requireOnboarded();
  const notes = await all<Note>("SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC", user.id);
  return <NotesManager notes={notes} subjects={parseJson<string[]>(profile.subjects, [])} aiConfigured={aiStatus().configured} />;
}
