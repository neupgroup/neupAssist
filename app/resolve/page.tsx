"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { TextareaInput } from "@neup/components/ui/textarea.input";
import { Button } from "@neup/components/ui/button";
import { resolveClientService } from "@/services/client";
import { renderChatContent } from "@/components/chat/render";

type ResolveConversationState = { id: string; title: string; purpose: string; instructions: string; status: string; chatId: string; messages: Array<{ role: "user" | "assistant"; text: string }> };

/** Shows the Resolve chat skeleton while conversation history loads. */
function ResolveSkeleton() {
  return <main className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-3xl flex-col px-5 py-8" aria-busy="true"><div className="mb-8 h-8 w-40 animate-pulse rounded-lg bg-muted" /><div className="mt-8 h-20 w-3/4 animate-pulse rounded-xl bg-muted" /><div className="mt-5 ml-auto h-16 w-1/2 animate-pulse rounded-xl bg-muted" /><div className="mt-auto h-16 animate-pulse rounded-xl border border-border bg-card" /></main>;
}

/** Keeps the resolve conversation scrolled to the latest response. */
function useResolveScroll(messages: ResolveConversationState["messages"], busy: boolean, bottomRef: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy, bottomRef]);
}

/** Renders an ongoing chat whose inferred goals are managed by the server. */
function ResolveConversation({ state }: { state: ResolveConversationState }) {
  const [messages, setMessages] = useState(state.messages);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  useResolveScroll(messages, busy, bottomRef);

  /** Sends user input to the persistent Resolve service. */
  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || busy) return;
    setMessages((current) => [...current, { role: "user", text: content }]);
    setDraft("");
    setBusy(true);
    setError("");
    try {
      const response = await resolveClientService.send({ objectiveId: state.id, chatId: state.chatId, content });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not continue Resolve.");
      if (typeof result.reply === "string" && result.reply) setMessages((current) => [...current, { role: "assistant", text: result.reply }]);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Could not continue Resolve.");
    } finally { setBusy(false); }
  }

  return <main className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-3xl flex-col px-5 pb-32 pt-8">
    <header className="border-b border-border pb-4"><p className="m-0 text-sm font-semibold uppercase tracking-[.14em] text-primary">Resolve</p><p className="mb-0 mt-2 text-sm text-muted-foreground">Nia follows your conversation, keeps track of useful goals, and continues scheduled work.</p></header>
    <section className="flex-1" aria-label="Resolve conversation">{messages.length === 0 && <p className="mt-8 text-sm leading-7 text-muted-foreground">Start wherever you like. Nia will use your conversation and prior chats to understand what matters and help move it forward.</p>}{messages.map((message, index) => <article key={`${index}-${message.role}`} className={`my-6 flex ${message.role === "user" ? "justify-end" : "justify-start"}`}><div className={`max-w-[88%] rounded-2xl border px-4 py-3 text-[15px] leading-7 shadow-sm ${message.role === "user" ? "border-primary/20 bg-primary/10 text-foreground" : "border-border bg-card text-foreground"}`}>{message.role === "assistant" ? renderChatContent(message.text) : <p className="m-0 whitespace-pre-wrap">{message.text}</p>}</div></article>)}{busy && <article className="my-6 flex justify-start"><div className="animate-pulse rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">Nia is working…</div></article>}{error && <p role="alert" className="text-sm text-danger">{error}</p>}<div ref={bottomRef} /></section>
    <form onSubmit={sendMessage} className="fixed bottom-0 left-0 right-0 z-20 mx-auto w-[min(calc(100%-32px),730px)] border border-border bg-card p-3 shadow-lg lg:left-[calc(max(0px,(100vw-1440px)/2)+260px)] lg:right-[max(0px,calc((100vw-1440px)/2))]"><div className="flex items-end gap-3"><TextareaInput value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder="Message Resolve…" aria-label="Message Resolve" rows={1} className="min-h-10 flex-1 resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm" /><Button htmlType="submit" type="solid" disabled={!draft.trim() || busy}>{busy ? "Working…" : "Send"}</Button></div></form>
  </main>;
}

/** Loads the user's persistent Resolve conversation. */
export default function ResolvePage() {
  const [state, setState] = useState<ResolveConversationState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    resolveClientService.get().then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load Resolve.");
      if (!cancelled) setState(result.objective);
    }).catch((loadError) => { if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load Resolve."); });
    return () => { cancelled = true; };
  }, []);
  if (error) return <main className="mx-auto max-w-3xl px-5 py-10"><p role="alert" className="text-sm text-danger">{error}</p></main>;
  if (!state) return <ResolveSkeleton />;
  return <ResolveConversation key={state.id} state={state} />;
}
