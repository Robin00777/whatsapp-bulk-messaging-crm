"use client";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { api, errMsg } from "@/lib/api";
import { categoryName, money } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { AdminTenant, WalletInfo } from "@/lib/types";
import { useToast } from "./toast";
import { Button, ErrorBox, Field, Input, LoadingBlock, Modal, Notice, Switch, Tabs } from "./ui";
import { WalletEntries } from "./wallet-view";

const CATS = ["marketing", "utility", "authentication", "service"] as const;

/** Super admin: turn the prepaid wallet on for one business, set its prices, add or remove balance. */
export function AdminWallet({ tenant, onClose, onChange }: { tenant: AdminTenant; onClose: () => void; onChange: () => void }) {
  const { data: w, error, setData } = useApi<WalletInfo>(`/api/admin/tenants/${tenant.id}/wallet`);
  const saved = (x: WalletInfo) => { setData(x); onChange(); };
  return (
    <Modal open onClose={onClose} size="lg" title={`Balance for ${tenant.name}`} footer={<Button onClick={onClose}>Close</Button>}>
      {error ? <ErrorBox message={error} /> : !w ? <LoadingBlock rows={6} /> : (
        <div className="grid gap-6 md:grid-cols-2">
          <Prices key={String(w.enabled)} w={w} tenant={tenant} onSaved={saved} />
          <Adjust w={w} tenant={tenant} onSaved={saved} />
          <div className="-mx-5 border-t border-line pt-3 md:col-span-2">
            <p className="px-5 pb-2 text-sm font-bold">History</p>
            <WalletEntries w={w} />
          </div>
        </div>
      )}
    </Modal>
  );
}

function Prices({ w, tenant, onSaved }: { w: WalletInfo; tenant: AdminTenant; onSaved: (w: WalletInfo) => void }) {
  const toast = useToast();
  const [on, setOn] = useState(w.enabled);
  const [p, setP] = useState<Record<string, string>>(Object.fromEntries(CATS.map((c) => [c, w.rates[c.toUpperCase()] ? String(w.rates[c.toUpperCase()]) : ""])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      onSaved(await api<WalletInfo>(`/api/admin/tenants/${tenant.id}/wallet`, { method: "PUT", body: { enabled: on, ...Object.fromEntries(CATS.map((c) => [c, Number(p[c]) || 0])) } }));
      toast("Prices saved");
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div><p className="text-sm font-bold">Prepaid balance</p><p className="text-[12.5px] text-muted">{on ? "Messages are paid from the balance" : "Off: they pay Meta with their own card"}</p></div>
        <Switch checked={on} onChange={setOn} label="Prepaid balance" />
      </div>
      {on && (
        <>
          <Notice tone="amber" icon={<CircleAlert />}>Meta must charge <b>your</b> card for this WhatsApp account. If their card is on it, they pay twice.</Notice>
          <div className="grid grid-cols-2 gap-3">
            {CATS.map((c) => (
              <Field key={c} label={`${categoryName(c)} (₹)`} hint={c === "service" ? "After 1,000 free a month" : "Per message"}>
                {(id) => <Input id={id} type="number" step="0.001" min={c === "service" ? 0 : 0.001} max={100} required={c !== "service"} value={p[c]} onChange={(e) => setP({ ...p, [c]: e.target.value })} />}
              </Field>
            ))}
          </div>
          <p className="text-[12.5px] text-muted">Set these above what Meta charges you, including GST. Check Meta&apos;s current India prices first: <a className="font-semibold text-brand hover:underline" href="https://business.whatsapp.com/products/platform-pricing#rates" target="_blank" rel="noreferrer">Meta price list</a></p>
        </>
      )}
      {err && <ErrorBox message={err} />}
      <Button type="submit" variant="primary" loading={busy}>Save settings</Button>
    </form>
  );
}

function Adjust({ w, tenant, onSaved }: { w: WalletInfo; tenant: AdminTenant; onSaved: (w: WalletInfo) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<WalletInfo>(`/api/admin/tenants/${tenant.id}/wallet/adjust`, { body: { amount: Number(amount) * (mode === "add" ? 1 : -1), note } });
      toast(`${money(Number(amount))} ${mode === "add" ? "added to" : "removed from"} ${tenant.name}`);
      setAmount("");
      setNote("");
      onSaved(r);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="space-y-4 rounded-lg border border-line bg-canvas p-4">
      <div><p className="text-[13px] font-semibold text-muted">Current balance</p><p className="text-[28px] leading-tight font-extrabold tracking-tight">{money(w.balance)}</p></div>
      <Tabs value={mode} onChange={setMode} items={[{ value: "add", label: "Add" }, { value: "remove", label: "Remove" }]} />
      <Field label="Amount (₹)" required>{(id) => <Input id={id} type="number" min={0.01} step="0.01" max={10000000} required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="1000" />}</Field>
      <Field label="Note" hint="The business sees this, e.g. UPI reference">{(id) => <Input id={id} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="UPI payment, 14 Dec" />}</Field>
      {err && <ErrorBox message={err} />}
      <Button type="submit" variant="primary" loading={busy} disabled={!w.enabled || !(Number(amount) > 0)}>{mode === "add" ? "Add balance" : "Remove balance"}</Button>
      {!w.enabled && <p className="text-[12.5px] text-muted">Turn on prepaid balance and save first.</p>}
    </form>
  );
}
