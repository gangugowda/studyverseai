import { requireOnboarded } from "@/lib/auth";
import { all } from "@/lib/db";
import { aiStatus } from "@/lib/ai";
import type { Formula } from "@/lib/types";
import { MusicStudio } from "@/components/music/MusicStudio";

export default async function MusicPage({ searchParams }: { searchParams: Promise<{ topic?: string; content?: string }> }) {
  const { user } = await requireOnboarded();
  void user;
  const sp = await searchParams;
  const formulas = await all<Formula>("SELECT * FROM formulas ORDER BY subject, name");
  return (
    <MusicStudio
      formulas={formulas}
      ai={aiStatus()}
      initialTopic={sp.topic ?? ""}
      initialContent={sp.content ?? ""}
    />
  );
}
