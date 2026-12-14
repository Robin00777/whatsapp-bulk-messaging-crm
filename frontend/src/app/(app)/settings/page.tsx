"use client";
import { CircleAlert, KeyRound, Plug, RefreshCw, Unplug } from "lucide-react";
import { useState } from "react";
import { useMe } from "@/components/session";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, ConfirmDialog, ErrorBox, Field, Input, LoadingBlock, Mono, Notice, PageHeader, QualityBadge, qualityTone, cx } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { num, relative } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { WaAccount } from "@/lib/types";

export default function SettingsPage() {
  const me = useMe();
  const toast = useToast();
  const isOwner = me.role === "owner";
  const { data: acc, error, loading, reload, setData } = useApi<WaAccount>("/api/whatsapp/account");
  const [form, setForm] = useState({ phone_number_id: "", waba_id: "", access_token: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy("connect");
    setErr(null);
    try {
      const r = await api<WaAccount>("/api/whatsapp/account", { method: "PUT", body: { ...form, phone_number_id: form.phone_number_id.trim(), waba_id: form.waba_id.trim(), access_token: form.access_token.trim() } });
      setData(r);
      setForm({ phone_number_id: "", waba_id: "", access_token: "" });
      setEditing(false);
      if (r.connected && r.warning) setWarning(r.warning);
      toast("WhatsApp connected");
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  async function refresh() {
    setBusy("refresh");
    try {
      setData(await api<WaAccount>("/api/whatsapp/account/refresh", { method: "POST" }));
      toast("Details updated from Meta");
    } catch (e) {
      toast(errMsg(e), "error");
      reload(true);
    } finally {
      setBusy(null);
    }
  }
  async function disconnect() {
    setBusy("disconnect");
    try {
      await api("/api/whatsapp/account", { method: "DELETE" });
      setData({ connected: false });
      setConfirm(false);
      toast("WhatsApp disconnected");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(null);
    }
  }

  const showForm = acc && (!acc.connected || editing);

  return (
    <>
      <PageHeader title="Settings" sub="Your WhatsApp connection and login." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="WhatsApp connection"
              sub="Your WhatsApp Business number from Meta."
              action={acc && <Badge tone={acc.connected ? (acc.status === "error" ? "red" : "green") : "amber"} dot>{acc.connected ? (acc.status === "error" ? "Problem" : "Connected") : "Not connected"}</Badge>}
            />
            {error ? (
              <ErrorBox message={error} onRetry={() => reload()} className="m-5" />
            ) : loading && !acc ? (
              <LoadingBlock />
            ) : acc?.connected ? (
              <div className="p-5">
                {warning && <Notice tone="amber" icon={<CircleAlert />} className="mb-4">{warning}</Notice>}
                {acc.status === "error" && <Notice tone="red" icon={<CircleAlert />} className="mb-4" title="Meta returned an error last time we checked">Press Refresh. If it keeps failing, your access token may have expired. Connect again with a new token.</Notice>}
                <div className="flex flex-wrap items-start gap-4">
                  <span className={cx("grid size-12 place-items-center rounded-xl text-white", qualityTone(acc.quality_rating) === "red" ? "bg-danger" : qualityTone(acc.quality_rating) === "amber" ? "bg-warn" : "bg-brand")}>
                    <Plug className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[17px] font-bold">{acc.verified_name || "Unnamed business"}</p>
                    <p className="font-mono text-[14px] text-ink-2">{acc.display_phone_number || "—"}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5"><QualityBadge q={acc.quality_rating} /></div>
                  </div>
                </div>
                <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
                  {[
                    ["Messaging tier", acc.messaging_limit_tier ? acc.messaging_limit_tier.replace(/^TIER_/, "").replace(/_/g, " ") : "Unknown"],
                    ["Daily limit", acc.daily_limit === null ? "Unlimited" : `${num(acc.daily_limit)} customers`],
                    ["Send speed", `${acc.rate_per_second} / second`],
                    ["Last checked", relative(acc.last_checked_at)],
                  ].map(([k, v]) => (
                    <div key={k} className="bg-surface px-3.5 py-3"><dt className="text-[12px] font-semibold text-muted">{k}</dt><dd className="tnum mt-0.5 font-bold">{v}</dd></div>
                  ))}
                </dl>
                <dl className="mt-4 grid gap-2 text-[13px] sm:grid-cols-2">
                  <div><dt className="text-muted">Phone Number ID</dt><dd><Mono>{acc.phone_number_id}</Mono></dd></div>
                  <div><dt className="text-muted">WhatsApp Business Account ID</dt><dd><Mono>{acc.waba_id}</Mono></dd></div>
                </dl>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Button icon={<RefreshCw className={cx("size-4", busy === "refresh" && "animate-spin")} />} onClick={refresh} disabled={!!busy}>Refresh</Button>
                  {isOwner && !editing && <Button icon={<KeyRound className="size-4" />} onClick={() => setEditing(true)}>Update token</Button>}
                  {isOwner && <Button variant="ghost" className="text-danger hover:bg-danger-50" icon={<Unplug className="size-4" />} onClick={() => setConfirm(true)}>Disconnect</Button>}
                </div>
              </div>
            ) : (
              <div className="px-5 pt-5">
                <Notice tone="amber" icon={<CircleAlert />} title="No number connected">Campaigns, replies and template sync need a connected number.</Notice>
              </div>
            )}
            {showForm && (
              isOwner ? (
                <form onSubmit={connect} className="space-y-4 border-t border-line p-5 first:border-0">
                  <h3 className="font-bold">{acc?.connected ? "Connect again with new details" : "Connect your number"}</h3>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Phone Number ID" required hint="Digits only">{(id) => <Input id={id} required inputMode="numeric" pattern="\d{5,30}" value={form.phone_number_id} onChange={(e) => setForm({ ...form, phone_number_id: e.target.value })} className="font-mono" placeholder="1234567890123" />}</Field>
                    <Field label="WhatsApp Business Account ID" required hint="Digits only">{(id) => <Input id={id} required inputMode="numeric" pattern="\d{5,30}" value={form.waba_id} onChange={(e) => setForm({ ...form, waba_id: e.target.value })} className="font-mono" placeholder="1029384756" />}</Field>
                  </div>
                  <Field label="Permanent access token" required hint="Stored encrypted. We never show it again.">
                    {(id) => <Input id={id} required type="password" autoComplete="off" minLength={20} value={form.access_token} onChange={(e) => setForm({ ...form, access_token: e.target.value })} className="font-mono" placeholder="EAAG…" />}
                  </Field>
                  {err && <ErrorBox message={err} />}
                  <div className="flex gap-2">
                    <Button type="submit" variant="primary" loading={busy === "connect"} icon={<Plug className="size-4" />}>Connect WhatsApp</Button>
                    {editing && <Button type="button" onClick={() => setEditing(false)}>Cancel</Button>}
                  </div>
                </form>
              ) : (
                <p className="p-5 text-sm text-muted">Ask your business owner to connect WhatsApp.</p>
              )
            )}
          </Card>
          {acc?.connected && (
            <div id="limit" className="scroll-mt-20">
              <Card>
                <CardHeader title="Raise your daily limit" sub={acc.daily_limit === null ? "Your number has no daily limit." : `Now: ${num(acc.daily_limit)} new customers in 24 hours. Meta sets this, not this app.`} />
                <div className="space-y-3 p-5 text-sm text-ink-2">
                  <p>Meta raises it in steps: <b>250 → 2,000 → 10,000 → 1,00,000 → unlimited</b>.</p>
                  <ul className="list-disc space-y-1.5 pl-5">
                    <li><b>From 250 to 2,000:</b> verify your business in <a className="font-semibold text-brand hover:underline" href="https://business.facebook.com/settings/security" target="_blank" rel="noreferrer">Meta Business Settings → Security Center</a>. Meta then reviews your message quality.</li>
                    <li><b>After 2,000:</b> it goes up by itself when you use at least half of your limit within 7 days and quality stays high.</li>
                    <li>Message only customers who agreed. Blocks and reports stop the limit from growing.</li>
                  </ul>
                  <p className="text-muted">You can still select everyone in one campaign. Messages over the limit wait and go out by themselves. Press Refresh above to check for a new limit; during campaigns it is also checked every 6 hours.</p>
                </div>
              </Card>
            </div>
          )}
          <PasswordCard />
        </div>

        <Card as="div" className="self-start bg-canvas">
          <CardHeader title="Where do I find these?" />
          <ol className="space-y-3.5 p-5 text-[13px] text-ink-2">
            {[
              <>Open <b>business.facebook.com</b> and go to <b>WhatsApp Manager</b>.</>,
              <>In <b>developers.facebook.com</b> → your app → <b>WhatsApp → API Setup</b>, copy the <b>Phone Number ID</b> and <b>WhatsApp Business Account ID</b>.</>,
              <>For the token: Business Settings → <b>Users → System users</b> → add a system user (Admin) → <b>Generate token</b> with <Mono>whatsapp_business_messaging</Mono> and <Mono>whatsapp_business_management</Mono>. Choose &quot;Never expire&quot;.</>,
              <>Paste all three here and press Connect. We check them with Meta straight away.</>,
            ].map((t, i) => (
              <li key={i} className="flex gap-3">
                <span className="tnum grid size-5 shrink-0 place-items-center rounded-full bg-frame text-[11px] font-bold text-white">{i + 1}</span>
                <span>{t}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={disconnect} loading={busy === "disconnect"} danger title="Disconnect WhatsApp?" confirmLabel="Disconnect">
        Running and scheduled campaigns will be paused. You won&apos;t receive replies until you connect again.
      </ConfirmDialog>
    </>
  );
}

function PasswordCard() {
  const toast = useToast();
  const [f, setF] = useState({ current_password: "", new_password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (f.new_password !== f.confirm) return setErr("New passwords don't match");
    setBusy(true);
    setErr(null);
    try {
      await api("/api/auth/change-password", { body: { current_password: f.current_password, new_password: f.new_password } });
      setF({ current_password: "", new_password: "", confirm: "" });
      toast("Password changed");
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader title="Change password" />
      <form onSubmit={save} className="grid gap-4 p-5 sm:grid-cols-3">
        <Field label="Current password">{(id) => <Input id={id} type="password" required autoComplete="current-password" value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} />}</Field>
        <Field label="New password" hint="At least 8 characters">{(id) => <Input id={id} type="password" required minLength={8} autoComplete="new-password" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} />}</Field>
        <Field label="Repeat new password">{(id) => <Input id={id} type="password" required minLength={8} autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} />}</Field>
        {err && <ErrorBox message={err} className="sm:col-span-3" />}
        <div className="sm:col-span-3"><Button type="submit" variant="primary" loading={busy}>Change password</Button></div>
      </form>
    </Card>
  );
}
