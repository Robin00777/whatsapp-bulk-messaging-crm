"use client";
import { UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { useMe } from "@/components/session";
import { useToast } from "@/components/toast";
import { Avatar, Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, Switch, Table, Td, Th } from "@/components/ui";
import { api, errMsg } from "@/lib/api";
import { relative } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Member } from "@/lib/types";

export default function TeamPage() {
  const me = useMe();
  const toast = useToast();
  const isOwner = me.role === "owner";
  const { data, error, loading, reload, setData } = useApi<Member[]>("/api/team");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "agent" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/api/team", { body: form });
      toast("Team member added");
      setAdding(false);
      setForm({ name: "", email: "", password: "", role: "agent" });
      reload(true);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(m: Member, v: boolean) {
    setData((list) => list?.map((x) => (x.id === m.id ? { ...x, is_active: v } : x)) ?? null);
    try {
      await api(`/api/team/${m.id}`, { method: "PATCH", body: { is_active: v } });
      toast(v ? `${m.name || m.email} can log in again` : `${m.name || m.email} is disabled`);
    } catch (e) {
      toast(errMsg(e), "error");
      reload(true);
    }
  }

  return (
    <>
      <PageHeader title="Team" sub="People who can log in and reply to customers." actions={isOwner && <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>Add member</Button>} />
      {!isOwner && <Notice tone="blue" className="mb-5">Only the business owner can add or disable team members.</Notice>}
      <Card className="overflow-hidden">
        {error ? (
          <ErrorBox message={error} onRetry={() => reload()} className="m-4" />
        ) : loading && !data ? (
          <LoadingBlock />
        ) : !data?.length ? (
          <EmptyState icon={<Users />} title="No team members" />
        ) : (
          <Table>
            <thead><tr><Th>Member</Th><Th>Role</Th><Th className="hidden sm:table-cell">Last login</Th><Th className="text-right">Can log in</Th></tr></thead>
            <tbody>
              {data.map((m) => (
                <tr key={m.id} className={m.is_active ? "" : "bg-canvas/60"}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={m.name || m.email} className="size-9" />
                      <div className="min-w-0">
                        <p className={`font-semibold ${m.is_active ? "" : "text-muted line-through"}`}>{m.name || m.email.split("@")[0]} {m.id === me.id && <span className="text-[12px] font-normal text-muted">(you)</span>}</p>
                        <p className="truncate text-[12.5px] text-muted">{m.email}</p>
                      </div>
                    </div>
                  </Td>
                  <Td><Badge tone={m.role === "owner" ? "dark" : "neutral"}>{m.role === "owner" ? "Owner" : "Agent"}</Badge></Td>
                  <Td className="hidden text-muted sm:table-cell">{relative(m.last_login_at)}</Td>
                  <Td className="text-right">
                    <Switch checked={m.is_active} onChange={(v) => toggle(m, v)} disabled={!isOwner || m.id === me.id} label={`${m.is_active ? "Disable" : "Enable"} ${m.email}`} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Modal open={adding} onClose={() => setAdding(false)} title="Add team member" sub="Share the email and password with them. They can change the password later in Settings."
        footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" form="add-member" variant="primary" loading={busy}>Add member</Button></>}>
        <form id="add-member" onSubmit={add} className="space-y-4">
          <Field label="Name">{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ravi Kumar" />}</Field>
          <Field label="Email" required>{(id) => <Input id={id} type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>
          <Field label="Password" required hint="At least 8 characters">{(id) => <Input id={id} type="text" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" className="font-mono" />}</Field>
          <Field label="Role" hint={form.role === "owner" ? "Owners can connect WhatsApp, export contacts and manage the team." : "Agents can chat, import contacts and send campaigns."}>
            {(id) => <Select id={id} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="agent">Agent</option><option value="owner">Owner</option></Select>}
          </Field>
          {err && <ErrorBox message={err} />}
        </form>
      </Modal>
    </>
  );
}
