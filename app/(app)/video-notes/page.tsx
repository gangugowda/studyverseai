import { requireOnboarded } from "@/lib/auth";
import { all } from "@/lib/db";
import { aiStatus } from "@/lib/ai";
import type { Material } from "@/lib/types";
import { VideoNotesStudio } from "@/components/video-notes/VideoNotesStudio";

export default async function VideoNotesPage() {
  const { user } = await requireOnboarded();
  const materials = await all<Material>("SELECT * FROM materials WHERE user_id = ? ORDER BY created_at DESC", user.id);
  return (
    <VideoNotesStudio
      materials={materials}
      ai={aiStatus()}
      sttConfigured={Boolean(process.env.OPENAI_API_KEY)}
    />
  );
}
