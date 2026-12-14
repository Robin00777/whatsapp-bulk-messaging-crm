"use client";
import { Building2, KeyRound, Plus, Search, SlidersHorizontal, Wallet } from "lucide-react";
import { useState } from "react";
import { AdminWallet } from "@/components/admin-wallet";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, Mono, PageHeader, QualityBadge, Skeleton, Switch, Table, Td, Th, cx } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { dateOnly, money, num, pct } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { AdminStats, AdminTenant, Feature, Features } from "@/lib/types";

export default function AdminPage() {
  const toast = useToast();
  const stats = useApi<AdminStats>("/api/admin/stats");
  const { data, error, loading, reload, setData } = useApi<AdminTenant[]>("/api/admin/tenants");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [suspend, setSuspend] = useState<AdminTenant | null>(null);
  const [reset, setReset] = useState<AdminTenant | null>(null);
  const [wallet, setWallet] = useState<AdminTenant | null>(null);
  const [feat, setFeat] = useState<AdminTenant | null>(null);
  const [busy, setBusy] = useState(false);

  const list = (data || []).filter((t) => !q || `${t.name} ${t.owner?.email || ""} ${t.whatsapp?.display_phone_number || ""}`.toLowerCase().includes(q.toLowerCase()));

  async function setStatus(t: AdminTenant, status: "active" | "suspended") {
    setBusy(true);
    try {
      await api(`/api/admin/tenants/${t.id}`, { method: "PATCH", body: { status } });
      setData((l) => l?.map((x) => (x.id === t.id ? { ...x, status } : x)) ?? null);
      toast(status === "active" ? `${t.name} activated` : `${t.name} suspended`);
      setSuspend(null);
      stats.reload(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }

  const s = stats.data;
  const delivered = s && s.messages_out ? (100 * s.delivered) / s.messages_out : 0;

  return (
    <>
      <PageHeader title="Businesses" sub="Every client account on the platform." actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add business</Button>} />
      <Card className="mb-6 overflow-hidden">
        <div className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 xl:grid-cols-6">
          {!s
            ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-surface px-5 py-4"><Skeleton className="h-3.5 w-20" /><Skeleton className="mt-3 h-7 w-14" /></div>)
            : ([
                ["Businesses", num(s.tenants_total), `${num(s.tenants_active)} active · ${num(s.tenants_inactive)} suspended`],
                ["WhatsApp connected", num(s.whatsapp_connected), s.tenants_total ? `${pct((100 * s.whatsapp_connected) / s.tenants_total)} of businesses` : "—"],
                ["Contacts", num(s.contacts_total), "Across all businesses"],
                ["Campaigns", num(s.campaigns_total), "All time"],
                ["Messages sent", num(s.messages_out), `${pct(delivered)} delivered · ${num(s.failed)} failed`],
                ["Replies received", num(s.messages_in), `${num(s.read)} messages read`],
              ] as const).map(([k, v, sub], i) => (
                <div key={k} className="animate-rise bg-surface px-5 py-4" style={{ animationDelay: `${i * 40}ms` }}>
                  <p className="text-[12.5px] font-semibold text-muted">{k}</p>
                  <p className="tnum mt-2 text-[28px] leading-none font-extrabold tracking-tight">{v}</p>
                  <p className="mt-1.5 text-[12px] text-muted">{sub}</p>
                </div>
              ))}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-line p-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search business, email or number" aria-label="Search businesses" className="pl-9" />
          </div>
        </div>
        {error ? (
          <ErrorBox message={error} onRetry={() => reload()} className="m-4" />
        ) : loading && !data ? (
          <LoadingBlock rows={6} />
        ) : !list.length ? (
          <EmptyState icon={<Building2 />} title={data?.length ? "No businesses match" : "No businesses yet"} action={!data?.length && <Button variant="primary" onClick={() => setAdding(true)}>Add the first business</Button>}>
            {data?.length ? "Try a different search." : "Create an account for each client. They log in with the owner email and password you set."}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr><Th>Business</Th><Th className="hidden md:table-cell">WhatsApp</Th><Th className="text-right">Contacts</Th><Th className="hidden text-right sm:table-cell">Messages</Th><Th className="text-right">Balance</Th><Th>Status</Th><Th className="hidden 2xl:table-cell">Created</Th><Th className="text-right">Actions</Th></tr>
            </thead>
            <tbody className="tnum">
              {list.map((t) => (
                <tr key={t.id} className={cx("hover:bg-canvas", t.status === "suspended" && "bg-canvas/70")}>
                  <Td>
                    <p className="font-semibold">{t.name}</p>
                    <p className="text-[12.5px] text-muted">{t.owner?.email || "No owner"}</p>
                  </Td>
                  <Td className="hidden md:table-cell">
                    {t.whatsapp ? (
                      <div className="space-y-1">
                        <Mono>{t.whatsapp.display_phone_number || "—"}</Mono>
                        <div><QualityBadge q={t.whatsapp.quality_rating} /></div>
                      </div>
                    ) : (
                      <span className="text-[12.5px] text-faint">Not connected</span>
                    )}
                  </Td>
                  <Td className="text-right">{num(t.contacts)}</Td>
                  <Td className="hidden text-right sm:table-cell">{num(t.messages_sent)}</Td>
                  <Td className="text-right whitespace-nowrap">{t.balance === null ? <span className="text-[12.5px] text-faint">Own card</span> : <span className={cx("font-semibold", t.balance <= 0 && "text-danger")}>{money(t.balance)}</span>}</Td>
                  <Td><Badge tone={t.status === "active" ? "green" : "red"} dot>{t.status === "active" ? "Active" : "Suspended"}</Badge></Td>
                  <Td className="hidden whitespace-nowrap text-muted lg:table-cell">{dateOnly(t.created_at)}</Td>
                  <Td className="text-right whitespace-nowrap">
                    <div className="inline-flex gap-1">
                      <Button size="sm" variant="ghost" icon={<Wallet className="size-3.5" />} onClick={() => setWallet(t)} title="Add balance and set message prices">Balance</Button>
                      <Button size="sm" variant="ghost" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => setFeat(t)} title="Choose what this business can use">Features</Button>
                      <Button size="sm" variant="ghost" icon={<KeyRound className="size-3.5" />} onClick={() => setReset(t)} disabled={!t.owner} title="Reset owner password">
                        <span className="hidden 2xl:inline">Reset password</span>
                      </Button>
                      {t.status === "active" ? (
                        <Button size="sm" onClick={() => setSuspend(t)}>Suspend</Button>
                      ) : (
                        <Button size="sm" variant="primary" onClick={() => setStatus(t, "active")} disabled={busy}>Activate</Button>
                      )}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <AddBusiness open={adding} onClose={() => setAdding(false)} onDone={() => { reload(true); stats.reload(true); }} />
      {wallet && <AdminWallet tenant={wallet} onClose={() => setWallet(null)} onChange={() => reload(true)} />}
      {feat && <FeaturesModal tenant={feat} onClose={() => setFeat(null)} onSaved={(features) => setData((l) => l?.map((x) => (x.id === feat.id ? { ...x, features } : x)) ?? null)} />}
      <ResetPassword tenant={reset} onClose={() => setReset(null)} />
      <ConfirmDialog open={!!suspend} onClose={() => setSuspend(null)} onConfirm={() => suspend && setStatus(suspend, "suspended")} loading={busy} danger title={`Suspend ${suspend?.name}?`} confirmLabel="Suspend">
        Their users can&apos;t log in and running campaigns are paused. You can activate them again any time.
      </ConfirmDialog>
    </>
  );
}

const FEATURE_HELP: Record<Feature, string> = {
  inbox: "Read and answer customer messages",
  campaigns: "Send templates to many customers. Turning this off pauses running campaigns",
  import: "Upload Excel or CSV customer lists",
  export: "Download contacts as CSV",
  automation: "Fixed replies to keywords",
  billing: "Meta spend and monthly budget",
  team: "Add staff logins",
  chatbot: "AI answers from the website and notes. Uses their OpenAI key, or yours if one is set on the server",
};

function FeaturesModal({ tenant, onClose, onSaved }: { tenant: AdminTenant; onClose: () => void; onSaved: (f: Features) => void }) {
  const toast = useToast();
  const { data: catalog, error } = useApi<{ key: Feature; label: string }[]>("/api/admin/features");
  const [f, setF] = useState<Features>(tenant.features);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      onSaved(await api<Features>(`/api/admin/tenants/${tenant.id}/features`, { method: "PUT", body: f }));
      toast(`Features updated for ${tenant.name}`);
      onClose();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={`Features for ${tenant.name}`} sub="Dashboard, contacts, templates and settings are always included." footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} loading={busy} disabled={!catalog}>Save features</Button></>}>
      {error ? <ErrorBox message={error} /> : !catalog ? <LoadingBlock rows={6} /> : (
        <ul className="-my-2 divide-y divide-line">
          {catalog.map((c) => (
            <li key={c.key} className="flex items-center justify-between gap-4 py-3">
              <div><p className="text-sm font-semibold">{c.label}</p><p className="text-[12.5px] text-muted">{FEATURE_HELP[c.key]}</p></div>
              <Switch checked={f[c.key]} onChange={(v) => setF({ ...f, [c.key]: v })} label={c.label} />
            </li>
          ))}
        </ul>
      )}
      {err && <ErrorBox message={err} className="mt-4" />}
    </Modal>
  );
}

function AddBusiness({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const empty = { business_name: "", owner_name: "", owner_email: "", owner_password: "", default_country_code: "91" };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/tenants", { body: f });
      toast(`${f.business_name} created`);
      setF(empty);
      onDone();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Add business" sub="Creates the business and its owner login." footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="add-biz" variant="primary" loading={busy}>Create business</Button></>}>
      <form id="add-biz" onSubmit={save} className="space-y-4">
        <Field label="Business name" required>{(id) => <Input id={id} required minLength={2} value={f.business_name} onChange={(e) => setF({ ...f, business_name: e.target.value })} placeholder="Sharma Sweets" />}</Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner name">{(id) => <Input id={id} value={f.owner_name} onChange={(e) => setF({ ...f, owner_name: e.target.value })} />}</Field>
          <Field label="Country code" hint="Added to numbers without one">{(id) => <Input id={id} required pattern="\d{1,4}" value={f.default_country_code} onChange={(e) => setF({ ...f, default_country_code: e.target.value.replace(/\D/g, "") })} className="font-mono" />}</Field>
        </div>
        <Field label="Owner email" required>{(id) => <Input id={id} type="email" required value={f.owner_email} onChange={(e) => setF({ ...f, owner_email: e.target.value })} />}</Field>
        <Field label="Owner password" required hint="At least 8 characters. Share it with the owner securely.">{(id) => <Input id={id} required minLength={8} value={f.owner_password} onChange={(e) => setF({ ...f, owner_password: e.target.value })} className="font-mono" autoComplete="new-password" />}</Field>
        {err && <ErrorBox message={err} />}
      </form>
    </Modal>
  );
}

function ResetPassword({ tenant, onClose }: { tenant: AdminTenant | null; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!tenant) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/admin/tenants/${tenant.id}/reset-owner-password`, { body: { new_password: pw } });
      toast("Owner password reset");
      setPw("");
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={!!tenant} onClose={onClose} size="sm" title="Reset owner password" sub={tenant?.owner?.email} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="reset-pw" variant="primary" loading={busy} disabled={pw.length < 8}>Reset password</Button></>}>
      <form id="reset-pw" onSubmit={save} className="space-y-3">
        <Field label="New password" hint="At least 8 characters">{(id) => <Input id={id} minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} className="font-mono" autoComplete="new-password" />}</Field>
        {err && <ErrorBox message={err} />}
      </form>
    </Modal>
  );
}
