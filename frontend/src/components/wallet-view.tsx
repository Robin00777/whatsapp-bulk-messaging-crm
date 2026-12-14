"use client";
import { CircleAlert, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { api, errMsg } from "@/lib/api";
import { categoryName, dateTime, money, num } from "@/lib/format";
import type { WalletInfo } from "@/lib/types";
import { useMe } from "./session";
import { SpendChart } from "./spend-chart";
import { useToast } from "./toast";
import { Button, Card, CardHeader, ErrorBox, Field, Input, Modal, Notice, PageHeader, Table, Td, Th } from "./ui";

/** Billing page of a prepaid business: balance, prices, spend and payments. */
export function WalletView({ w, loading, reload }: { w: WalletInfo; loading: boolean; reload: () => void }) {
  const owner = useMe().role === "owner";
  const [adding, setAdding] = useState(false);
  const canPay = w.online_payment && owner;
  const marketing = w.rates.MARKETING || 0;

  return (
    <>
      <PageHeader
        title="Billing"
        sub="Messages are paid from your balance."
        actions={
          <>
            <Button icon={<RefreshCw className="size-4" />} loading={loading} onClick={reload}>Refresh</Button>
            {canPay && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add balance</Button>}
          </>
        }
      />
      {w.balance < marketing && (
        <Notice tone="red" icon={<CircleAlert />} title="Your balance is too low to send" className="mb-5">
          Waiting messages go out as soon as balance is added. {!canPay && "Ask your service provider to add balance."}
        </Notice>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5">
          <p className="text-[13px] font-semibold text-muted">Available balance</p>
          <p className="mt-2 text-[34px] leading-none font-extrabold tracking-tight">{money(w.balance)}</p>
          <p className="mt-2 text-[13px] text-muted">{marketing > 0 && w.balance >= marketing ? `Enough for about ${num(Math.floor(w.balance / marketing))} marketing messages` : w.online_payment ? "Add balance to send messages" : "Contact your service provider to add balance"}</p>
        </Card>
        <Card className="p-5">
          <p className="text-[13px] font-semibold text-muted">Spent this month</p>
          <p className="mt-2 text-[34px] leading-none font-extrabold tracking-tight">{money(w.spent_this_month)}</p>
          <p className="mt-2 text-[13px] text-muted">{num(w.messages_this_month)} paid messages</p>
        </Card>
        <Card className="p-5">
          <p className="text-[13px] font-semibold text-muted">Price per message</p>
          <dl className="mt-2 space-y-1 text-sm">
            {Object.entries(w.rates).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-ink-2">{categoryName(k)}</dt><dd className="tnum font-semibold">{v ? money(v) : "Free"}</dd></div>)}
          </dl>
        </Card>
      </div>
      <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader title="Daily spend" sub="Last 30 days" />
          <div className="p-5"><SpendChart series={w.series} currency="INR" /></div>
        </Card>
        <Card>
          <CardHeader title="This month by type" />
          {w.by_category.length ? (
            <Table>
              <thead><tr><Th>Type</Th><Th className="text-right">Messages</Th><Th className="text-right">Cost</Th></tr></thead>
              <tbody className="tnum">{w.by_category.map((c) => <tr key={c.category}><Td className="font-semibold">{categoryName(c.category)}</Td><Td className="text-right">{num(c.volume)}</Td><Td className="text-right">{money(c.cost)}</Td></tr>)}</tbody>
            </Table>
          ) : <p className="px-5 py-6 text-sm text-muted">No paid messages this month yet.</p>}
        </Card>
      </div>
      <Card className="mt-5">
        <CardHeader title="Balance added" />
        <WalletEntries w={w} />
      </Card>
      <p className="mt-5 text-[12.5px] text-muted">A template is charged when it is sent. If WhatsApp reports that it failed, the amount comes back to your balance. Your first 1,000 replies each month are free on every number.</p>
      {adding && <AddBalance onClose={() => setAdding(false)} onPaid={() => { setAdding(false); reload(); }} />}
    </>
  );
}

export function WalletEntries({ w }: { w: WalletInfo }) {
  if (!w.entries.length) return <p className="px-5 py-6 text-sm text-muted">Nothing added yet.</p>;
  return (
    <Table>
      <thead><tr><Th>Date</Th><Th>Details</Th><Th className="text-right">Amount</Th></tr></thead>
      <tbody className="tnum">
        {w.entries.map((e) => (
          <tr key={e.id}>
            <Td className="whitespace-nowrap text-muted">{dateTime(e.created_at)}</Td>
            <Td>{e.note || (e.amount > 0 ? "Balance added" : "Balance removed")}</Td>
            <Td className="text-right font-semibold whitespace-nowrap">{e.amount > 0 ? "+" : "−"}{money(Math.abs(e.amount))}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

type RazorpayResult = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RazorpayWindow = Window & { Razorpay?: new (o: Record<string, unknown>) => { open: () => void } };

function loadCheckout(): Promise<void> {
  if ((window as RazorpayWindow).Razorpay) return Promise.resolve();
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => ok();
    s.onerror = () => fail(new Error("The payment window could not load. Check your internet or ad blocker."));
    document.head.appendChild(s);
  });
}

function AddBalance({ onClose, onPaid }: { onClose: () => void; onPaid: () => void }) {
  const me = useMe();
  const toast = useToast();
  const [amount, setAmount] = useState("1000");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirm(r: RazorpayResult) {
    try {
      const v = await api<{ credited: boolean }>("/api/billing/wallet/verify", { body: { order_id: r.razorpay_order_id, payment_id: r.razorpay_payment_id, signature: r.razorpay_signature } });
      toast(v.credited ? "Balance added" : "Payment received. The balance updates when the bank confirms it.");
      onPaid();
    } catch (e) {
      setErr(`${errMsg(e)} If money was taken, the balance is added automatically in a few minutes. Payment ID: ${r.razorpay_payment_id}`);
      setBusy(false);
    }
  }
  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await loadCheckout();
      const o = await api<{ order_id: string; key_id: string; amount_paise: number; business: string }>("/api/billing/wallet/order", { body: { amount: Number(amount) } });
      new (window as RazorpayWindow).Razorpay!({
        key: o.key_id, order_id: o.order_id, amount: o.amount_paise, currency: "INR", name: o.business, description: "WhatsApp message balance",
        prefill: { email: me.email }, theme: { color: "#0f7a5c" }, handler: confirm, modal: { ondismiss: () => setBusy(false) },
      }).open();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} size="sm" title="Add balance" sub="Pay by UPI, card or net banking through Razorpay." footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="topup" variant="primary" loading={busy}>Pay {Number(amount) > 0 ? money(Number(amount)) : ""}</Button></>}>
      <form id="topup" onSubmit={pay} className="space-y-3">
        <Field label="Amount (₹)" hint="From ₹100 to ₹5,00,000">{(id) => <Input id={id} type="number" min={100} max={500000} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} />}</Field>
        <div className="flex flex-wrap gap-2">{[500, 1000, 5000, 10000].map((a) => <Button key={a} type="button" size="sm" onClick={() => setAmount(String(a))}>{money(a)}</Button>)}</div>
        {err && <ErrorBox message={err} />}
      </form>
    </Modal>
  );
}
