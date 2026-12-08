"use client";
import { ScrollText, Search } from "lucide-react";
import { useState } from "react";
import { Badge, Card, EmptyState, ErrorBox, Input, LoadingBlock, Mono, PageHeader, Table, Td, Th } from "@/components/ui";
import { dateTime } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { AdminTenant, AuditEntry } from "@/lib/types";

function tone(action: string) {
  if (/delete|suspend|cancel|disconnect/.test(action)) return "red" as const;
  if (/create|add|connect/.test(action)) return "green" as const;
  if (/export|reset/.test(action)) return "amber" as const;
  return "neutral" as const;
}

export default function AuditPage() {
  const { data, error, loading, reload } = useApi<AuditEntry[]>("/api/admin/audit-logs?limit=500");
  const { data: tenants } = useApi<AdminTenant[]>("/api/admin/tenants");
  const [q, setQ] = useState("");
  const names = Object.fromEntries((tenants || []).map((t) => [t.id, t.name]));
  const list = (data || []).filter((r) => !q || `${r.action} ${names[r.tenant_id ?? -1] || ""} ${JSON.stringify(r.detail)}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <PageHeader title="Audit log" sub="Important actions across the platform, newest first (last 500)." />
      <Card className="overflow-hidden">
        <div className="border-b border-line p-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by action, business or detail" aria-label="Filter audit log" className="pl-9" />
          </div>
        </div>
        {error ? (
          <ErrorBox message={error} onRetry={() => reload()} className="m-4" />
        ) : loading && !data ? (
          <LoadingBlock rows={8} />
        ) : !list.length ? (
          <EmptyState icon={<ScrollText />} title={data?.length ? "Nothing matches" : "No activity yet"} />
        ) : (
          <Table>
            <thead><tr><Th>When</Th><Th>Action</Th><Th>Business</Th><Th className="hidden sm:table-cell">User</Th><Th>Details</Th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="hover:bg-canvas">
                  <Td className="whitespace-nowrap text-muted tnum">{dateTime(r.created_at)}</Td>
                  <Td><Badge tone={tone(r.action)}><span className="font-mono">{r.action}</span></Badge></Td>
                  <Td className="whitespace-nowrap">{r.tenant_id ? names[r.tenant_id] || `#${r.tenant_id}` : <span className="text-faint">Platform</span>}</Td>
                  <Td className="hidden text-muted sm:table-cell"><Mono>{r.user_id ? `#${r.user_id}` : "—"}</Mono></Td>
                  <Td className="max-w-md">
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px]">
                      {Object.entries(r.detail || {}).map(([k, v]) => (
                        <span key={k}><span className="text-muted">{k.replace(/_/g, " ")}:</span> <span className="font-medium">{String(v)}</span></span>
                      ))}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
