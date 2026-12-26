"use client";

import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { HeaderAddSidebarFullScreenV1 } from "@neup/components/layout/header.addSidebar.fullScreen.v1";
import type { SidebarLink, SidebarLinkGroup } from "@neup/components/layout/headerSidebar.v1";
import { chatClientService } from "../services/client";
import { Code2, MessageCircle, PenLine, Settings2, Target } from "lucide-react";

type SavedChat = { id: string; title: string; lastUpdated: string };
type SidebarIcon = ComponentType<{ className?: string }>;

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

  useEffect(() => {
    let isMounted = true;
    let isLoading = false;

    /** Refreshes recent chats while retaining the last successful result on errors. */
    const loadChats = async () => {
      if (isLoading) return;
      isLoading = true;
      try {
        const response = await chatClientService.list();
        if (!response.ok) return;
        const result = await response.json();
        if (isMounted && Array.isArray(result.chats)) setChats(result.chats);
      } catch {
        // Keep the current sidebar links visible while the network is unavailable.
      } finally {
        isLoading = false;
      }
    };

    void loadChats();
    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadChats();
    }, 15_000);
    window.addEventListener("chats-updated", loadChats);
    return () => {
      isMounted = false;
      window.clearInterval(refreshInterval);
      window.removeEventListener("chats-updated", loadChats);
    };
  }, []);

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
            return <Link key={href} href={href} aria-current={active ? "page" : undefined} className={`flex min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${active ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted"}`}>
              {Icon && <Icon className="h-4 w-4 shrink-0" />}
              <span className="min-w-0 truncate">{label}</span>
            </Link>;
          })}
        </div>
      ))}
    </nav>
  );

  return (
      <HeaderAddSidebarFullScreenV1
        brand={brand}
        navigation={navigation}
        profileHref="/profile"
        profile={{ displayName: profile?.name ?? "Profile", displayImage: profile?.image ?? null, neupId: profile?.username ?? null }}
      >
        {children}
      </HeaderAddSidebarFullScreenV1>
  );
}
