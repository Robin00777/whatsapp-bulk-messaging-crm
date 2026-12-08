"use client";
import { Bot, Plus, ShieldBan, Trash2 } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorBox, Field, Input, LoadingBlock, Notice, PageHeader, Textarea } from "@/components/ui";
import { Bubble } from "@/components/wa";
import { api, errMsg } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { AutoReply } from "@/lib/types";

export default function AutomationPage() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<AutoReply[]>("/api/auto-replies");
  const [keyword, setKeyword] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [del, setDel] = useState<AutoReply | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/api/auto-replies", { body: { keyword: keyword.trim(), reply_text: reply.trim(), is_active: true } });
      setKeyword("");
      setReply("");
      toast("Auto-reply added");
      reload(true);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!del) return;
    setBusy(true);
    try {
      await api(`/api/auto-replies/${del.id}`, { method: "DELETE" });
      toast("Auto-reply deleted");
      setDel(null);
      reload(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Automation" sub="Reply automatically when a customer sends a keyword, like PRICE or TIMING." />
      <Notice tone="blue" icon={<ShieldBan />} title="STOP and UNSUBSCRIBE are handled for you" className="mb-6">
        When a customer sends STOP or UNSUBSCRIBE, they are opted out automatically and won&apos;t get campaigns any more.
      </Notice>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="overflow-hidden">
          <CardHeader title="Keyword replies" sub={data ? `${data.length} rule${data.length === 1 ? "" : "s"}` : undefined} />
          {error ? (
            <ErrorBox message={error} onRetry={() => reload()} className="m-4" />
          ) : loading && !data ? (
            <LoadingBlock />
          ) : !data?.length ? (
            <EmptyState icon={<Bot />} title="No auto-replies yet">Add your first keyword on the right. Example: keyword <b>timing</b> → &quot;We are open 10am–9pm, Mon–Sat.&quot;</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {data.map((r) => (
                <li key={r.id} className="grid gap-3 px-5 py-4 sm:grid-cols-[160px_1fr_auto] sm:items-start">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-frame px-2 py-1 font-mono text-[12.5px] text-emerald-200">{r.keyword}</span>
                    {!r.is_active && <Badge>Off</Badge>}
                  </div>
                  <p className="text-sm whitespace-pre-wrap text-ink-2">{r.reply_text}</p>
                  <Button size="sm" variant="ghost" className="justify-self-start text-danger hover:bg-danger-50" aria-label={`Delete rule ${r.keyword}`} icon={<Trash2 className="size-4" />} onClick={() => setDel(r)} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Add a keyword" />
            <form onSubmit={add} className="space-y-4 p-5">
              <Field label="When customer sends" required hint="One word or short phrase. Not case sensitive.">
                {(id) => <Input id={id} value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="price" maxLength={100} className="font-mono" />}
              </Field>
              <Field label="Reply with" required>
                {(id) => <Textarea id={id} rows={4} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Our price list: https://…" maxLength={4096} />}
              </Field>
              {err && <ErrorBox message={err} />}
              <Button type="submit" variant="primary" loading={busy} disabled={!keyword.trim() || !reply.trim()} icon={<Plus className="size-4" />} className="w-full">Add auto-reply</Button>
            </form>
          </Card>
          {(keyword || reply) && (
            <div className="chat-wall space-y-2 rounded-xl border border-line p-4 animate-fade">
              <Bubble dir="in" time="now">{keyword || "…"}</Bubble>
              <Bubble dir="out" time="now" status="sent">{reply || "…"}</Bubble>
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={remove} loading={busy} danger title="Delete this auto-reply?" confirmLabel="Delete">
        Customers sending <b className="font-mono">{del?.keyword}</b> will no longer get an automatic reply.
      </ConfirmDialog>
    </>
  );
}
