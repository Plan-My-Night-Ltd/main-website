import type { ReactNode } from "react";
import { PlanChat } from "@/components/plan-chat";
import { PlanLoaderProvider } from "@/components/plan-loader";
import { aiConfigured } from "@/lib/ai/config";

// The chat sits here rather than on the plan page so the conversation survives the
// chat (or a swap) moving the guest to a new plan id. It only shows on a plan, to a
// signed-in guest, once ANTHROPIC_API_KEY is set. The loading glass sits here for the
// same reason: it covers the move from the form to the plan.
export default function PlanLayout({ children }: { children: ReactNode }) {
  return (
    <PlanLoaderProvider>
      {children}
      <PlanChat enabled={aiConfigured} />
    </PlanLoaderProvider>
  );
}
