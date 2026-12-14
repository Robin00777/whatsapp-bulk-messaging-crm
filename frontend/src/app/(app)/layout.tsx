"use client";
import { Bot, CircleHelp, CreditCard, FileText, LayoutDashboard, Lock, Megaphone, MessageCircle, Send, Settings, Sparkles, Upload, UserCog, Users } from "lucide-react";
import { usePathname } from "next/navigation";
import { SessionGate, useMe } from "@/components/session";
import { Shell, type NavItem } from "@/components/shell";
import { Card, EmptyState, LinkButton } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import type { Feature } from "@/lib/types";

// page -> module the super admin can switch off. Longest match wins.
const GATES: [string, Feature][] = [
  ["/contacts/import", "import"],
  ["/inbox", "inbox"],
  ["/campaigns", "campaigns"],
  ["/automation", "automation"],
  ["/chatbot", "chatbot"],
  ["/billing", "billing"],
  ["/team", "team"],
];
const gateOf = (path: string) => GATES.find(([p]) => path === p || path.startsWith(p + "/"))?.[1];

function AppShell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const path = usePathname();
  const has = (href: string) => {
    const f = gateOf(href);
    return !f || (me.features?.[f] ?? true);
  };
  const { data } = useApi<{ unread: number }>(has("/inbox") ? "/api/inbox/unread-count" : null, { poll: 15000 });
  const nav = ([
    { href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard /> },
    { href: "/inbox", label: "Inbox", icon: <MessageCircle />, badge: data?.unread },
    { href: "/contacts", label: "Contacts", icon: <Users />, section: "Customers" },
    { href: "/contacts/import", label: "Import", icon: <Upload />, section: "Customers" },
    { href: "/templates", label: "Templates", icon: <FileText />, section: "Messaging" },
    { href: "/campaigns/new", label: "New campaign", icon: <Send />, section: "Messaging" },
    { href: "/campaigns", label: "Campaigns", icon: <Megaphone />, section: "Messaging" },
    { href: "/automation", label: "Automation", icon: <Bot />, section: "Messaging" },
    { href: "/chatbot", label: "AI Chatbot", icon: <Sparkles />, section: "Messaging" },
    { href: "/billing", label: "Billing", icon: <CreditCard />, section: "Account" },
    { href: "/team", label: "Team", icon: <UserCog />, section: "Account" },
    { href: "/settings", label: "Settings", icon: <Settings />, section: "Account" },
    { href: "/help", label: "Help", icon: <CircleHelp />, section: "Account" },
  ] as NavItem[]).filter((n) => has(n.href));
  return (
    <Shell nav={nav} title={me.tenant?.name || "Business"} subtitle="WhatsApp console">
      {has(path) ? (
        children
      ) : (
        <Card>
          <EmptyState icon={<Lock />} title="Not included in your plan" action={<LinkButton href="/dashboard">Back to dashboard</LinkButton>}>
            Ask your service provider to turn this on for your business.
          </EmptyState>
        </Card>
      )}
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
