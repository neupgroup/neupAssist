"use client";

import { FormEvent, useEffect, useState } from "react";
import { TextareaInput } from "@neup/components/ui/textarea.input";
import { Button } from "@neup/components/ui/button";
import { resolveClientService } from "@/services/client";
import { withAppBasePath } from "@/services/app-url";
import { renderChatContent } from "@/components/chat/render";

type ResolveObjective = { id: string; title: string; purpose: string; instructions: string; status: string; chatId: string; messages?: Array<{ role: "user" | "assistant"; text: string }> };

/** Shows a compact themed placeholder while persistent Resolve state loads. */
function ResolveSkeleton() {
  return <main className="mx-auto w-full max-w-3xl px-5 py-10" aria-busy="true"><div className="h-8 w-48 animate-pulse rounded-lg bg-muted" /><div className="mt-5 h-28 animate-pulse rounded-xl border border-border bg-card" /><div className="mt-5 h-12 animate-pulse rounded-xl border border-border bg-card" /></main>;
}

/** Creates a persistent objective and opens its first Resolve conversation. */
function NewResolveObjective({ onStarted }: { onStarted: (objective: ResolveObjective) => void }) {
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [instructions, setInstructions] = useState("Keep working toward the outcome, research websites and content when useful, and report progress clearly. Ask me only when you need information or a decision.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Submits the objective details to the Resolve service. */
  async function startObjective(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await resolveClientService.start({ title, purpose, instructions });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not start Resolve.");
      onStarted(result.objective);
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : "Could not start Resolve.");
    } finally { setBusy(false); }
  }

  return <main className="mx-auto flex min-h-[calc(100dvh-5rem)] w-full max-w-3xl flex-col justify-center px-5 py-10">
    <p className="mb-2 text-sm font-semibold uppercase tracking-[.14em] text-primary">Persistent mode</p>
    <h1 className="m-0 text-4xl font-semibold tracking-tight text-foreground">Resolve</h1>
    <p className="mt-3 max-w-2xl text-base leading-7 text-muted-foreground">Give Nia an outcome to own. The objective and its conversation stay saved so you can return and continue the work.</p>
    <form onSubmit={startObjective} className="mt-8 grid gap-5 rounded-2xl border border-border bg-card p-5 sm:p-7">
      <label className="grid gap-2 text-sm font-medium text-foreground">Objective title<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required placeholder="What should be resolved?" className="h-11 rounded-lg border border-border bg-background px-3 text-sm" /></label>
      <label className="grid gap-2 text-sm font-medium text-foreground">Purpose<textarea value={purpose} onChange={(event) => setPurpose(event.target.value)} required rows={3} placeholder="Describe the outcome and why it matters." className="rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
      <label className="grid gap-2 text-sm font-medium text-foreground">Working instructions<TextareaInput value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={4} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm" /></label>
      {error && <p role="alert" className="m-0 text-sm text-danger">{error}</p>}
      <Button htmlType="submit" type="solid" disabled={busy || !title.trim() || !purpose.trim()}>{busy ? "Starting…" : "Start Resolve"}</Button>
    </form>
  </main>;
}

/** Renders a saved objective and sends follow-ups into its persistent chat. */
function ResolveConversation({ objective, onObjectiveUpdate }: { objective: ResolveObjective; onObjectiveUpdate: (objective: ResolveObjective | null) => void }) {
  const [messages, setMessages] = useState(objective.messages ?? []);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Sends a follow-up with the saved objective instructions attached. */
  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || busy) return;
    setMessages((current) => [...current, { role: "user", text: content }]);
    setDraft("");
    setBusy(true);
    setError("");
    try {
      const response = await resolveClientService.send({ objectiveId: objective.id, chatId: objective.chatId, content });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not continue the objective.");
      if (typeof result.reply === "string" && result.reply) setMessages((current) => [...current, { role: "assistant", text: result.reply }]);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Could not continue the objective.");
    } finally { setBusy(false); }
  }

  /** Pauses the active objective so a new Resolve objective can be created. */
  async function pauseObjective() {
    const response = await resolveClientService.update({ objectiveId: objective.id, status: "paused" });
    if (response.ok) onObjectiveUpdate(null);
  }

  return <main className="mx-auto flex min-h-[calc(100dvh-5rem)] w-full max-w-3xl flex-col px-5 pb-32 pt-8">
    <header className="mb-7 border-b border-border pb-5"><div className="flex items-start justify-between gap-4"><div><p className="mb-1 text-sm font-semibold uppercase tracking-[.14em] text-primary">Resolve · {objective.status}</p><h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">{objective.title}</h1><p className="mb-0 mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">{objective.purpose}</p></div><Button type="outlined" onClick={pauseObjective}>Pause</Button></div></header>
    <section className="flex-1" aria-label="Resolve conversation">{messages.length === 0 && <div className="rounded-xl border border-border bg-card p-5"><h2 className="m-0 text-base font-semibold text-foreground">Ready to work on this</h2><p className="mb-0 mt-2 text-sm leading-6 text-muted-foreground">Tell Nia where to begin, or share any context that will help move the objective forward.</p></div>}{messages.map((message, index) => <article key={`${index}-${message.role}`} className={`my-6 flex gap-3 ${message.role === "user" ? "justify-end" : ""}`}><div className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-7 ${message.role === "user" ? "bg-muted text-foreground" : "text-foreground"}`}>{message.role === "assistant" ? renderChatContent(message.text) : message.text}</div></article>)}{busy && <p className="animate-pulse text-sm text-muted-foreground">Nia is working on the objective…</p>}{error && <p role="alert" className="text-sm text-danger">{error}</p>}</section>
    <form onSubmit={sendMessage} className="fixed bottom-0 left-0 right-0 z-20 mx-auto w-[min(calc(100%-32px),730px)] border border-border bg-card p-3 shadow-lg lg:left-[calc(max(0px,(100vw-1440px)/2)+260px)] lg:right-[max(0px,calc((100vw-1440px)/2))]"><div className="flex items-end gap-3"><TextareaInput value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} placeholder="Add information or ask Nia to continue…" aria-label="Message Resolve" rows={1} className="min-h-10 flex-1 resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm" /><Button htmlType="submit" type="solid" disabled={!draft.trim() || busy}>{busy ? "Working…" : "Send"}</Button></div></form>
  </main>;
}

/** Loads the current persistent Resolve objective and presents its workspace. */
export default function ResolvePage() {
  const [objective, setObjective] = useState<ResolveObjective | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    resolveClientService.get().then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load Resolve.");
      if (!cancelled) setObjective(result.objective);
    }).catch((error) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : "Could not load Resolve."); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (loading) return <ResolveSkeleton />;
  if (loadError) return <main className="mx-auto max-w-3xl px-5 py-10"><p role="alert" className="text-sm text-danger">{loadError}</p></main>;
  if (objective) return <ResolveConversation objective={objective} onObjectiveUpdate={setObjective} />;
  return <NewResolveObjective onStarted={(nextObjective) => { setObjective({ ...nextObjective, messages: [] }); window.history.replaceState(null, "", withAppBasePath("/resolve")); }} />;
}
