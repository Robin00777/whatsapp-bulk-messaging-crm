"use client";
import { BookOpen, CircleAlert, ExternalLink, FileText, Globe, KeyRound, Pencil, RefreshCw, RotateCcw, SendHorizontal, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMe } from "@/components/session";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, Spinner, Switch, Textarea } from "@/components/ui";
import { Bubble, WaText } from "@/components/wa";
import { api, errMsg } from "@/lib/api";
import { num, plural, relative } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { BotConfig, BotSource } from "@/lib/types";

export default function ChatbotPage() {
  const me = useMe();
  const toast = useToast();
  const isOwner = me.role === "owner";
  const cfg = useApi<BotConfig>("/api/chatbot");
  const sources = useApi<BotSource[]>("/api/chatbot/sources");
  const [busy, setBusy] = useState(false);
  const c = cfg.data;

  if (cfg.error && !c) return <><PageHeader title="AI Chatbot" /><ErrorBox message={cfg.error} onRetry={() => cfg.reload()} /></>;
  if (!c) return <><PageHeader title="AI Chatbot" /><Card><LoadingBlock rows={8} /></Card></>;

  const hasKey = c.has_own_key || c.platform_key;
  const ready = hasKey && c.knowledge.used > 0;

  async function toggle(enabled: boolean) {
    setBusy(true);
    try {
      cfg.setData(await api<BotConfig>("/api/chatbot", { method: "PUT", body: { enabled } }));
      toast(enabled ? "Chatbot is on" : "Chatbot is off");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="AI Chatbot"
        sub="Answers customers on WhatsApp using your website and notes. When it doesn't know, it hands the chat to your team."
        actions={
          <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-3.5 py-2">
            <span className="text-sm font-semibold">{c.enabled ? "Replying to customers" : "Off"}</span>
            <Switch checked={c.enabled} onChange={toggle} label="Chatbot on or off" disabled={busy || !isOwner || (!c.enabled && !ready)} />
          </div>
        }
      />
      {c.last_error && <Notice tone="red" icon={<CircleAlert />} title="The last reply failed" className="mb-5">{c.last_error} The customer&apos;s message is waiting in your inbox.</Notice>}
      {!ready && (
        <Notice tone="blue" icon={<BookOpen />} title="Before you turn it on" className="mb-5">
          {!hasKey && <p>Add your OpenAI API key under Settings below.</p>}
          {c.knowledge.used === 0 && <p>Add your website or some notes, so it knows what to answer.</p>}
        </Notice>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          <Knowledge cfg={c} sources={sources} hasKey={hasKey} onChange={() => { sources.reload(true); cfg.reload(true); }} />
          <BotSettings cfg={c} canEdit={isOwner} hasKey={hasKey} onSaved={cfg.setData} />
        </div>
        <div className="space-y-5">
          <TestChat disabled={!ready} onUsed={() => cfg.reload(true)} />
          <Card>
            <CardHeader title="Last 30 days" />
            <dl className="divide-y divide-line text-sm">
              {([
                ["Answered by the bot", num(c.stats.answered)],
                ["Handed to your team", num(c.stats.handoff)],
                ["Failed", num(c.stats.error)],
                ["OpenAI tokens used", num(c.stats.tokens)],
                ["Used in the last 24 hours", `${num(c.used_today)} of ${num(c.daily_limit)}`],
              ] as const).map(([k, v]) => <div key={k} className="flex justify-between px-5 py-2.5"><dt className="text-muted">{k}</dt><dd className="tnum font-semibold">{v}</dd></div>)}
            </dl>
          </Card>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------ knowledge */
function Knowledge({ cfg, sources, hasKey, onChange }: { cfg: BotConfig; sources: ReturnType<typeof useApi<BotSource[]>>; hasKey: boolean; onChange: () => void }) {
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<BotSource | "new" | null>(null);
  const [del, setDel] = useState<BotSource | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      toast(done);
      onChange();
      return true;
    } catch (e) {
      setErr(errMsg(e));
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function addSite(e: React.FormEvent) {
    e.preventDefault();
    if (await run("site", () => api("/api/chatbot/sources/website", { body: { url } }), "Website added")) setUrl("");
  }

  return (
    <Card>
      <CardHeader title="What the bot knows" sub="It only answers from this." action={<Button size="sm" icon={<FileText className="size-3.5" />} onClick={() => setEdit("new")} disabled={!hasKey}>Add notes</Button>} />
      <form onSubmit={addSite} className="flex flex-wrap gap-2 border-b border-line px-5 py-4">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourbusiness.com" aria-label="Website address" required minLength={4} className="w-auto min-w-0 flex-1" disabled={!hasKey} />
        <Button type="submit" variant="primary" icon={<Globe className="size-4" />} loading={busy === "site"} disabled={!hasKey || !url.trim()}>{busy === "site" ? "Reading pages…" : "Read website"}</Button>
        <p className="w-full text-xs text-muted">{hasKey ? "Reads up to 20 pages. Takes up to a minute." : "Add an OpenAI API key below first."}</p>
      </form>
      {err && <ErrorBox message={err} className="m-4" />}
      {sources.error ? (
        <ErrorBox message={sources.error} onRetry={() => sources.reload()} className="m-4" />
      ) : !sources.data ? (
        <LoadingBlock rows={3} />
      ) : !sources.data.length ? (
        <EmptyState icon={<BookOpen />} title="Nothing here yet">Add your website, or write notes such as prices, timings, delivery areas and return policy.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {sources.data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-5 py-3">
              <span className="text-brand [&>svg]:size-[18px]">{s.kind === "website" ? <Globe /> : <FileText />}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{s.title}</p>
                <p className="truncate text-[12.5px] text-muted">{s.kind === "website" ? `${s.url} · ${plural(s.pages, "page")}` : "Notes"} · updated {relative(s.updated_at).toLowerCase()}</p>
              </div>
              {s.kind === "website" ? (
                <Button size="sm" variant="ghost" aria-label={`Read ${s.title} again`} title="Read the website again" loading={busy === `r${s.id}`} icon={<RefreshCw className="size-4" />} onClick={() => run(`r${s.id}`, () => api(`/api/chatbot/sources/${s.id}/refresh`, { method: "POST" }), "Website updated")} />
              ) : (
                <Button size="sm" variant="ghost" aria-label={`Edit ${s.title}`} title="Edit" icon={<Pencil className="size-4" />} onClick={() => setEdit(s)} />
              )}
              <Button size="sm" variant="ghost" aria-label={`Delete ${s.title}`} title="Delete" icon={<Trash2 className="size-4" />} onClick={() => setDel(s)} />
            </li>
          ))}
        </ul>
      )}
      {cfg.knowledge.used >= cfg.knowledge.max && <p className="border-t border-line px-5 py-3 text-[12.5px] text-warn">The knowledge base is full. Text past the limit was left out.</p>}
      {edit && <NotesModal source={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); onChange(); }} />}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} danger loading={busy === "del"} title={`Delete "${del?.title}"?`} confirmLabel="Delete" onConfirm={async () => { if (del) { await run("del", () => api(`/api/chatbot/sources/${del.id}`, { method: "DELETE" }), "Deleted"); setDel(null); } }}>
        The bot will no longer answer from it. If nothing else is left, the bot turns off.
      </ConfirmDialog>
    </Card>
  );
}

function NotesModal({ source, onClose, onSaved }: { source: BotSource | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState(source?.title || "");
  const [content, setContent] = useState(source?.content || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(source ? `/api/chatbot/sources/${source.id}` : "/api/chatbot/sources/text", { method: source ? "PUT" : "POST", body: { title, content } });
      toast("Notes saved");
      onSaved();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={onClose} size="lg" title={source ? "Edit notes" : "Add notes"} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form="notes" variant="primary" loading={busy}>Save notes</Button></>}>
      <form id="notes" onSubmit={save} className="space-y-4">
        <Field label="Title" required>{(id) => <Input id={id} required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Prices and delivery" />}</Field>
        <Field label="Information" required hint="Write it as you would explain it to a new employee. Don't put private information here: customers can ask for it.">{(id) => <Textarea id={id} required minLength={20} maxLength={100000} rows={12} value={content} onChange={(e) => setContent(e.target.value)} placeholder={"Open 10 am to 8 pm, closed on Sunday.\nDelivery in Jaipur takes 1 day and costs Rs 50. Free above Rs 999.\nReturns accepted within 7 days with the bill."} />}</Field>
        {err && <ErrorBox message={err} />}
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------ settings */
function BotSettings({ cfg, canEdit, hasKey, onSaved }: { cfg: BotConfig; canEdit: boolean; hasKey: boolean; onSaved: (c: BotConfig) => void }) {
  const toast = useToast();
  const pick = (c: BotConfig) => ({ instructions: c.instructions, handoff_message: c.handoff_message, model: c.model, daily_limit: String(c.daily_limit), pause_hours: String(c.pause_hours) });
  const [f, setF] = useState(pick(cfg));
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { data: models } = useApi<string[]>(hasKey && canEdit ? "/api/chatbot/models" : null);
  const options = [...new Set([cfg.model, ...(models || [])])];

  async function put(what: string, body: object, msg: string) {
    setBusy(what);
    setErr(null);
    try {
      onSaved(await api<BotConfig>("/api/chatbot", { method: "PUT", body }));
      toast(msg);
      setKey("");
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  }
  return (
    <Card>
      <CardHeader title="Settings" sub={canEdit ? undefined : "Only the owner can change these."} />
      <div className="border-b border-line px-5 py-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-semibold text-ink-2">OpenAI API key</p>
          {cfg.has_own_key ? <Badge tone="green" dot>Your key is saved</Badge> : cfg.platform_key ? <Badge tone="green" dot>Included in your plan</Badge> : <Badge tone="amber" dot>Not added</Badge>}
        </div>
        {canEdit && (
          <form onSubmit={(e) => { e.preventDefault(); put("key", { openai_api_key: key }, "Key checked and saved"); }} className="flex flex-wrap gap-2">
            <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={cfg.has_own_key ? "Paste a new key to replace it" : "sk-…"} aria-label="OpenAI API key" className="w-auto min-w-0 flex-1 font-mono" />
            <Button type="submit" icon={<KeyRound className="size-4" />} loading={busy === "key"} disabled={!key.trim()}>Save key</Button>
            {cfg.has_own_key && <Button type="button" variant="ghost" loading={busy === "rmkey"} onClick={() => put("rmkey", { openai_api_key: "" }, "Key removed")}>Remove</Button>}
          </form>
        )}
        <p className="mt-2 text-xs text-muted">
          Create one at <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-brand hover:underline">platform.openai.com <ExternalLink className="size-3" /></a> and add credit there. OpenAI bills that account for each reply. The key is stored encrypted and never shown again.
        </p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); put("all", { ...f, daily_limit: Number(f.daily_limit), pause_hours: Number(f.pause_hours) }, "Settings saved"); }}>
        <fieldset disabled={!canEdit} className="space-y-4 px-5 py-4">
          <Field label="Instructions" hint="Tone, what to recommend, what to avoid. The bot always follows these.">{(id) => <Textarea id={id} rows={4} maxLength={4000} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} placeholder="Be warm and polite. For bulk orders, ask for city and quantity, then hand over to the team." />}</Field>
          <Field label="Message when handing over to your team" hint="Sent when the bot doesn't know, or the customer asks for a person.">{(id) => <Textarea id={id} rows={2} maxLength={1000} value={f.handoff_message} onChange={(e) => setF({ ...f, handoff_message: e.target.value })} />}</Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="AI model">{(id) => <Select id={id} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}>{options.map((m) => <option key={m}>{m}</option>)}</Select>}</Field>
            <Field label="Replies per day" hint="Stops runaway cost">{(id) => <Input id={id} type="number" min={1} max={10000} required value={f.daily_limit} onChange={(e) => setF({ ...f, daily_limit: e.target.value })} />}</Field>
            <Field label="Stay quiet for (hours)" hint="After your team replies">{(id) => <Input id={id} type="number" min={1} max={72} required value={f.pause_hours} onChange={(e) => setF({ ...f, pause_hours: e.target.value })} />}</Field>
          </div>
          {err && <ErrorBox message={err} />}
        </fieldset>
        {canEdit && <div className="flex justify-end border-t border-line bg-canvas/60 px-5 py-3"><Button type="submit" variant="primary" loading={busy === "all"}>Save settings</Button></div>}
      </form>
    </Card>
  );
}

/* ------------------------------------------------------------ test chat */
type Turn = { role: "user" | "assistant"; content: string; handoff?: boolean; sources?: string[] };

function TestChat({ disabled, onUsed }: { disabled: boolean; onUsed: () => void }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [turns, busy]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const content = text.trim();
    if (!content || busy) return;
    const next: Turn[] = [...turns, { role: "user", content }];
    setTurns(next);
    setText("");
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ reply: string; needs_human: boolean; sources: string[] }>("/api/chatbot/test", { body: { messages: next.slice(-10).map((t) => ({ role: t.role, content: t.content })) } });
      setTurns([...next, { role: "assistant", content: r.reply, handoff: r.needs_human, sources: r.sources }]);
      onUsed();
    } catch (e) {
      setErr(errMsg(e));
      setTurns(turns);
      setText(content);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Try it" sub="Nothing is sent on WhatsApp." action={turns.length > 0 && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => { setTurns([]); setErr(null); }}>Start over</Button>} />
      <div ref={box} className="chat-wall scroll-thin h-80 space-y-2 overflow-y-auto px-4 py-4">
        {!turns.length && <p className="mx-auto w-fit rounded-lg bg-surface/90 px-3 py-1.5 text-center text-[12.5px] text-muted shadow-card">{disabled ? "Add a key and some knowledge to try it" : "Ask what a customer would ask"}</p>}
        {turns.map((t, i) => (
          <div key={i}>
            <Bubble dir={t.role === "user" ? "in" : "out"} label={t.handoff ? "Handed to your team" : undefined}><WaText text={t.content} /></Bubble>
            {!!t.sources?.length && !t.handoff && <p className="mt-1 truncate text-right text-[11px] text-ink-2" title={t.sources.join("\n")}>Looked at {t.sources[0]}{t.sources.length > 1 && ` and ${t.sources.length - 1} more`}</p>}
          </div>
        ))}
        {busy && <div className="flex justify-end"><span className="rounded-lg bg-bubble-out px-3 py-2"><Spinner className="size-4" /></span></div>}
      </div>
      {err && <ErrorBox message={err} className="m-3" />}
      <form onSubmit={send} className="flex gap-2 border-t border-line bg-[#f0f2f5] p-2.5">
        <Input value={text} onChange={(e) => setText(e.target.value)} disabled={disabled} maxLength={4096} placeholder="Type a question" aria-label="Test question" />
        <button type="submit" disabled={disabled || busy || !text.trim()} aria-label="Ask" className="grid size-9 shrink-0 place-items-center rounded-full bg-brand text-white hover:bg-brand-600 disabled:opacity-40"><SendHorizontal className="size-4" /></button>
      </form>
    </Card>
  );
}
