"use client";
import { Bot, CircleHelp, FileText, LayoutDashboard, Megaphone, MessageCircle, Send, Settings, Upload, UserCog, Users } from "lucide-react";
import { SessionGate, useMe } from "@/components/session";
import { Shell, type NavItem } from "@/components/shell";
import { useApi } from "@/lib/hooks";

function AppShell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const { data } = useApi<{ unread: number }>("/api/inbox/unread-count", { poll: 15000 });
  const nav: NavItem[] = [
    { href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard /> },
    { href: "/inbox", label: "Inbox", icon: <MessageCircle />, badge: data?.unread },
    { href: "/contacts", label: "Contacts", icon: <Users />, section: "Customers" },
    { href: "/contacts/import", label: "Import", icon: <Upload />, section: "Customers" },
    { href: "/templates", label: "Templates", icon: <FileText />, section: "Messaging" },
    { href: "/campaigns/new", label: "New campaign", icon: <Send />, section: "Messaging" },
    { href: "/campaigns", label: "Campaigns", icon: <Megaphone />, section: "Messaging" },
    { href: "/automation", label: "Automation", icon: <Bot />, section: "Messaging" },
    { href: "/team", label: "Team", icon: <UserCog />, section: "Account" },
    { href: "/settings", label: "Settings", icon: <Settings />, section: "Account" },
    { href: "/help", label: "Help", icon: <CircleHelp />, section: "Account" },
  ];
  return (
    <Shell nav={nav} title={me.tenant?.name || "Business"} subtitle="WhatsApp console">
      {children}
    </Shell>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionGate area="app">
      <AppShell>{children}</AppShell>
    </SessionGate>
  );
}
