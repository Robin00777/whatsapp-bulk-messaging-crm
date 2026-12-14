"use client";
import { ArrowLeft, Ban, ChevronLeft, ChevronRight, Download, Pause, Play } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, CampaignPill, Card, CardHeader, ConfirmDialog, EmptyState, ErrorBox, LinkButton, LoadingBlock, Mono, PageHeader, Progress, Select, Skeleton, Table, Td, Th, cx } from "@/components/ui";
import { Ticks } from "@/components/wa";
import { api, errMsg, qs } from "@/lib/api";
import { dateTime, num, pct, phone, timeOnly } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Campaign, MsgStatus } from "@/lib/types";

type Row = { id: number; contact: { id: number; name: string; phone: string }; status: MsgStatus; error_code: string; error_message: string; sent_at: string | null; delivered_at: string | null; read_at: string | null; failed_at: string | null };
const PAGE = 50;
const WAITING = {
  tier_limit: ["Waiting for Meta's daily limit", "The rest go out by themselves as the 24-hour limit frees up. Nothing to do."],
  balance: ["Waiting for balance", "Your balance is used up. The rest go out once balance is added."],
  budget: ["Waiting: monthly budget reached", "The rest go out next month, or sooner if you raise the budget in Billing."],
} as const;
const STATUS_LABEL: Record<string, string> = { queued: "Waiting", sending: "Sending", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Failed", cancelled: "Cancelled" };

export default function CampaignDetail() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [polling, setPolling] = useState(true);
  const { data: c, error, loading, setData } = useApi<Campaign>(`/api/campaigns/${id}`, { poll: polling ? 5000 : undefined });
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const msgs = useApi<{ total: number; items: Row[] }>(`/api/campaigns/${id}/messages${qs({ status, page, page_size: PAGE })}`, { poll: polling ? 5000 : undefined });
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    if (c) setPolling(c.status === "running" || c.status === "scheduled" || c.stats.pending > 0 && c.status !== "paused");
  }, [c]);
  useEffect(() => setPage(1), [status]);

  async function act(a: "pause" | "resume" | "cancel") {
    setBusy(true);
    try {
      const r = await api<Campaign>(`/api/campaigns/${id}/${a}`, { method: "POST" });
      setData(r);
      setConfirmCancel(false);
      toast(a === "pause" ? "Campaign paused" : a === "resume" ? "Campaign resumed" : "Campaign cancelled");
      msgs.reload(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }

  if (error && !c) return <ErrorBox message={error} />;
  if (loading && !c) return <><Skeleton className="mb-6 h-12 w-72" /><Skeleton className="h-40 w-full" /></>;
  if (!c) return null;
  const s = c.stats;
  const progress = s.total ? (100 * (s.total - s.pending)) / s.total : 0;
  const pages = Math.max(1, Math.ceil((msgs.data?.total || 0) / PAGE));

  return (
    <>
      <PageHeader
        back={<Link href="/campaigns" className="mb-2 inline-flex items-center gap-1 text-[13px] font-semibold text-muted hover:text-ink"><ArrowLeft className="size-3.5" /> Campaigns</Link>}
        title={<span className="flex flex-wrap items-center gap-3">{c.name} <CampaignPill status={c.status} /></span>}
        sub={<>Template <span className="font-mono text-[12.5px] text-ink-2">{c.template.name}</span> · created {dateTime(c.created_at)}{c.scheduled_at && c.status === "scheduled" && <> · <span className="font-semibold text-info">sends {dateTime(c.scheduled_at)}</span></>}</>}
        actions={
          <>
            <LinkButton href={`/api/campaigns/${c.id}/export`} download icon={<Download className="size-4" />}>Export CSV</LinkButton>
            {(c.status === "running" || c.status === "scheduled") && <Button icon={<Pause className="size-4" />} onClick={() => act("pause")} loading={busy}>Pause</Button>}
            {c.status === "paused" && <Button variant="primary" icon={<Play className="size-4" />} onClick={() => act("resume")} loading={busy}>Resume</Button>}
            {c.status !== "completed" && c.status !== "cancelled" && <Button variant="ghost" className="text-danger hover:bg-danger-50" icon={<Ban className="size-4" />} onClick={() => setConfirmCancel(true)}>Cancel</Button>}
          </>
        }
      />

      <Card className="mb-6 overflow-hidden">
        <div className="px-5 pt-4 pb-5">
          <div className="mb-2 flex items-baseline justify-between text-[13px]">
            <span className="font-semibold">{c.status === "running" ? (c.waiting_for ? WAITING[c.waiting_for][0] : "Sending…") : c.status === "completed" ? "Finished" : "Progress"}</span>
            <span className="tnum text-muted"><b className="text-ink">{num(s.total - s.pending)}</b> of {num(s.total)} processed</span>
          </div>
          <Progress value={progress} className="h-2.5" tone={c.status === "paused" || c.waiting_for ? "warn" : "brand"} />
          {c.waiting_for && <p className="mt-2 text-[13px] text-muted">{WAITING[c.waiting_for][1]}</p>}
        </div>
        <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4 xl:grid-cols-8">
          {([
            ["Total", num(s.total), ""],
            ["Sent", num(s.sent + s.delivered_total), ""],
            ["Delivered", num(s.delivered_total), "text-brand"],
            ["Read", num(s.read), "text-info"],
            ["Failed", num(s.failed), s.failed ? "text-danger" : ""],
            ["Waiting", num(s.pending), s.pending ? "text-warn" : ""],
            ["Delivery rate", pct(s.delivery_rate), "text-brand"],
            ["Read rate", pct(s.read_rate), "text-info"],
          ] as const).map(([k, v, cl]) => (
            <div key={k} className="bg-surface px-4 py-3">
              <p className="text-[12px] font-semibold text-muted">{k}</p>
              <p className={cx("tnum mt-0.5 text-[22px] font-extrabold", cl)}>{v}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Messages"
          sub={msgs.data ? `${num(msgs.data.total)} ${status ? STATUS_LABEL[status].toLowerCase() : "total"}` : undefined}
          action={
            <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className="w-40">
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          }
        />
        {msgs.error ? (
          <ErrorBox message={msgs.error} className="m-4" />
        ) : msgs.loading && !msgs.data ? (
          <LoadingBlock />
        ) : !msgs.data?.items.length ? (
          <EmptyState title="No messages here" className="py-10">{status ? "No messages with this status." : "Messages will appear as the campaign is queued."}</EmptyState>
        ) : (
          <Table>
            <thead><tr><Th>Customer</Th><Th>Status</Th><Th className="hidden md:table-cell">Sent</Th><Th className="hidden md:table-cell">Delivered</Th><Th className="hidden md:table-cell">Read</Th><Th>Error</Th></tr></thead>
            <tbody className="tnum">
              {msgs.data.items.map((m) => (
                <tr key={m.id} className="hover:bg-canvas">
                  <Td>
                    <Link href={`/inbox?c=${m.contact.id}`} className="font-semibold hover:text-brand">{m.contact.name || "—"}</Link>
                    <Mono className="block whitespace-nowrap text-muted">{phone(m.contact.phone)}</Mono>
                  </Td>
                  <Td>
                    <span className="inline-flex items-center gap-1.5">
                      <Ticks status={m.status} error={m.error_message} />
                      <Badge tone={m.status === "failed" ? "red" : m.status === "read" ? "blue" : m.status === "delivered" ? "green" : "neutral"}>{STATUS_LABEL[m.status] || m.status}</Badge>
                    </span>
                  </Td>
                  <Td className="hidden whitespace-nowrap text-muted md:table-cell">{timeOnly(m.sent_at) || "—"}</Td>
                  <Td className="hidden whitespace-nowrap text-muted md:table-cell">{timeOnly(m.delivered_at) || "—"}</Td>
                  <Td className="hidden whitespace-nowrap text-muted md:table-cell">{timeOnly(m.read_at) || "—"}</Td>
                  <Td className="max-w-xs text-[12.5px] text-danger">{m.error_message ? <>{m.error_code && <Mono className="mr-1 text-faint">#{m.error_code}</Mono>}{m.error_message}</> : <span className="text-faint">—</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-end gap-1 px-4 py-3 text-[13px] text-muted">
            <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page" icon={<ChevronLeft className="size-4" />} />
            <span className="tnum px-2">Page {page} / {pages}</span>
            <Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page" icon={<ChevronRight className="size-4" />} />
          </div>
        )}
      </Card>
      <ConfirmDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={() => act("cancel")} loading={busy} danger title="Cancel this campaign?" confirmLabel="Cancel campaign">
        Messages not yet sent will be cancelled. Messages already sent can&apos;t be taken back.
      </ConfirmDialog>
    </>
  );
}
