"use client";
import { CircleAlert, FileText, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { ImageUpload, type UploadedImage } from "@/components/image-upload";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, EmptyState, ErrorBox, Field, Input, LinkButton, Modal, Notice, PageHeader, Select, Skeleton, Tabs, Textarea, cx } from "@/components/ui";
import { TemplateBubble } from "@/components/wa";
import { api, errMsg } from "@/lib/api";
import { relative } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Template, TemplateComponent, WaAccount } from "@/lib/types";

type Tab = "APPROVED" | "PENDING" | "REJECTED" | "ALL";

function statusTone(s: string) {
  return s === "APPROVED" ? "green" : s === "PENDING" || s === "IN_APPEAL" ? "amber" : s === "REJECTED" || s === "DISABLED" ? "red" : "neutral";
}

export default function TemplatesPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("APPROVED");
  const { data, error, loading, reload } = useApi<Template[]>("/api/whatsapp/templates");
  const { data: acc } = useApi<WaAccount>("/api/whatsapp/account");
  const [syncing, setSyncing] = useState(false);
  const [creating, setCreating] = useState(false);
  const connected = acc?.connected ?? true;

  const counts = useMemo(() => {
    const c = { APPROVED: 0, PENDING: 0, REJECTED: 0, ALL: data?.length || 0 };
    data?.forEach((t) => {
      if (t.status === "APPROVED") c.APPROVED++;
      else if (t.status === "PENDING" || t.status === "IN_APPEAL") c.PENDING++;
      else if (t.status === "REJECTED") c.REJECTED++;
    });
    return c;
  }, [data]);
  const list = (data || []).filter((t) => tab === "ALL" || t.status === tab || (tab === "PENDING" && t.status === "IN_APPEAL"));
  const lastSync = data?.map((t) => t.synced_at).filter(Boolean).sort().at(-1);
  const hasDeleted = data?.some((t) => t.status === "DELETED");

  async function sync() {
    setSyncing(true);
    try {
      const r = await api<{ synced: number }>("/api/whatsapp/templates/sync", { method: "POST" });
      toast(`Synced ${r.synced} templates from Meta`);
      reload(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setSyncing(false);
    }
  }
  async function purge() {
    try {
      await api("/api/whatsapp/templates/local-deleted", { method: "DELETE" });
      toast("Removed deleted templates");
      reload(true);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  return (
    <>
      <PageHeader
        title="Templates"
        sub={<>Pre-written messages approved by Meta. You need one to message customers first. {lastSync && <span className="text-faint">Last synced {relative(lastSync)}.</span>}</>}
        actions={
          <>
            <Button icon={<RefreshCw className={cx("size-4", syncing && "animate-spin")} />} onClick={sync} disabled={syncing || !connected}>
              Sync from Meta
            </Button>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)} disabled={!connected}>
              New template
            </Button>
          </>
        }
      />
      {!connected && (
        <Notice tone="amber" icon={<CircleAlert />} title="WhatsApp is not connected" className="mb-5" action={<LinkButton href="/settings" size="sm" variant="primary">Connect</LinkButton>}>
          Connect your number to sync and create templates.
        </Notice>
      )}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={setTab} items={[
          { value: "APPROVED", label: "Approved", count: counts.APPROVED },
          { value: "PENDING", label: "Pending", count: counts.PENDING },
          { value: "REJECTED", label: "Rejected", count: counts.REJECTED },
          { value: "ALL", label: "All", count: counts.ALL },
        ]} />
        {hasDeleted && tab === "ALL" && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={purge}>Clear deleted</Button>}
      </div>

      {error ? (
        <ErrorBox message={error} onRetry={() => reload()} />
      ) : loading && !data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-72" />)}</div>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon={<FileText />} title={data?.length ? `No ${tab.toLowerCase()} templates` : "No templates yet"} action={connected && !data?.length ? <Button variant="primary" onClick={sync} loading={syncing}>Sync from Meta</Button> : undefined}>
            {data?.length ? "Templates with this status will show here." : "Press Sync to load templates from your Meta account, or create a new one. New templates usually get approved within a few minutes to 24 hours."}
          </EmptyState>
        </Card>
      ) : (
        <div className="columns-1 gap-4 md:columns-2 xl:columns-3">
          {list.map((t, i) => (
            <Card as="article" key={t.id} className="mb-4 break-inside-avoid overflow-hidden animate-rise" >
              <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-3" style={{ animationDelay: `${i * 30}ms` }}>
                <div className="min-w-0">
                  <h3 className="truncate font-mono text-[13.5px] font-medium">{t.name}</h3>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Badge tone={statusTone(t.status)} dot>{t.status.toLowerCase().replace("_", " ")}</Badge>
                    <Badge tone={t.category === "MARKETING" ? "amber" : "blue"}>{(t.category || "—").toLowerCase()}</Badge>
                    <Badge>{t.language}</Badge>
                  </div>
                </div>
                {t.variables.length > 0 && <span className="shrink-0 text-[11.5px] text-muted">{t.variables.length} variable{t.variables.length > 1 && "s"}</span>}
              </div>
              <div className="chat-wall border-t border-line px-4 py-4">
                <TemplateBubble components={t.components} image={t.header_image} />
              </div>
              {t.status === "REJECTED" && (
                <p className="border-t border-rose-200 bg-danger-50 px-4 py-2.5 text-[12.5px] text-danger">
                  <b>Rejected:</b> {t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason.toLowerCase().replace(/_/g, " ") : "Meta did not give a reason"}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}
      <NewTemplate open={creating} onClose={() => setCreating(false)} onDone={() => { reload(true); setTab("PENDING"); }} />
    </>
  );
}

type Btn = { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER"; text: string; url: string; phone_number: string; example: string };

function NewTemplate({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [category, setCategory] = useState<"MARKETING" | "UTILITY">("MARKETING");
  const [language, setLanguage] = useState("en");
  const [headerType, setHeaderType] = useState<"none" | "text" | "image">("none");
  const [header, setHeader] = useState("");
  const [image, setImage] = useState<UploadedImage | null>(null);
  const [body, setBody] = useState("Hi {{1}}, ");
  const [examples, setExamples] = useState<string[]>([]);
  const [footer, setFooter] = useState("");
  const [buttons, setButtons] = useState<Btn[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const vars = useMemo(() => [...new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1]))].sort((a, b) => +a - +b), [body]);
  const comps: TemplateComponent[] = [
    ...(headerType === "text" && header ? [{ type: "HEADER", format: "TEXT", text: header }] : []),
    ...(headerType === "image" ? [{ type: "HEADER", format: "IMAGE" }] : []),
    { type: "BODY", text: body },
    ...(footer ? [{ type: "FOOTER", text: footer }] : []),
    ...(buttons.length ? [{ type: "BUTTONS", buttons }] : []),
  ];
  const previewValues = Object.fromEntries(vars.map((v, i) => [`body.${v}`, examples[i] || ""]).filter(([, x]) => x));

  function addVar() {
    const next = vars.length ? Math.max(...vars.map(Number)) + 1 : 1;
    setBody(body + `{{${next}}}`);
  }

  async function submit() {
    setErr(null);
    if (!/^[a-z0-9_]+$/.test(name)) return setErr("Name can only have small letters, numbers and underscores, e.g. diwali_offer_2026");
    setBusy(true);
    try {
      await api("/api/whatsapp/templates", {
        body: {
          name, category, language, header_text: headerType === "text" ? header.trim() : "", header_media: headerType === "image" ? image?.ref : "", body_text: body.trim(), footer_text: footer.trim(),
          body_examples: vars.map((_, i) => examples[i] || ""),
          buttons: buttons.map((b) => ({ type: b.type, text: b.text, url: b.type === "URL" ? b.url : "", phone_number: b.type === "PHONE_NUMBER" ? b.phone_number : "", example: b.example })),
        },
      });
      toast("Template sent to Meta for approval");
      onDone();
      onClose();
      setName(""); setHeader(""); setHeaderType("none"); setImage(null); setBody("Hi {{1}}, "); setExamples([]); setFooter(""); setButtons([]);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} size="lg" title="New template" sub="Meta reviews every template. Approval usually takes a few minutes, sometimes up to 24 hours."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} loading={busy} disabled={!name || !body.trim() || (headerType === "image" && !image) || (headerType === "text" && !header.trim()) || vars.some((_, i) => !examples[i]?.trim())}>Submit for approval</Button></>}>
      <div className="grid gap-6 md:grid-cols-[1fr_280px]">
        <div className="space-y-4">
          <Field label="Template name" required hint="Small letters, numbers and _ only">
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, "_"))} placeholder="diwali_offer_2026" className="font-mono" />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category" hint={category === "MARKETING" ? "Offers, promotions" : "Order updates, reminders"}>
              {(id) => <Select id={id} value={category} onChange={(e) => setCategory(e.target.value as "MARKETING" | "UTILITY")}><option value="MARKETING">Marketing</option><option value="UTILITY">Utility</option></Select>}
            </Field>
            <Field label="Language">
              {(id) => (
                <Select id={id} value={language} onChange={(e) => setLanguage(e.target.value)}>
                  <option value="en">English</option><option value="en_US">English (US)</option><option value="hi">Hindi</option><option value="mr">Marathi</option><option value="gu">Gujarati</option><option value="ta">Tamil</option><option value="te">Telugu</option><option value="kn">Kannada</option><option value="bn">Bengali</option><option value="ml">Malayalam</option><option value="pa">Punjabi</option>
                </Select>
              )}
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-[13px] font-semibold text-ink-2">Header</p>
            <Tabs value={headerType} onChange={setHeaderType} items={[{ value: "none", label: "None" }, { value: "text", label: "Text" }, { value: "image", label: "Image" }]} />
            {headerType === "text" && <Field label="Header text" hint={`${header.length}/60`}>{(id) => <Input id={id} maxLength={60} value={header} onChange={(e) => setHeader(e.target.value)} placeholder="Diwali Sale is live!" />}</Field>}
            {headerType === "image" && <><ImageUpload value={image} onChange={setImage} /><p className="text-xs text-muted">Meta reviews this image. It is sent with every message, and you can pick another one for each campaign.</p></>}
          </div>
          <Field label="Message" required hint={<>Use {"{{1}}"}, {"{{2}}"} for things that change per customer, like their name. *bold* and _italic_ work. {body.length}/1024</>}>
            {(id) => (
              <div>
                <Textarea id={id} rows={5} maxLength={1024} value={body} onChange={(e) => setBody(e.target.value)} />
                <button type="button" onClick={addVar} className="mt-1 text-[12.5px] font-semibold text-brand hover:underline">+ Add variable</button>
              </div>
            )}
          </Field>
          {vars.length > 0 && (
            <div className="rounded-lg border border-line bg-canvas p-3">
              <p className="mb-2 text-[13px] font-semibold">Example values <span className="font-normal text-muted">(Meta needs these to review)</span></p>
              <div className="space-y-2">
                {vars.map((v, i) => (
                  <div key={v} className="flex items-center gap-2">
                    <span className="w-12 font-mono text-[12px] text-brand-700">{`{{${v}}}`}</span>
                    <Input aria-label={`Example for {{${v}}}`} value={examples[i] || ""} onChange={(e) => { const x = [...examples]; x[i] = e.target.value; setExamples(x); }} placeholder={i === 0 ? "Priya" : "Example"} />
                  </div>
                ))}
              </div>
            </div>
          )}
          <Field label="Footer (optional)" hint="e.g. Reply STOP to unsubscribe">{(id) => <Input id={id} maxLength={60} value={footer} onChange={(e) => setFooter(e.target.value)} />}</Field>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-ink-2">Buttons (optional)</p>
            <div className="space-y-2">
              {buttons.map((b, i) => (
                <div key={i} className="space-y-2 rounded-lg border border-line p-2.5">
                  <div className="flex gap-2">
                    <Select aria-label="Button type" value={b.type} onChange={(e) => { const x = [...buttons]; x[i] = { ...b, type: e.target.value as Btn["type"] }; setButtons(x); }} className="w-40">
                      <option value="QUICK_REPLY">Quick reply</option><option value="URL">Website link</option><option value="PHONE_NUMBER">Call number</option>
                    </Select>
                    <Input aria-label="Button text" maxLength={25} value={b.text} onChange={(e) => { const x = [...buttons]; x[i] = { ...b, text: e.target.value }; setButtons(x); }} placeholder="Button text" />
                    <button type="button" aria-label="Remove button" onClick={() => setButtons(buttons.filter((_, j) => j !== i))} className="rounded-md px-2 text-muted hover:text-danger"><Trash2 className="size-4" /></button>
                  </div>
                  {b.type === "URL" && <Input aria-label="URL" value={b.url} onChange={(e) => { const x = [...buttons]; x[i] = { ...b, url: e.target.value }; setButtons(x); }} placeholder="https://yourshop.in/offer" />}
                  {b.type === "PHONE_NUMBER" && <Input aria-label="Phone number" value={b.phone_number} onChange={(e) => { const x = [...buttons]; x[i] = { ...b, phone_number: e.target.value }; setButtons(x); }} placeholder="+919876543210" className="font-mono" />}
                </div>
              ))}
              {buttons.length < 3 && (
                <button type="button" onClick={() => setButtons([...buttons, { type: "QUICK_REPLY", text: "", url: "", phone_number: "", example: "" }])} className="text-[12.5px] font-semibold text-brand hover:underline">+ Add button</button>
              )}
            </div>
          </div>
          {err && <ErrorBox message={err} />}
        </div>
        <div className="md:sticky md:top-0 md:self-start">
          <p className="mb-2 text-[12px] font-bold tracking-wide text-muted uppercase">Preview</p>
          <div className="chat-wall rounded-lg p-4"><TemplateBubble components={comps} values={previewValues} image={image?.url} /></div>
        </div>
      </div>
    </Modal>
  );
}
