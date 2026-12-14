"use client";
import { ArrowRight, BookUser, CircleX, Eye, MessageSquareReply, Plug, Send, Upload } from "lucide-react";
import Link from "next/link";
import { ActivityChart } from "@/components/activity-chart";
import { useFeature, useMe } from "@/components/session";
import { Badge, CampaignPill, Card, CardHeader, EmptyState, ErrorBox, LinkButton, PageHeader, QualityBadge, Skeleton, cx } from "@/components/ui";
import { dateOnly, num, pct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Dashboard } from "@/lib/types";

function Kpi({ label, value, sub, icon, tone = "ink", delay = 0 }: { label: string; value: string; sub?: React.ReactNode; icon: React.ReactNode; tone?: "ink" | "brand" | "blue" | "red" | "amber"; delay?: number }) {
  const t = { ink: "text-ink-2 bg-sunken", brand: "text-brand bg-brand-50", blue: "text-info bg-info-50", red: "text-danger bg-danger-50", amber: "text-warn bg-warn-50" }[tone];
  return (
    <div className="animate-rise bg-surface px-5 py-4" style={{ animationDelay: `${delay}ms` }}>
      <div className="flex items-center gap-2">
        <span className={cx("grid size-6 place-items-center rounded-md [&>svg]:size-3.5", t)}>{icon}</span>
        <p className="text-[12.5px] font-semibold text-muted">{label}</p>
      </div>
      <p className="tnum mt-2.5 text-[28px] leading-none font-extrabold tracking-tight text-ink">{value}</p>
      {sub && <p className="mt-1.5 text-[12px] text-muted">{sub}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const me = useMe();
  const canImport = useFeature("import");
  const canSend = useFeature("campaigns");
  const { data: d, error, loading, reload } = useApi<Dashboard>("/api/dashboard?days=30", { poll: 30000 });
  const firstName = (me.name || "").split(" ")[0];
  const hasActivity = d ? d.series.some((r) => r.sent || r.received || r.failed) : false;

  return (
    <>
      <PageHeader
        title={firstName ? `Namaste, ${firstName}` : "Dashboard"}
        sub="Your WhatsApp messages over the last 30 days."
        actions={
          <>
            {canImport && (
              <LinkButton href="/contacts/import" icon={<Upload className="size-4" />}>
                Import customers
              </LinkButton>
            )}
            {canSend && (
              <LinkButton href="/campaigns/new" variant="primary" icon={<Send className="size-4" />}>
                New campaign
              </LinkButton>
            )}
          </>
        }
      />
      {error && <ErrorBox message={error} onRetry={() => reload()} className="mb-6" />}

      {d && !d.whatsapp_connected && (
        <div className="mb-6 flex flex-col gap-4 overflow-hidden rounded-xl border border-frame bg-frame p-5 text-frame-text animate-rise sm:flex-row sm:items-center">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/10 text-emerald-300">
            <Plug className="size-5" />
          </span>
          <div className="flex-1">
            <p className="text-[15px] font-bold text-white">Connect your WhatsApp number to start sending</p>
            <p className="mt-0.5 text-[13px] text-frame-text/80">You need your Phone Number ID, WhatsApp Business Account ID and access token from Meta. It takes about 5 minutes.</p>
          </div>
          <LinkButton href="/settings" variant="primary" className="bg-emerald-500 text-frame hover:bg-emerald-400" icon={<ArrowRight className="size-4" />}>
            Connect WhatsApp
          </LinkButton>
        </div>
      )}

      {/* KPI strip: one card with hairline dividers reads denser than six floating cards */}
      <Card className="mb-6 overflow-hidden">
        <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 xl:grid-cols-6">
          {loading && !d
            ? Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="bg-surface px-5 py-4">
                  <Skeleton className="h-3.5 w-24" />
                  <Skeleton className="mt-3 h-7 w-16" />
                </div>
              ))
            : d && (
                <>
                  <Kpi delay={0} icon={<BookUser />} label="Contacts" value={num(d.contacts.total)} sub={`${num(d.contacts.opted_in)} opted in`} />
                  <Kpi delay={40} icon={<Send />} tone="brand" label="Messages sent" value={num(d.messages.sent)} sub={d.messages.pending ? `${num(d.messages.pending)} waiting to send` : "Last 30 days"} />
                  <Kpi delay={80} icon={<Send />} tone="brand" label="Delivered" value={pct(d.messages.delivery_rate)} sub={`${num(d.messages.delivered)} messages`} />
                  <Kpi delay={120} icon={<Eye />} tone="blue" label="Read" value={pct(d.messages.read_rate)} sub={`${num(d.messages.read)} of delivered`} />
                  <Kpi delay={160} icon={<CircleX />} tone="red" label="Failed" value={num(d.messages.failed)} sub={d.messages.failed ? <Link className="font-semibold text-danger underline-offset-2 hover:underline" href="/campaigns">See campaigns</Link> : "No failures"} />
                  <Kpi delay={200} icon={<MessageSquareReply />} tone="amber" label="Replies received" value={num(d.messages.received)} sub={d.unread_conversations ? <Link className="font-semibold text-brand underline-offset-2 hover:underline" href="/inbox">{num(d.unread_conversations)} unread chats</Link> : "All caught up"} />
                </>
              )}
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader title="Activity" sub="Messages per day, last 30 days" />
          <div className="px-5 py-4">
            {loading && !d ? <Skeleton className="h-52 w-full" /> : d && hasActivity ? <ActivityChart series={d.series} /> : (
              <EmptyState icon={<Send />} title="No messages yet" action={canSend && <LinkButton href="/campaigns/new" variant="primary">Send your first campaign</LinkButton>}>
                Once you send a campaign or get a reply, daily activity will show here.
              </EmptyState>
            )}
          </div>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="WhatsApp number" action={d && <Badge tone={d.whatsapp_connected ? "green" : "amber"} dot>{d.whatsapp_connected ? "Connected" : "Not connected"}</Badge>} />
            <div className="px-5 py-4">
              {loading && !d ? (
                <Skeleton className="h-14 w-full" />
              ) : d?.whatsapp ? (
                <div className="space-y-3">
                  <div>
                    <p className="font-bold">{d.whatsapp.verified_name || "Your business"}</p>
                    <p className="font-mono text-[13px] text-muted">{d.whatsapp.display_phone_number || "—"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <QualityBadge q={d.whatsapp.quality_rating} />
                    {d.whatsapp.messaging_limit_tier && <Badge>{d.whatsapp.messaging_limit_tier.replace(/_/g, " ").toLowerCase()}</Badge>}
                  </div>
                  <Link href="/settings" className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand hover:underline">
                    Connection settings <ArrowRight className="size-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="text-sm text-muted">
                  <p>No number connected. Campaigns and replies won&apos;t send until you connect.</p>
                  <LinkButton href="/settings" size="sm" variant="primary" className="mt-3">
                    Connect now
                  </LinkButton>
                </div>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Recent campaigns" action={<Link href="/campaigns" className="text-[13px] font-semibold text-brand hover:underline">View all</Link>} />
            {loading && !d ? (
              <div className="p-5"><Skeleton className="h-24 w-full" /></div>
            ) : d && d.recent_campaigns.length ? (
              <ul>
                {d.recent_campaigns.map((c) => (
                  <li key={c.id} className="border-b border-line last:border-0">
                    <Link href={`/campaigns/${c.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-canvas">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{c.name}</p>
                        <p className="text-[12px] text-muted">{num(c.total)} recipients · {dateOnly(c.created_at)}</p>
                      </div>
                      <CampaignPill status={c.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState className="py-8" title="No campaigns yet">Your last five campaigns will appear here.</EmptyState>
            )}
          </Card>
        </div>
      </div>
      {d && canImport && d.contacts.total === 0 && (
        <p className="mt-6 text-center text-[13px] text-muted">
          Tip: start by <Link href="/contacts/import" className="font-semibold text-brand hover:underline">importing your customers</Link> from Excel.
        </p>
      )}
    </>
  );
}
