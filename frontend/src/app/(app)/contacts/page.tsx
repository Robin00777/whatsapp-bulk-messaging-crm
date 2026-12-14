"use client";
import { Ban, CheckCheck, ChevronLeft, ChevronRight, Download, Plus, Search, Send, ShieldCheck, Tag, Trash2, Upload, Users, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ContactFields, draftFrom, draftPayload, type ContactDraft } from "@/components/contact-form";
import { useFeature, useMe } from "@/components/session";
import { useToast } from "@/components/toast";
import { Badge, Button, Card, ConfirmDialog, Drawer, EmptyState, ErrorBox, Input, LinkButton, LoadingBlock, Modal, Mono, PageHeader, Select, Table, Td, Th, cx } from "@/components/ui";
import { api, errMsg, qs } from "@/lib/api";
import { dateOnly, num, phone, plural } from "@/lib/format";
import { useApi, useDebounced } from "@/lib/hooks";
import type { Contact, Page } from "@/lib/types";

const PAGE_SIZE = 50;
type Consent = "" | "opted_in" | "no_consent" | "opted_out";

function ConsentBadge({ c }: { c: Contact }) {
  if (c.opted_out) return <Badge tone="red">Opted out</Badge>;
  if (c.opted_in) return <Badge tone="green">Opted in</Badge>;
  return <Badge>No consent</Badge>;
}

export default function ContactsPage() {
  const me = useMe();
  const canImport = useFeature("import");
  const canExport = useFeature("export") && me.role === "owner";
  const router = useRouter();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 300);
  const [tag, setTag] = useState("");
  const [status, setStatus] = useState<Consent>("");
  const [page, setPage] = useState(1);
  const filterQs = qs({ search: q, tag, status });
  const { data, error, loading, reload } = useApi<Page<Contact>>(`/api/contacts${qs({ search: q, tag, status, page, page_size: PAGE_SIZE })}`);
  const { data: tags, reload: reloadTags } = useApi<{ tag: string; count: number }[]>("/api/contacts/tags");

  const [sel, setSel] = useState<Set<number>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tagModal, setTagModal] = useState<"add_tag" | "remove_tag" | null>(null);
  const [tagValue, setTagValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);

  useEffect(() => {
    setPage(1);
    setSel(new Set());
    setAllMatching(false);
  }, [q, tag, status]);

  const items = data?.items || [];
  const total = data?.total || 0;
  const pageIds = items.map((c) => c.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => sel.has(id));
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = !!(q || tag || status);

  function toggle(id: number) {
    const s = new Set(sel);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSel(s);
    setAllMatching(false);
  }
  function togglePage() {
    const s = new Set(sel);
    if (allOnPage) pageIds.forEach((id) => s.delete(id));
    else pageIds.forEach((id) => s.add(id));
    setSel(s);
    setAllMatching(false);
  }
  async function selectAllMatching() {
    setBusy(true);
    try {
      const r = await api<{ ids: number[] }>(`/api/contacts/ids${filterQs}`);
      setSel(new Set(r.ids));
      setAllMatching(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }
  function clearSel() {
    setSel(new Set());
    setAllMatching(false);
  }

  async function bulk(action: "delete" | "add_tag" | "remove_tag" | "opt_out" | "opt_in", t = "") {
    setBusy(true);
    try {
      const r = await api<{ affected: number }>("/api/contacts/bulk", { body: { ids: [...sel], action, tag: t } });
      const verb = { delete: "Deleted", add_tag: "Tagged", remove_tag: "Updated", opt_out: "Opted out", opt_in: "Marked opted in" }[action];
      toast(`${verb} ${plural(r.affected, "contact")}`);
      clearSel();
      setTagModal(null);
      setTagValue("");
      setConfirmDelete(false);
      reload(true);
      reloadTags(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }

  function sendToSelected() {
    if (allMatching) {
      sessionStorage.setItem("campaign_filter", JSON.stringify({ search: q, tag, status, count: sel.size }));
      return router.push("/campaigns/new?from=filter");
    }
    sessionStorage.setItem("campaign_contact_ids", JSON.stringify([...sel]));
    router.push("/campaigns/new?from=contacts");
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        sub={data ? `${plural(total, "customer")}${filtered ? " match your filters" : " saved"}` : "Your customer list"}
        actions={
          <>
            {canExport && (
              <LinkButton href={`/api/contacts/export/csv${filterQs}`} download icon={<Download className="size-4" />}>
                Export CSV
              </LinkButton>
            )}
            {canImport && (
              <LinkButton href="/contacts/import" icon={<Upload className="size-4" />}>
                Import
              </LinkButton>
            )}
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
              Add contact
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, number or email" aria-label="Search contacts" className="pl-9" />
          </div>
          <Select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Filter by tag" className="w-auto min-w-36">
            <option value="">All tags</option>
            {tags?.map((t) => (
              <option key={t.tag} value={t.tag}>
                {t.tag} ({t.count})
              </option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as Consent)} aria-label="Filter by consent" className="w-auto min-w-36">
            <option value="">Any consent</option>
            <option value="opted_in">Opted in</option>
            <option value="no_consent">No consent</option>
            <option value="opted_out">Opted out</option>
          </Select>
          {filtered && (
            <Button variant="ghost" size="sm" onClick={() => { setSearch(""); setTag(""); setStatus(""); }} icon={<X className="size-3.5" />}>
              Clear
            </Button>
          )}
        </div>

        {sel.size === 0 && total > 0 && (
          <div className="flex items-center gap-3 border-b border-line px-3 py-2 text-[13px] text-muted">
            <Button size="sm" icon={<CheckCheck className="size-3.5" />} onClick={selectAllMatching} loading={busy}>Select all {num(total)} {filtered ? "matching" : ""} customers</Button>
            <span className="hidden sm:inline">or tick customers one by one</span>
          </div>
        )}
        {sel.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-brand-100 bg-brand-50 px-3 py-2 animate-fade">
            <p className="mr-1 text-[13px] font-semibold text-brand-700">
              {plural(sel.size, "contact")} selected
              {!allMatching && allOnPage && total > items.length && (
                <button onClick={selectAllMatching} disabled={busy} className="ml-2 font-bold underline underline-offset-2 hover:no-underline">
                  Select all {num(total)} matching
                </button>
              )}
              <button onClick={clearSel} className="ml-2 font-medium text-brand-700/80 underline underline-offset-2 hover:no-underline">
                Clear
              </button>
            </p>
            <div className="ml-auto flex flex-wrap gap-1.5">
              <Button size="sm" variant="primary" icon={<Send className="size-3.5" />} onClick={sendToSelected}>
                Send template to selected
              </Button>
              <Button size="sm" icon={<Tag className="size-3.5" />} onClick={() => setTagModal("add_tag")}>Add tag</Button>
              <Button size="sm" icon={<Tag className="size-3.5" />} onClick={() => setTagModal("remove_tag")}>Remove tag</Button>
              <Button size="sm" icon={<ShieldCheck className="size-3.5" />} onClick={() => bulk("opt_in")} disabled={busy}>Mark opted in</Button>
              <Button size="sm" icon={<Ban className="size-3.5" />} onClick={() => bulk("opt_out")} disabled={busy}>Opt out</Button>
              <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-50" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmDelete(true)}>Delete</Button>
            </div>
          </div>
        )}

        {error ? (
          <ErrorBox message={error} onRetry={() => reload()} className="m-4" />
        ) : loading && !data ? (
          <LoadingBlock rows={8} />
        ) : items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<Search />} title="No contacts match">Try a different search or clear the filters.</EmptyState>
          ) : (
            <EmptyState icon={<Users />} title="No contacts yet" action={<div className="flex gap-2">{canImport && <LinkButton href="/contacts/import" variant="primary" icon={<Upload className="size-4" />}>Import from Excel</LinkButton>}<Button onClick={() => setAdding(true)}>Add one</Button></div>}>
              Import your customer list from an Excel or CSV file, or add customers one by one.
            </EmptyState>
          )
        ) : (
          <Table className={cx(loading && "opacity-60 transition-opacity")}>
            <thead>
              <tr>
                <Th className="w-10 pr-0"><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={togglePage} className="size-4 accent-brand" /></Th>
                <Th>Name</Th>
                <Th>Number</Th>
                <Th className="hidden md:table-cell">Tags</Th>
                <Th>Consent</Th>
                <Th className="hidden lg:table-cell">Added</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className={cx("group cursor-pointer transition-colors", sel.has(c.id) ? "bg-brand-50/50" : "hover:bg-canvas")} onClick={() => setEditing(c)}>
                  <Td className="pr-0" >
                    <input type="checkbox" aria-label={`Select ${c.name || c.phone}`} checked={sel.has(c.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(c.id)} className="size-4 accent-brand" />
                  </Td>
                  <Td>
                    <p className="font-semibold group-hover:text-brand">{c.name || <span className="font-normal text-faint">No name</span>}</p>
                    {c.email && <p className="text-[12px] text-muted">{c.email}</p>}
                  </Td>
                  <Td className="whitespace-nowrap"><Mono>{phone(c.phone)}</Mono></Td>
                  <Td className="hidden md:table-cell">
                    <div className="flex max-w-xs flex-wrap gap-1">
                      {c.tags.slice(0, 4).map((t) => <Badge key={t}>{t}</Badge>)}
                      {c.tags.length > 4 && <span className="text-[12px] text-muted">+{c.tags.length - 4}</span>}
                    </div>
                  </Td>
                  <Td><ConsentBadge c={c} /></Td>
                  <Td className="hidden whitespace-nowrap text-muted lg:table-cell">{dateOnly(c.created_at)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-2 px-4 py-3 text-[13px] text-muted">
            <p className="tnum">
              {num((page - 1) * PAGE_SIZE + 1)}–{num(Math.min(page * PAGE_SIZE, total))} of {num(total)}
            </p>
            <div className="flex gap-1">
              <Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page" icon={<ChevronLeft className="size-4" />} />
              <span className="tnum px-2 leading-8">Page {page} / {pages}</span>
              <Button size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page" icon={<ChevronRight className="size-4" />} />
            </div>
          </div>
        )}
      </Card>

      <Modal
        open={!!tagModal}
        onClose={() => setTagModal(null)}
        size="sm"
        title={tagModal === "add_tag" ? "Add a tag" : "Remove a tag"}
        sub={`For ${plural(sel.size, "selected contact")}`}
        footer={<><Button onClick={() => setTagModal(null)}>Cancel</Button><Button variant="primary" loading={busy} disabled={!tagValue.trim()} onClick={() => bulk(tagModal!, tagValue)}>{tagModal === "add_tag" ? "Add tag" : "Remove tag"}</Button></>}
      >
        <Input list="tag-list" value={tagValue} onChange={(e) => setTagValue(e.target.value)} placeholder="e.g. diwali-2026" aria-label="Tag" onKeyDown={(e) => e.key === "Enter" && tagValue.trim() && bulk(tagModal!, tagValue)} />
        <datalist id="tag-list">{tags?.map((t) => <option key={t.tag} value={t.tag} />)}</datalist>
      </Modal>

      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={() => bulk("delete")} loading={busy} danger title={`Delete ${plural(sel.size, "contact")}?`} confirmLabel="Delete">
        Their chat history will be deleted too. This can&apos;t be undone.
      </ConfirmDialog>

      <AddContact open={adding} onClose={() => setAdding(false)} onDone={() => { reload(true); reloadTags(true); }} />
      {editing && <EditContact contact={editing} onClose={() => setEditing(null)} onDone={() => { reload(true); reloadTags(true); }} />}
    </>
  );
}

function AddContact({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<ContactDraft>(draftFrom());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setD(draftFrom());
      setErr(null);
    }
  }, [open]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (d.opted_in && !d.consent_source.trim()) return setErr("Tell us where this customer agreed (consent source).");
    setBusy(true);
    setErr(null);
    try {
      await api("/api/contacts", { body: { ...draftPayload(d), phone: d.phone.trim() } });
      toast("Contact added");
      onDone();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Add contact" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="add-contact" loading={busy} disabled={!d.phone.trim()}>Save contact</Button></>}>
      <form id="add-contact" onSubmit={save} className="space-y-4">
        <ContactFields d={d} set={setD} isNew />
        {err && <ErrorBox message={err} />}
      </form>
    </Modal>
  );
}

function EditContact({ contact, onClose, onDone }: { contact: Contact; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<ContactDraft>(draftFrom(contact));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const p = draftPayload(d);
      await api(`/api/contacts/${contact.id}`, { method: "PATCH", body: { ...p, opted_in: contact.opted_out ? undefined : p.opted_in } });
      toast("Contact saved");
      onDone();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await api(`/api/contacts/${contact.id}`, { method: "DELETE" });
      toast("Contact deleted");
      onDone();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
      setConfirm(false);
    }
  }
  async function optOut(v: boolean) {
    setBusy(true);
    try {
      await api(`/api/contacts/${contact.id}`, { method: "PATCH", body: { opted_out: v } });
      toast(v ? "Customer opted out" : "Opt-out removed");
      onDone();
      onClose();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <Drawer
      open
      onClose={onClose}
      title={contact.name || phone(contact.phone)}
      footer={
        <>
          <Button variant="ghost" className="mr-auto text-danger hover:bg-danger-50" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>Delete</Button>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} loading={busy}>Save</Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex flex-wrap gap-1.5">
          <ConsentBadge c={contact} />
          {contact.consent_source && <Badge tone="neutral">Source: {contact.consent_source}</Badge>}
        </div>
        <ContactFields d={d} set={setD} isNew={false} optedOut={contact.opted_out} />
        <div className="flex items-center justify-between rounded-lg border border-line p-3 text-[13px]">
          <span className="text-muted">{contact.opted_out ? "This customer won't get any messages." : "Stop all messages to this customer."}</span>
          <Button size="sm" onClick={() => optOut(!contact.opted_out)} disabled={busy}>{contact.opted_out ? "Remove opt-out" : "Opt out"}</Button>
        </div>
        <LinkButton href={`/inbox?c=${contact.id}`} size="sm" variant="ghost">Open chat →</LinkButton>
        {err && <ErrorBox message={err} />}
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={remove} loading={busy} danger title="Delete this contact?" confirmLabel="Delete">
        Their chat history will be deleted too. This can&apos;t be undone.
      </ConfirmDialog>
    </Drawer>
  );
}
