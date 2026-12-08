"use client";
import { Building2, ScrollText } from "lucide-react";
import { SessionGate } from "@/components/session";
import { Shell } from "@/components/shell";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionGate area="admin">
      <Shell
        title="Platform admin"
        subtitle="All businesses"
        nav={[
          { href: "/admin", label: "Businesses", icon: <Building2 />, exact: true },
          { href: "/admin/audit", label: "Audit log", icon: <ScrollText /> },
        ]}
      >
        {children}
      </Shell>
    </SessionGate>
  );
}
