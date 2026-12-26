"use client";

import { useEffect, useState } from "react";
import ChatPage from "../chat/page";
import { resolveClientService } from "@/services/client";

type ResolveConversationState = {
  id: string;
  messages: Array<{ role: "user" | "assistant"; text: string }>;
};

/** Shows the shared chat page skeleton while Resolve history loads. */
function ResolveSkeleton() {
  return <main className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-3xl flex-col px-5 py-8" aria-busy="true"><div className="mb-8 h-8 w-40 animate-pulse rounded-lg bg-muted" /><div className="mt-8 h-20 w-3/4 animate-pulse rounded-xl bg-muted" /><div className="mt-5 ml-auto h-16 w-1/2 animate-pulse rounded-xl bg-muted" /><div className="mt-auto h-16 animate-pulse rounded-xl border border-border bg-card" /></main>;
}

/** Loads the account's private Resolve transcript into the shared chat interface. */
export default function ResolvePage() {
  const [state, setState] = useState<ResolveConversationState | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    resolveClientService.get().then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load Resolve.");
      if (!cancelled) setState(result.objective);
    }).catch((loadError) => {
      if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load Resolve.");
    });
    return () => { cancelled = true; };
  }, []);

  if (error) return <main className="mx-auto max-w-3xl px-5 py-10"><p role="alert" className="text-sm text-danger">{error}</p></main>;
  if (!state) return <ResolveSkeleton />;
  return <ChatPage key={state.id} initialMessages={state.messages} resolveObjectiveId={state.id} />;
}
