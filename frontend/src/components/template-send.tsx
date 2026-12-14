"use client";
import { FileText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, errMsg } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Message, Template } from "@/lib/types";
import { mediaUrl } from "@/lib/format";
import { ImageUpload } from "./image-upload";
import { useToast } from "./toast";
import { Badge, Button, EmptyState, ErrorBox, Field, Input, LoadingBlock, Modal, cx } from "./ui";
import { TemplateBubble } from "./wa";

/** Pick an approved template, fill variables with plain text, send to one contact. */
export function TemplateSendModal({ open, onClose, contactId, contactName, onSent }: { open: boolean; onClose: () => void; contactId: number; contactName: string; onSent: (m: Message) => void }) {
  const toast = useToast();
  const { data: templates, loading, error } = useApi<Template[]>(open ? "/api/whatsapp/templates?status=APPROVED" : null);
  const [picked, setPicked] = useState<Template | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [media, setMedia] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPicked(null);
      setValues({});
      setMedia("");
      setErr(null);
    }
  }, [open]);

  const missing = useMemo(() => (picked ? picked.variables.some((v) => !values[v.key]?.trim()) || (!!picked.header_media && !media.trim()) : true), [picked, values, media]);

  async function send() {
    if (!picked) return;
    setBusy(true);
    setErr(null);
    try {
      const variable_mapping = Object.fromEntries(picked.variables.map((v) => [v.key, { type: "text", value: values[v.key] || "" }]));
      const m = await api<Message>(`/api/inbox/${contactId}/template`, { body: { template_id: picked.id, variable_mapping, header_media_url: media.trim() } });
      toast(m.status === "failed" ? "Template could not be sent" : "Template sent", m.status === "failed" ? "error" : "ok");
      onSent(m);
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={picked ? `Send “${picked.name}”` : "Send a template"}
      sub={`To ${contactName}. Only Meta-approved templates can start a conversation.`}
      footer={
        picked ? (
          <>
            <Button onClick={() => setPicked(null)}>Back</Button>
            <Button variant="primary" onClick={send} loading={busy} disabled={missing}>
              Send template
            </Button>
          </>
        ) : undefined
      }
    >
      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorBox message={error} />
      ) : !picked ? (
        templates && templates.length ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {templates.map((t) => (
              <li key={t.id}>
                <button onClick={() => { setPicked(t); setMedia(t.header_ref || ""); }} className="w-full rounded-lg border border-line p-3 text-left transition-colors hover:border-brand hover:bg-brand-50/40">
                  <p className="truncate font-mono text-[13px] font-medium">{t.name}</p>
                  <div className="mt-1.5 flex gap-1.5">
                    <Badge>{t.language}</Badge>
                    <Badge tone={t.category === "MARKETING" ? "amber" : "blue"}>{t.category.toLowerCase()}</Badge>
                  </div>
                  <p className="mt-2 line-clamp-2 text-[12.5px] text-muted">{t.components.find((c) => c.type === "BODY")?.text}</p>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={<FileText />} title="No approved templates">
            Create a template on the Templates page and wait for Meta to approve it. Then press Sync.
          </EmptyState>
        )
      ) : (
        <div className="grid gap-6 md:grid-cols-[1fr_300px]">
          <div className="space-y-4">
            {picked.header_media && (
              <Field label={picked.header_media === "IMAGE" ? "Header image" : `Header ${picked.header_media.toLowerCase()} link`} required hint={picked.header_media === "IMAGE" ? undefined : "A public https link to the file."}>
                {(id) => picked.header_media === "IMAGE"
                  ? <ImageUpload value={media ? { ref: media, url: mediaUrl(media) } : null} onChange={(v) => setMedia(v?.ref || "")} />
                  : <Input id={id} value={media} onChange={(e) => setMedia(e.target.value)} placeholder="https://…" />}
              </Field>
            )}
            {picked.variables.length === 0 && !picked.header_media && <p className="text-sm text-muted">This template has no variables. Just press send.</p>}
            {picked.variables.map((v) => (
              <Field key={v.key} label={v.label} required>
                {(id) => <Input id={id} value={values[v.key] || ""} onChange={(e) => setValues({ ...values, [v.key]: e.target.value })} placeholder={v.key.startsWith("body.1") ? contactName : "Value"} />}
              </Field>
            ))}
            {picked.category === "MARKETING" && <p className="text-xs text-muted">Marketing templates only go to customers who opted in.</p>}
            {err && <ErrorBox message={err} />}
          </div>
          <div className={cx("chat-wall rounded-lg p-4")}>
            <TemplateBubble components={picked.components} values={values} image={mediaUrl(media)} />
          </div>
        </div>
      )}
    </Modal>
  );
}
