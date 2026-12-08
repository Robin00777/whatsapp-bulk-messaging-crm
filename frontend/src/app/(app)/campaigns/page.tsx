"use client";
import { Megaphone, Send } from "lucide-react";
import Link from "next/link";
import { CampaignPill, Card, EmptyState, ErrorBox, LinkButton, LoadingBlock, PageHeader, Progress, Table, Td, Th } from "@/components/ui";
import { dateTime, num, pct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Campaign } from "@/lib/types";

function progressOf(c: Campaign) {
  const s = c.stats;
  return s.total ? (100 * (s.total - s.pending)) / s.total : 0;
}

export default function CampaignsPage() {
  const { data, error, loading, reload } = useApi<Campaign[]>("/api/campaigns", { poll: 10000 });
  return (
    <>
      <PageHeader title="Campaigns" sub="Every bulk send, with delivery and read numbers." actions={<LinkButton href="/campaigns/new" variant="primary" icon={<Send className="size-4" />}>New campaign</LinkButton>} />
      <Card className="overflow-hidden">
        {error ? (
          <ErrorBox message={error} onRetry={() => reload()} className="m-4" />
        ) : loading && !data ? (
          <LoadingBlock rows={6} />
        ) : !data?.length ? (
          <EmptyState icon={<Megaphone />} title="No campaigns yet" action={<LinkButton href="/campaigns/new" variant="primary">Create your first campaign</LinkButton>}>
            A campaign sends one approved template to many customers. You&apos;ll see live progress here.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Campaign</Th>
                <Th>Status</Th>
                <Th className="min-w-44">Progress</Th>
                <Th className="text-right">Recipients</Th>
                <Th className="hidden text-right md:table-cell">Delivered</Th>
                <Th className="hidden text-right md:table-cell">Read</Th>
                <Th className="hidden text-right sm:table-cell">Failed</Th>
                <Th className="hidden lg:table-cell">Created</Th>
              </tr>
            </thead>
            <tbody className="tnum">
              {data.map((c) => {
                const p = progressOf(c);
                return (
                  <tr key={c.id} className="group relative hover:bg-canvas">
                    <Td>
                      <Link href={`/campaigns/${c.id}`} className="font-semibold group-hover:text-brand after:absolute after:inset-0">{c.name}</Link>
                      <p className="font-mono text-[11.5px] text-muted">{c.template.name}</p>
                    </Td>
                    <Td><CampaignPill status={c.status} /></Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <Progress value={p} tone={c.status === "paused" ? "warn" : "brand"} />
                        <span className="w-10 text-right text-[12px] text-muted">{Math.round(p)}%</span>
                      </div>
                      {c.status === "scheduled" && c.scheduled_at && <p className="mt-1 text-[11.5px] text-info">Sends {dateTime(c.scheduled_at)}</p>}
                    </Td>
                    <Td className="text-right font-semibold">{num(c.stats.total)}</Td>
                    <Td className="hidden text-right md:table-cell">{pct(c.stats.delivery_rate)}</Td>
                    <Td className="hidden text-right md:table-cell">{pct(c.stats.read_rate)}</Td>
                    <Td className={`hidden text-right sm:table-cell ${c.stats.failed ? "text-danger" : "text-muted"}`}>{num(c.stats.failed)}</Td>
                    <Td className="hidden whitespace-nowrap text-muted lg:table-cell">{dateTime(c.created_at)}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
