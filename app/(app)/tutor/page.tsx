import { requireOnboarded } from "@/lib/auth";
import { all, dateKey, one } from "@/lib/db";
import { aiStatus } from "@/lib/ai";
import { parseJson } from "@/lib/db";
import type { ChatMessage, Material } from "@/lib/types";
import { TutorChat } from "@/components/tutor/TutorChat";

type ChatRow = { id: string; title: string; created_at: string };

export default async function TutorPage({ searchParams }: { searchParams: Promise<{ chat?: string; q?: string }> }) {
  const { user, profile } = await requireOnboarded();
  const { chat, q } = await searchParams;
  const chats = await all<ChatRow>("SELECT id, title, created_at FROM ai_chats WHERE user_id = ? ORDER BY created_at DESC LIMIT 40", user.id);
  const activeChat = chats.find((c) => c.id === chat) ?? chats[0] ?? null;
  const messages = activeChat
    ? await all<ChatMessage>("SELECT id, role, content, created_at FROM ai_messages WHERE chat_id = ? AND user_id = ? ORDER BY created_at ASC", activeChat.id, user.id)
    : [];
  const materials = await all<Material>("SELECT * FROM materials WHERE user_id = ? AND (notes != '' OR transcript != '') ORDER BY created_at DESC LIMIT 20", user.id);
  const usage = await one<{ count: number }>("SELECT count FROM ai_usage WHERE user_id = ? AND date = ?", user.id, dateKey());
  const ai = aiStatus();
  const weak = parseJson<string[]>(profile.weak_subjects, []);

  return (
    <TutorChat
      user={{ name: user.name, grade: profile.grade, language: profile.language, weak }}
      ai={ai}
      chats={chats}
      chatId={activeChat?.id ?? null}
      initialMessages={messages}
      materials={materials.map((m) => ({ id: m.id, title: m.title }))}
      used={usage?.count ?? 0}
      initialQuestion={q ?? ""}
    />
  );
}
