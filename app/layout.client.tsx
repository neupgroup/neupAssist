"use client";

import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HeaderAddSidebarFullScreenV1 } from "@neup/components/layout/header.addSidebar.fullScreen.v1";
import type { SidebarLink, SidebarLinkGroup } from "@neup/components/layout/headerSidebar.v1";
import { chatClientService } from "../services/client";
import { Code2, MessageCircle, PenLine, Pin, Settings2, Share2, Target, Trash2, Pencil } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@neup/components/ui/alert-dialog";

type SavedChat = { id: string; title: string; lastUpdated: string };
type SidebarIcon = ComponentType<{ className?: string }>;
type ChatMenuState = { chat: SavedChat; x: number; y: number } | null;

/** Builds the sidebar groups from the app navigation and recent conversations. */
function createSidebarLinks(chats: SavedChat[]): SidebarLinkGroup[] {
  const links: Array<SidebarLink & { icon: SidebarIcon }> = [
    { href: "/chat", label: "New chat", icon: PenLine },
    { href: "/resolve", label: "Resolve", icon: Target },
    { href: "/applications", label: "Applications", icon: Code2 },
    { href: "/settings", label: "Manage", icon: Settings2 },
  ];

  const groups: SidebarLinkGroup[] = [{ links }];
  if (chats.length) {
    groups.push({
      label: "Recent chats",
      links: chats.map((chat) => ({
        href: `/chat/${chat.id}`,
        label: <span className="block w-[150px] min-w-0 max-w-full truncate">{chat.title || "Untitled chat"}</span>,
        icon: MessageCircle,
      })),
    });
  }
  return groups;
}

/** Renders the shared header/sidebar layout and keeps recent chats current. */
export function ClientLayout({ children, profile }: {
  children: ReactNode;
  profile: { name: string; image: string | null; username: string | null } | null;
}) {
  const pathname = usePathname();
  const [chats, setChats] = useState<SavedChat[]>([]);
  const [hasMoreChats, setHasMoreChats] = useState(true);
  const [loadingChats, setLoadingChats] = useState(false);
  const loadingChatsRef = useRef(false);
  const chatOffsetRef = useRef(0);
  const chatSentinelRef = useRef<HTMLDivElement>(null);
  const [chatMenu, setChatMenu] = useState<ChatMenuState>(null);
  const [chatPendingDelete, setChatPendingDelete] = useState<SavedChat | null>(null);
  const [deletingChat, setDeletingChat] = useState(false);
  const [menuError, setMenuError] = useState("");

  /** Loads one chat page and appends it to the current sidebar list. */
  const loadChatPage = useCallback(async (reset = false) => {
    if (loadingChatsRef.current || (!hasMoreChats && !reset)) return;
    loadingChatsRef.current = true;
    setLoadingChats(true);
    if (reset) { chatOffsetRef.current = 0; setHasMoreChats(true); }
    const offset = reset ? 0 : chatOffsetRef.current;
    const limit = reset ? 20 : 10;
    try {
      const response = await chatClientService.listPage(limit, offset);
      if (!response.ok) return;
      const result = await response.json() as { chats?: SavedChat[]; pagination?: { hasMore?: boolean } };
      const page = Array.isArray(result.chats) ? result.chats : [];
      setChats((current) => reset ? page : [...current, ...page.filter((chat) => !current.some((loaded) => loaded.id === chat.id))]);
      chatOffsetRef.current = offset + page.length;
      setHasMoreChats(result.pagination?.hasMore === true && page.length > 0);
    } catch {
      // Keep loaded chats visible if another page cannot be fetched.
    } finally {
      loadingChatsRef.current = false;
      setLoadingChats(false);
    }
  }, [hasMoreChats]);

  useEffect(() => {
    void loadChatPage(true);
  }, []);

  useEffect(() => {
    const sentinel = chatSentinelRef.current;
    if (!sentinel || !hasMoreChats) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadChatPage();
    }, { rootMargin: "160px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreChats, loadChatPage, chats.length]);

  useEffect(() => {
    const refreshChats = () => void loadChatPage(true);
    window.addEventListener("chats-updated", refreshChats);
    return () => window.removeEventListener("chats-updated", refreshChats);
  }, [loadChatPage]);

  useEffect(() => {
    if (!chatMenu) return;
    const closeMenu = () => setChatMenu(null);
    window.addEventListener("click", closeMenu);
    window.addEventListener("blur", closeMenu);
    return () => { window.removeEventListener("click", closeMenu); window.removeEventListener("blur", closeMenu); };
  }, [chatMenu]);

  /** Renames a chat from its sidebar context menu. */
  async function renameChat(chat: SavedChat) {
    const title = window.prompt("Rename chat", chat.title)?.trim();
    if (!title || title === chat.title) return;
    const response = await chatClientService.update({ id: chat.id, title });
    if (!response.ok) { setMenuError("Could not rename this chat."); return; }
    setChats((current) => current.map((item) => item.id === chat.id ? { ...item, title } : item));
    window.dispatchEvent(new Event("chats-updated"));
  }

  /** Deletes a chat and removes it from the sidebar after confirmation. */
  async function deleteSidebarChat() {
    if (!chatPendingDelete) return;
    setDeletingChat(true);
    const response = await chatClientService.remove(chatPendingDelete.id);
    if (!response.ok) {
      setMenuError("Could not delete this chat.");
      setDeletingChat(false);
      setChatPendingDelete(null);
      return;
    }
    setChats((current) => current.filter((item) => item.id !== chatPendingDelete.id));
    if (pathname === `/chat/${chatPendingDelete.id}`) window.location.assign("/chat");
    window.dispatchEvent(new Event("chats-updated"));
    setDeletingChat(false);
    setChatPendingDelete(null);
  }

  /** Copies the current chat's shareable link. */
  async function shareSidebarChat(chat: SavedChat) {
    await navigator.clipboard.writeText(new URL(`/chat/${chat.id}`, window.location.origin).toString());
    setMenuError("Chat link copied.");
  }

  const brand = (
    <Link href="/chat" className="inline-flex items-center gap-2 text-foreground">
      <span className="grid h-8 w-8 place-items-center rounded-[9px] bg-primary text-primary-foreground"><MessageCircle className="h-4 w-4" /></span>
      <span className="text-xl font-semibold tracking-[-.055em]">nia<span className="text-primary-600">.</span></span>
    </Link>
  );

  const navigation = (
    <nav aria-label="Workspace" className="flex flex-col gap-3 py-4">
      {createSidebarLinks(chats).map((group, groupIndex) => (
        <div key={groupIndex} className="space-y-1">
          {group.label && <p className="px-3 pt-3 text-xs font-semibold uppercase text-muted-foreground">{group.label}</p>}
          {group.links.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
            const chat = chats.find((item) => href === `/chat/${item.id}`);
            return <Link key={href} href={href} onContextMenu={(event) => { if (!chat) return; event.preventDefault(); setMenuError(""); setChatMenu({ chat, x: Math.min(event.clientX, window.innerWidth - 190), y: Math.min(event.clientY, window.innerHeight - 210) }); }} aria-current={active ? "page" : undefined} className={`flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${active ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted"}`}>
              {Icon && <Icon className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 flex-1 truncate">{label}</span>
            </Link>;
          })}
        </div>
      ))}
      {chatMenu && typeof document !== "undefined" && createPortal(<div onClick={(event) => event.stopPropagation()} className="fixed z-[100] w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl" style={{ left: chatMenu.x, top: chatMenu.y }} role="menu" aria-label={`Actions for ${chatMenu.chat.title}`}>
        <button type="button" role="menuitem" onClick={() => { void renameChat(chatMenu.chat); setChatMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"><Pencil className="h-4 w-4" />Rename</button>
        <button type="button" role="menuitem" onClick={() => setChatMenu(null)} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"><Pin className="h-4 w-4" />Pin</button>
        <button type="button" role="menuitem" onClick={() => { void shareSidebarChat(chatMenu.chat); setChatMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted"><Share2 className="h-4 w-4" />Share link</button>
        <button type="button" role="menuitem" onClick={() => { setChatPendingDelete(chatMenu.chat); setChatMenu(null); }} className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-danger hover:bg-danger/10"><Trash2 className="h-4 w-4" />Delete</button>
      </div>, document.body)}
      {hasMoreChats && <div ref={chatSentinelRef} aria-hidden="true" className="h-1" />}
      {loadingChats && chats.length > 0 && <p className="m-0 px-3 py-2 text-xs text-muted-foreground" aria-live="polite">Loading more chats…</p>}
      {menuError && <div role="status" className="fixed bottom-5 right-5 z-[110] rounded-lg border border-border bg-popover px-4 py-2 text-sm text-foreground shadow-lg">{menuError}</div>}
    </nav>
  );

  return (
    <>
      <HeaderAddSidebarFullScreenV1
        brand={brand}
        navigation={navigation}
        profileHref="/profile"
        profile={{ displayName: profile?.name ?? "Profile", displayImage: profile?.image ?? null, neupId: profile?.username ?? null }}
      >
        {children}
      </HeaderAddSidebarFullScreenV1>
      <AlertDialog open={Boolean(chatPendingDelete)} onOpenChange={(open) => { if (!open && !deletingChat) setChatPendingDelete(null); }}>
        <AlertDialogContent className="border-border bg-background text-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>This permanently deletes “{chatPendingDelete?.title}” and its messages. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingChat}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={deletingChat} onClick={(event) => { event.preventDefault(); void deleteSidebarChat(); }} className="!bg-danger !text-danger-foreground hover:!bg-danger/90">{deletingChat ? "Deleting…" : "Delete chat"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
