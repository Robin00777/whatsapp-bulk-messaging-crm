"use client";
import { ArrowLeft, Ban, Bot, FileText, MessageCircle, Search, SendHorizontal, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TemplateSendModal } from "@/components/template-send";
import { useToast } from "@/components/toast";
import { Avatar, Badge, Button, EmptyState, ErrorBox, Skeleton, Spinner, Tabs, cx } from "@/components/ui";
import { Bubble, Ticks, WaText } from "@/components/wa";
import { api, errMsg, qs } from "@/lib/api";
import { dayLabel, phone, shortWhen, timeOnly, toDate } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";
import type { Conversation, Message, Thread } from "@/lib/types";

type Filter = "all" | "unread" | "replied";

export default function InboxPage() {
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 300);
  const [selected, setSelected] = useState<number | null>(null);
  const { data: convs, error, loading, reload, setData } = useApi<Conversation[]>(`/api/inbox/conversations${qs({ filter, search: q, limit: 100 })}`, { poll: 10000 });

  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("c");
    if (c) setSelected(Number(c));
  }, []);

  function open(id: number) {
    setSelected(id);
    window.history.replaceState(null, "", `/inbox?c=${id}`);
    setData((list) => (list ? list.map((c) => (c.contact.id === id ? { ...c, unread: 0 } : c)) : list));
  }

  return (
    <div className="-mx-4 -my-6 sm:mx-0 sm:my-0">
      <div className="flex h-[calc(100dvh-56px)] overflow-hidden border-line bg-surface sm:h-[calc(100dvh-56px-48px)] sm:rounded-xl sm:border sm:shadow-card lg:h-[calc(100dvh-56px-64px)]">
        {/* conversation list */}
        <section className={cx("flex w-full flex-col border-r border-line md:w-[340px] md:shrink-0", selected !== null && "hidden md:flex")} aria-label="Conversations">
          <div className="space-y-3 border-b border-line px-4 pt-4 pb-3">
            <h1 className="text-[20px] font-extrabold tracking-tight">Inbox</h1>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or number"
                aria-label="Search conversations"
                className="h-9 w-full rounded-lg border border-transparent bg-sunken pr-3 pl-9 text-sm placeholder:text-faint focus:border-brand focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </div>
            <Tabs value={filter} onChange={setFilter} className="w-full [&>button]:flex-1 [&>button]:justify-center" items={[{ value: "all", label: "All" }, { value: "unread", label: "Unread" }, { value: "replied", label: "Replied" }]} />
          </div>
          <div className="scroll-thin flex-1 overflow-y-auto">
            {error && <ErrorBox message={error} onRetry={() => reload()} className="m-3" />}
            {loading && !convs ? (
              <div className="space-y-1 p-2">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div key={i} className="flex gap-3 p-2">
                    <Skeleton className="size-10 rounded-full" />
                    <div className="flex-1 space-y-2 py-1">
                      <Skeleton className="h-3.5 w-1/2" />
                      <Skeleton className="h-3 w-4/5" />
                    </div>
                  </div>
                ))}
              </div>
            ) : convs && convs.length === 0 ? (
              <EmptyState icon={<MessageCircle />} title={q || filter !== "all" ? "No chats match" : "No conversations yet"}>
                {q || filter !== "all" ? "Try a different search or filter." : "When you send a campaign or a customer messages your number, the chat shows up here."}
              </EmptyState>
            ) : (
              <ul>
                {convs?.map((c) => (
                  <li key={c.contact.id}>
                    <button
                      onClick={() => open(c.contact.id)}
                      aria-current={selected === c.contact.id}
                      className={cx("flex w-full gap-3 border-b border-line/70 px-4 py-3 text-left transition-colors", selected === c.contact.id ? "bg-brand-50/70" : "hover:bg-canvas")}
                    >
                      <Avatar name={c.contact.name || c.contact.phone} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <p className={cx("min-w-0 flex-1 truncate", c.unread ? "font-bold" : "font-semibold")}>{c.contact.name || phone(c.contact.phone)}</p>
                          <span className={cx("tnum shrink-0 text-[11.5px]", c.unread ? "font-semibold text-brand" : "text-faint")}>{shortWhen(c.last_message_at)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          {c.last_message?.direction === "out" && <Ticks status={c.last_message.status} className="shrink-0" />}
                          <p className={cx("min-w-0 flex-1 truncate text-[13px]", c.unread ? "text-ink" : "text-muted")}>
                            {c.last_message ? c.last_message.body.replace(/[*_~]/g, "") || `[${c.last_message.type}]` : ""}
                          </p>
                          {c.contact.opted_out && <Badge tone="red">Opted out</Badge>}
                          {c.unread > 0 && <span className="tnum grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-white">{c.unread}</span>}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* thread */}
        <section className={cx("min-w-0 flex-1 flex-col", selected === null ? "hidden md:flex" : "flex")} aria-label="Chat">
          {selected === null ? (
            <div className="chat-wall grid flex-1 place-items-center p-6">
              <div className="max-w-xs rounded-xl bg-surface/90 p-6 text-center shadow-card">
                <MessageCircle className="mx-auto size-8 text-brand" />
                <p className="mt-3 font-bold">Pick a chat</p>
                <p className="mt-1 text-[13px] text-muted">Select a conversation on the left to read and reply.</p>
              </div>
            </div>
          ) : (
            <ThreadView
              key={selected}
              contactId={selected}
              onBack={() => {
                setSelected(null);
                window.history.replaceState(null, "", "/inbox");
              }}
              onActivity={() => reload(true)}
            />
          )}
        </section>
      </div>
    </div>
  );
}

function ThreadView({ contactId, onBack, onActivity }: { contactId: number; onBack: () => void; onActivity: () => void }) {
  const toast = useToast();
  const { data, error, loading, setData, reload } = useApi<Thread>(`/api/inbox/${contactId}/messages`, { poll: 5000 });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const lastId = useRef<number | null>(null);

  useEffect(() => {
    api(`/api/inbox/${contactId}/read`, { method: "POST" }).catch(() => {});
  }, [contactId]);

  // mark read again when new inbound arrives while open
  const newestInbound = data?.messages.filter((m) => m.direction === "in").at(-1)?.id;
  useEffect(() => {
    if (newestInbound) api(`/api/inbox/${contactId}/read`, { method: "POST" }).catch(() => {});
  }, [newestInbound, contactId]);

  useLayoutEffect(() => {
    const last = data?.messages.at(-1)?.id ?? null;
    if (last !== lastId.current && scroller.current) {
      scroller.current.scrollTop = scroller.current.scrollHeight;
      lastId.current = last;
    }
  }, [data]);

  function append(m: Message) {
    setData((t) => (t ? { ...t, messages: [...t.messages, m] } : t));
    onActivity();
  }

  async function setBot(paused: boolean) {
    try {
      const r = await api<{ bot: Thread["bot"] }>(`/api/inbox/${contactId}/bot`, { body: { paused } });
      setData((t) => (t ? { ...t, bot: r.bot } : t));
      toast(paused ? "Bot won't reply in this chat" : "Bot replies in this chat again");
    } catch (err) {
      toast(errMsg(err), "error");
    }
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      const m = await api<Message>(`/api/inbox/${contactId}/reply`, { body: { text: body } });
      setText("");
      append(m);
      if (data?.bot === "on") reload(true);
      if (m.status === "failed") toast(m.error_message || "Message failed to send", "error");
    } catch (err) {
      toast(errMsg(err), "error");
      reload(true);
    } finally {
      setSending(false);
    }
  }

  if (loading && !data)
    return (
      <div className="chat-wall grid flex-1 place-items-center">
        <Spinner />
      </div>
    );
  if (error && !data)
    return (
      <div className="p-6">
        <button onClick={onBack} className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-brand md:hidden">
          <ArrowLeft className="size-4" /> Back
        </button>
        <ErrorBox message={error} onRetry={() => reload()} />
      </div>
    );
  if (!data) return null;
  const c = data.contact;
  const name = c.name || phone(c.phone);

  // group by calendar day
  const groups: { day: string; items: Message[] }[] = [];
  for (const m of data.messages) {
    const d = toDate(m.created_at);
    const key = d ? d.toDateString() : "";
    const g = groups.at(-1);
    if (g && g.day === key) g.items.push(m);
    else groups.push({ day: key, items: [m] });
  }

  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-surface px-3 py-2.5 sm:px-4">
        <button onClick={onBack} aria-label="Back to chats" className="rounded-md p-1.5 text-ink-2 hover:bg-sunken md:hidden">
          <ArrowLeft className="size-5" />
        </button>
        <Avatar name={name} className="size-9" />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate font-bold">{name}</p>
          <p className="truncate font-mono text-[12px] text-muted">{phone(c.phone)}</p>
        </div>
        {data.bot && data.bot !== "off" && (
          <button
            onClick={() => setBot(data.bot === "on")}
            title={data.bot === "on" ? "The AI bot answers this chat. Press to stop it here." : "The AI bot is quiet because a person is handling this chat. Press to let it reply again."}
            className={cx("inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[12px] font-semibold", data.bot === "on" ? "border-brand-100 bg-brand-50 text-brand-700 hover:bg-brand-100" : "border-line-strong bg-surface text-ink-2 hover:bg-sunken")}
          >
            <Bot className="size-3.5" /> {data.bot === "on" ? "Pause bot" : "Resume bot"}
          </button>
        )}
        <div className="hidden flex-wrap justify-end gap-1.5 sm:flex">
          {c.opted_out ? <Badge tone="red">Opted out</Badge> : c.opted_in ? <Badge tone="green">Opted in</Badge> : <Badge>No consent</Badge>}
          <Badge tone={data.window_open ? "green" : "neutral"} dot>
            {data.window_open ? "Chat open" : "Window closed"}
          </Badge>
        </div>
      </header>

      <div ref={scroller} className="chat-wall scroll-thin flex-1 overflow-y-auto px-3 py-4 sm:px-8">
        {data.messages.length === 0 && <p className="mx-auto w-fit rounded-lg bg-surface/90 px-3 py-1.5 text-[12.5px] text-muted shadow-card">No messages yet</p>}
        {groups.map((g) => (
          <div key={g.day} className="space-y-1.5">
            <p className="sticky top-0 z-[1] mx-auto my-3 w-fit rounded-md bg-surface/95 px-2.5 py-1 text-[11.5px] font-semibold text-muted shadow-card">{dayLabel(g.items[0].created_at)}</p>
            {g.items.map((m, i) => {
              const prev = g.items[i - 1];
              const tail = !prev || prev.direction !== m.direction;
              return (
                <Bubble
                  key={m.id}
                  dir={m.direction}
                  time={timeOnly(m.created_at)}
                  status={m.status}
                  error={m.error_message}
                  tail={tail}
                  className={tail ? "pt-1.5" : ""}
                  label={m.campaign_id ? <Link href={`/campaigns/${m.campaign_id}`} className="hover:underline">Campaign</Link> : m.type === "template" ? "Template" : undefined}
                >
                  {m.body ? <WaText text={m.body} /> : <span className="text-[#667781] italic">[{m.type}]</span>}
                </Bubble>
              );
            })}
          </div>
        ))}
      </div>

      <footer className="border-t border-line bg-[#f0f2f5] px-3 py-2.5 sm:px-4">
        {c.opted_out ? (
          <div className="flex items-center gap-2 py-1.5 text-[13px] text-muted">
            <Ban className="size-4 text-danger" /> This customer opted out. You can&apos;t message them unless they message you first.
          </div>
        ) : data.window_open ? (
          <form onSubmit={send} className="flex items-end gap-2">
            <Button type="button" variant="ghost" size="md" onClick={() => setTplOpen(true)} aria-label="Send template" title="Send template" className="px-2.5">
              <FileText className="size-5" />
            </Button>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={1}
              placeholder="Type a message"
              aria-label="Message"
              className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-transparent bg-surface px-3.5 py-2.5 text-sm leading-snug focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              style={{ fieldSizing: "content" } as React.CSSProperties}
            />
            <button type="submit" disabled={!text.trim() || sending} aria-label="Send" className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-white transition-colors hover:bg-brand-600 disabled:opacity-40">
              {sending ? <Spinner className="size-4 text-white" /> : <SendHorizontal className="size-[18px]" />}
            </button>
          </form>
        ) : (
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <p className="flex flex-1 items-start gap-2 text-[13px] text-amber-900">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" />
              <span>
                <b>24-hour window closed — send a template.</b> You can reply freely only within 24 hours of the customer&apos;s last message.
              </span>
            </p>
            <Button variant="primary" onClick={() => setTplOpen(true)} icon={<FileText className="size-4" />}>
              Send template
            </Button>
          </div>
        )}
      </footer>
      <TemplateSendModal open={tplOpen} onClose={() => setTplOpen(false)} contactId={contactId} contactName={name} onSent={append} />
    </>
  );
}
