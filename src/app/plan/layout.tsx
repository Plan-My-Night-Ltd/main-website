import type { ReactNode } from "react";
import { PlanChat } from "@/components/plan-chat";
import { aiConfigured } from "@/lib/ai/config";

// The chat sits here rather than on the plan page so the conversation survives the
// chat (or a swap) moving the guest to a new plan id. It only shows on a plan, to a
// signed-in guest, once ANTHROPIC_API_KEY is set.
export default function PlanLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <PlanChat enabled={aiConfigured} />
    </>
  );
}
