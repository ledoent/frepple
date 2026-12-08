"use client";

import { useEffect, useMemo, useState } from "react";
import {
  cellText,
  type Column,
  type CreateField,
  type RecordRow,
} from "@/lib/records";

// Editing hooks the table to a persistence layer. The page provides save/delete;
// the table owns the per-row edit/delete UI + optimistic state.
export type EditConfig = {
  rowKey: string; // the field identifying a row (e.g. "reference")
  canEdit?: (row: RecordRow) => boolean; // locked rows are read-only
  onSave: (row: RecordRow, changes: Record<string, unknown>) => Promise<void>;
  onDelete: (row: RecordRow) => Promise<void>;
};

// Create hooks the "new record" form to a persistence layer + a foreign-key
// option loader. The page provides onCreate/loadOptions; the table owns the form.
export type CreateConfig = {
  fields: CreateField[];
  onCreate: (draft: Record<string, unknown>) => Promise<void>;
  loadOptions: (fkSource: string) => Promise<string[]>;
};

function pillClass(status: string): string {
  const s = status.toLowerCase();
  if (s === "confirmed" || s === "approved") return "pill pill--ok";
  if (s === "completed" || s === "closed") return "pill pill--done";
  if (s === "proposed") return "pill pill--run";
  return "pill";
}

// A generic flat record table (problems/constraints, order summaries). Client-side
// filter; optional inline edit/delete when `edit` is supplied. Reuses the
// instrument-table design-system classes.
export default function RecordTable({
  columns,
  records,
  filterKeys,
  edit,
  create,
  emptyText = "NO RECORDS",
}: {
  columns: Column[];
  records: RecordRow[];
  filterKeys?: string[];
  edit?: EditConfig;
  create?: CreateConfig;
  emptyText?: string;
}) {
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const keys = filterKeys ?? columns.map((c) => c.key);

  // --- create ("new record") form state ---
  const [creating, setCreating] = useState(false);
  const [newDraft, setNewDraft] = useState<Record<string, unknown>>({});
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const [fkOpts, setFkOpts] = useState<Record<string, string[]>>({});

  // Load foreign-key options once the form opens (operation/item/supplier/…).
  useEffect(() => {
    if (!creating || !create) return;
    let cancelled = false;
    const sources = [
      ...new Set(create.fields.filter((f) => f.fkSource).map((f) => f.fkSource!)),
    ];
    for (const src of sources) {
      if (fkOpts[src]) continue;
      create
        .loadOptions(src)
        .then((opts) => {
          if (!cancelled) setFkOpts((m) => ({ ...m, [src]: opts }));
        })
        .catch(() => {
          /* the field stays a free-text input if options can't load */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [creating, create, fkOpts]);

  const missingRequired = create
    ? create.fields
        .filter((f) => f.required && !String(newDraft[f.key] ?? "").trim())
        .map((f) => f.label)
    : [];

  function openCreate() {
    setCreateErr(null);
    setNewDraft({});
    setCreating(true);
  }
  function cancelCreate() {
    setCreating(false);
    setNewDraft({});
    setCreateErr(null);
  }
  async function submitCreate() {
    if (!create || missingRequired.length) return;
    setCreatingBusy(true);
    setCreateErr(null);
    try {
      await create.onCreate(newDraft); // page reloads on success
      cancelCreate();
    } catch (e) {
      setCreateErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingBusy(false);
    }
  }

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return records;
    return records.filter((r) =>
      keys.some((k) => String(r[k] ?? "").toLowerCase().includes(needle)),
    );
  }, [records, q, keys]);

  function startEdit(id: string) {
    setConfirmDel(null);
    setDraft({});
    setEditing(id);
  }
  function cancelEdit() {
    setEditing(null);
    setDraft({});
  }
  async function save(row: RecordRow, id: string) {
    if (!edit || !Object.keys(draft).length) return cancelEdit();
    setPending(id);
    try {
      await edit.onSave(row, draft); // page reloads on success -> fresh records
      cancelEdit();
    } catch {
      /* page surfaces the error; keep the row in edit mode to retry */
    } finally {
      setPending(null);
    }
  }
  async function del(row: RecordRow, id: string) {
    if (!edit) return;
    setPending(id);
    try {
      await edit.onDelete(row);
      setConfirmDel(null);
    } catch {
      /* page surfaces the error; keep the confirm to retry */
    } finally {
      setPending(null);
    }
  }

  function editCell(c: Column, row: RecordRow) {
    const cur = draft[c.key] ?? row[c.key];
    const set = (v: unknown) => setDraft((d) => ({ ...d, [c.key]: v }));
    if (c.edit === "select") {
      return (
        <select
          className="cell-input"
          value={String(cur ?? "")}
          onChange={(e) => set(e.target.value)}
          aria-label={c.label}
        >
          {(c.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        className="cell-input"
        type={c.edit === "number" ? "number" : c.edit === "date" ? "date" : "text"}
        value={c.edit === "date" ? String(cur ?? "").slice(0, 10) : String(cur ?? "")}
        onChange={(e) => set(e.target.value)}
        aria-label={c.label}
      />
    );
  }

  // Render one create-form input for a field (text/number/date/select/fk).
  function createInput(f: CreateField) {
    const cur = String(newDraft[f.key] ?? "");
    const set = (v: unknown) => setNewDraft((d) => ({ ...d, [f.key]: v }));
    if (f.kind === "select") {
      return (
        <select
          className="cell-input"
          value={cur}
          onChange={(e) => set(e.target.value)}
          aria-label={f.label}
          aria-required={f.required || undefined}
        >
          {(f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      );
    }
    if (f.kind === "fk") {
      const listId = `fk-${f.key}`;
      const opts = (f.fkSource && fkOpts[f.fkSource]) || [];
      return (
        <>
          <input
            className="cell-input"
            list={listId}
            value={cur}
            placeholder={opts.length ? "Search…" : "loading…"}
            onChange={(e) => set(e.target.value)}
            aria-label={f.label}
            aria-required={f.required || undefined}
          />
          <datalist id={listId}>
            {opts.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      );
    }
    return (
      <input
        className="cell-input"
        type={f.kind === "number" ? "number" : f.kind === "date" ? "date" : "text"}
        value={cur}
        placeholder={f.placeholder}
        onChange={(e) => set(e.target.value)}
        aria-label={f.label}
        aria-required={f.required || undefined}
      />
    );
  }

  return (
    <>
      <div className="record-toolbar">
        <input
          className="cell-input"
          style={{ width: "100%", maxWidth: 320 }}
          placeholder="Filter…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Filter records"
        />
        <span className="stat">
          {rows.length}
          {rows.length !== records.length ? ` / ${records.length}` : ""} rows
        </span>
        {create && !creating && (
          <button className="rowbtn rowbtn--ok create-new" onClick={openCreate}>
            + New
          </button>
        )}
      </div>

      {create && creating && (
        <div className="create-form" role="group" aria-label="New record">
          <div className="create-grid">
            {create.fields.map((f) => (
              <label key={f.key} className="create-field">
                <span className="create-label">
                  {f.label}
                  {f.required && <span className="create-req" aria-hidden> *</span>}
                </span>
                {createInput(f)}
              </label>
            ))}
          </div>
          {createErr && <div className="create-err">{createErr}</div>}
          <div className="create-actions">
            <button
              className="rowbtn rowbtn--ok"
              onClick={submitCreate}
              disabled={creatingBusy || missingRequired.length > 0}
              title={
                missingRequired.length ? `Required: ${missingRequired.join(", ")}` : undefined
              }
            >
              {creatingBusy ? "Creating…" : "Create"}
            </button>
            <button className="rowbtn" onClick={cancelCreate} disabled={creatingBusy}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {!rows.length ? (
        <div className="empty">{q ? "NO MATCHES" : emptyText}</div>
      ) : (
        <div className="tablewrap">
          <table className="grid">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} style={{ textAlign: c.align ?? "left" }}>
                    {c.label}
                  </th>
                ))}
                {edit && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const id = String(r[edit?.rowKey ?? "reference"] ?? r.id ?? i);
                const isEditing = editing === id;
                const editable = edit ? (edit.canEdit?.(r) ?? true) : false;
                const busy = pending === id;
                return (
                  <tr
                    key={id}
                    className={
                      (isEditing ? "grid-row--editing" : "") +
                      (busy ? " grid-row--busy" : "")
                    }
                  >
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        className={c.align === "right" ? "num" : undefined}
                        style={c.align ? { textAlign: c.align } : undefined}
                      >
                        {isEditing && c.edit ? (
                          editCell(c, r)
                        ) : c.pill ? (
                          <span className={pillClass(String(r[c.key] ?? ""))}>
                            {cellText(c, r)}
                          </span>
                        ) : (
                          cellText(c, r)
                        )}
                      </td>
                    ))}
                    {edit && (
                      <td className="row-actions">
                        {isEditing ? (
                          <>
                            <button
                              className="rowbtn rowbtn--ok"
                              onClick={() => save(r, id)}
                              disabled={busy}
                            >
                              Save
                            </button>
                            <button className="rowbtn" onClick={cancelEdit} disabled={busy}>
                              Cancel
                            </button>
                          </>
                        ) : confirmDel === id ? (
                          <>
                            <span className="row-confirm">Delete?</span>
                            <button
                              className="rowbtn rowbtn--danger"
                              onClick={() => del(r, id)}
                              disabled={busy}
                            >
                              Yes
                            </button>
                            <button
                              className="rowbtn"
                              onClick={() => setConfirmDel(null)}
                              disabled={busy}
                            >
                              No
                            </button>
                          </>
                        ) : editable ? (
                          <>
                            <button
                              className="rowbtn"
                              onClick={() => startEdit(id)}
                              aria-label={`Edit ${id}`}
                            >
                              Edit
                            </button>
                            <button
                              className="rowbtn rowbtn--danger"
                              onClick={() => setConfirmDel(id)}
                              aria-label={`Delete ${id}`}
                            >
                              Delete
                            </button>
                          </>
                        ) : (
                          <span className="row-locked" title="executed — read-only">
                            locked
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
