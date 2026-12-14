"use client";
import { CircleAlert, CreditCard, ExternalLink, RefreshCw, Wallet } from "lucide-react";
import { useState } from "react";
import { useMe } from "@/components/session";
import { SpendChart } from "@/components/spend-chart";
import { useToast } from "@/components/toast";
import { WalletView } from "@/components/wallet-view";
import { Badge, Button, Card, CardHeader, Checkbox, EmptyState, ErrorBox, Field, Input, LinkButton, LoadingBlock, Modal, Notice, PageHeader, Progress, Table, Td, Th } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { categoryName, money, num, relative } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Billing, Budget } from "@/lib/types";

const META_BILLING = "https://business.facebook.com/billing_hub/";

export default function BillingPage() {
  const me = useMe();
  const { data: d, error, loading, reload, setData } = useApi<Billing>("/api/billing");
  const [editing, setEditing] = useState(false);

  if (loading && !d) return <><Header /><Card><LoadingBlock rows={8} /></Card></>;
  if (error && !d) return <><Header /><ErrorBox message={error} onRetry={() => reload()} /></>;
  if (!d) return null;
  if (d.mode === "wallet") return <WalletView w={d} loading={loading} reload={() => reload()} />;
  if (!d.connected)
    return (
      <>
        <Header />
        <Card><EmptyState icon={<CreditCard />} title="Connect WhatsApp first" action={<LinkButton href="/settings" variant="primary">Open settings</LinkButton>}>Your spend appears here once your WhatsApp number is connected.</EmptyState></Card>
      </>
    );

  const cur = d.currency;
  const b = d.budget;
  const used = b.monthly_budget ? (100 * d.spent_this_month) / b.monthly_budget : 0;
  const blocked = d.can_send === "BLOCKED";

  return (
    <>
      <PageHeader
        title="Billing"
        sub="What you spend on WhatsApp messages. Meta charges your card directly."
        actions={<Button icon={<RefreshCw className="size-4" />} loading={loading} onClick={() => reload()}>Refresh</Button>}
      />

      {error && <ErrorBox message={error} className="mb-5" />}
      {(blocked || d.issues.length > 0) && (
        <Notice tone={blocked ? "red" : "amber"} icon={<CircleAlert />} title={blocked ? "Meta has blocked sending from this account" : "Meta reports a problem with this account"} className="mb-5">
          <ul className="space-y-1">{(d.issues.length ? d.issues : ["Open Meta billing to see what is missing."]).map((i) => <li key={i}>{i}</li>)}</ul>
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5">
          <p className="text-[13px] font-semibold text-muted">Spent this month</p>
          <p className="mt-2 text-[34px] leading-none font-extrabold tracking-tight">{money(d.spent_this_month, cur)}</p>
          <p className="mt-2 text-[13px] text-muted">{num(d.messages_this_month)} messages · updated {relative(d.checked_at).toLowerCase()}</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[13px] font-semibold text-muted">Budget left this month</p>
            {me.role === "owner" && <button onClick={() => setEditing(true)} className="text-[13px] font-semibold text-brand hover:underline">{b.monthly_budget ? "Change" : "Set budget"}</button>}
          </div>
          {b.monthly_budget ? (
            <>
              <p className="mt-2 text-[34px] leading-none font-extrabold tracking-tight">{money(b.remaining ?? 0, cur)}</p>
              <Progress value={used} tone={used >= 80 ? "warn" : "brand"} className="mt-3" />
              <p className="mt-2 text-[13px] text-muted">of {money(b.monthly_budget, cur)} · {b.stop_at_budget ? "campaigns wait when it is used up" : "campaigns keep sending past it"}</p>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">No limit set. Set a monthly budget so a campaign can&apos;t cost more than you planned.</p>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[13px] font-semibold text-muted">Payment card</p>
            {d.can_send && <Badge tone={blocked ? "red" : d.can_send === "AVAILABLE" ? "green" : "amber"} dot>{blocked ? "Sending blocked" : d.can_send === "AVAILABLE" ? "Sending allowed" : "Sending limited"}</Badge>}
          </div>
          <p className="mt-2 text-sm text-ink-2">Your card is saved with Meta, not here. Add or change it on Meta&apos;s secure page.</p>
          <a href={META_BILLING} target="_blank" rel="noreferrer" className="mt-4 inline-flex h-9 items-center gap-2 rounded-md bg-brand px-3.5 text-sm font-semibold text-white hover:bg-brand-600">
            <CreditCard className="size-4" /> Manage card on Meta <ExternalLink className="size-3.5" />
          </a>
        </Card>
      </div>

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader title="Daily spend" sub="Last 30 days" />
          <div className="p-5"><SpendChart series={d.series} currency={cur} /></div>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="This month by type" />
            {d.by_category.length ? (
              <Table>
                <thead><tr><Th>Type</Th><Th className="text-right">Messages</Th><Th className="text-right">Cost</Th></tr></thead>
                <tbody className="tnum">
                  {d.by_category.map((c) => (
                    <tr key={c.category}><Td className="font-semibold">{categoryName(c.category)}</Td><Td className="text-right">{num(c.volume)}</Td><Td className="text-right">{money(c.cost, cur)}</Td></tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <p className="px-5 py-6 text-sm text-muted">No messages this month yet.</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Add your card" />
            <ol className="list-decimal space-y-2 py-4 pr-5 pl-9 text-sm text-ink-2">
              <li>Press <b>Manage card on Meta</b> and log in with the Facebook account that owns your business.</li>
              <li>Choose your business, then open <b>Accounts</b> and pick your WhatsApp account.</li>
              <li>Open <b>Payment methods</b>, then add your card. Meta may word this a little differently.</li>
              <li>Come back here and press <b>Refresh</b>.</li>
            </ol>
          </Card>
        </div>
      </div>
      <p className="mt-5 text-[12.5px] text-muted">Figures come from Meta, can lag by a few hours and may not include tax. Meta&apos;s invoice is the final amount.</p>

      <BudgetModal key={String(editing)} open={editing} budget={b} currency={cur} onClose={() => setEditing(false)} onSaved={(budget) => { setData({ ...d, budget }); setEditing(false); }} />
    </>
  );
}

function Header() {
  return <PageHeader title="Billing" sub="What you spend on WhatsApp messages. Meta charges your card directly." />;
}

function BudgetModal({ open, budget, currency, onClose, onSaved }: { open: boolean; budget: Budget; currency: string; onClose: () => void; onSaved: (b: Budget) => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState(budget.monthly_budget ? String(budget.monthly_budget) : "");
  const [stop, setStop] = useState(budget.stop_at_budget);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const b = await api<Budget>("/api/billing/budget", { method: "PUT", body: { monthly_budget: amount ? Number(amount) : null, stop_at_budget: stop } });
      toast(amount ? "Budget saved" : "Budget removed");
      onSaved(b);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Monthly budget" footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="budget" variant="primary" loading={busy} icon={<Wallet className="size-4" />}>Save budget</Button></>}>
      <form id="budget" onSubmit={save} className="space-y-4">
        <Field label={`Amount (${currency})`} hint="Leave empty for no limit. Starts again on the 1st of each month.">{(id) => <Input id={id} type="number" min={1} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5000" />}</Field>
        <Checkbox checked={stop} onChange={setStop} label="Hold campaigns when the budget is used up" description="Waiting messages go out when you raise the budget or the next month starts. Because Meta's figures lag, a little more can be spent. Inbox replies are never held." />
        {err && <ErrorBox message={err} />}
      </form>
    </Modal>
  );
}
