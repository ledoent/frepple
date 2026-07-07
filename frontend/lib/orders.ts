// Config + write helpers for the Orders screen (Phase 3 — MO / PO / DO summaries,
// now inline-editable). Each order type is a DRF input list; they share a core
// (reference / item / status / dates / quantity) plus one type-specific column.

import { authedFetch } from "./api";
import { HttpError } from "./errors";
import {
  fmtDate,
  fmtNum,
  parseRecords,
  type Column,
  type CreateField,
  type RecordRow,
} from "./records";
import type { OrderStatus } from "./apiSchema";

// Statuses an order can move through; executed ones are locked from editing.
// `satisfies readonly OrderStatus[]` type-couples this list to the API's status
// enum (Phase 0) — a renamed/removed status in Django breaks this typecheck.
export const ORDER_STATUSES = [
  "proposed",
  "approved",
  "confirmed",
  "completed",
  "closed",
] as const satisfies readonly OrderStatus[];
const LOCKED = new Set(["completed", "closed"]);

// The editable core columns: status (pill + select), the two dates, the quantity.
const CORE_TAIL: Column[] = [
  { key: "status", label: "Status", pill: true, edit: "select", options: ORDER_STATUSES },
  { key: "startdate", label: "Start", format: fmtDate, edit: "date" },
  { key: "enddate", label: "End", format: fmtDate, edit: "date" },
  { key: "quantity", label: "Qty", align: "right", format: fmtNum, edit: "number" },
];

// Foreign-key option sources (DRF input lists; their natural key is `name`).
const OPERATION_SRC = "/api/input/operation/";
const ITEM_SRC = "/api/input/item/";
const SUPPLIER_SRC = "/api/input/supplier/";
const LOCATION_SRC = "/api/input/location/";

// Create-form fields shared by every order type. `reference` is optional — the
// engine assigns one when it's left blank.
const CREATE_HEAD: CreateField[] = [
  { key: "reference", label: "Reference", kind: "text", placeholder: "auto if blank" },
];
const CREATE_TAIL: CreateField[] = [
  { key: "quantity", label: "Qty", kind: "number", required: true },
  { key: "enddate", label: "End", kind: "date", required: true },
  { key: "status", label: "Status", kind: "select", options: ORDER_STATUSES },
];

export type OrderTab = {
  key: string;
  label: string;
  endpoint: string;
  columns: Column[];
  create: CreateField[]; // fields for the inline "new order" row
};

export const ORDER_TABS: OrderTab[] = [
  {
    key: "MO",
    label: "Manufacturing",
    endpoint: "/api/input/manufacturingorder/",
    columns: [
      { key: "reference", label: "Reference" },
      { key: "item", label: "Item" },
      { key: "operation", label: "Operation" },
      ...CORE_TAIL,
    ],
    create: [
      ...CREATE_HEAD,
      { key: "operation", label: "Operation", kind: "fk", fkSource: OPERATION_SRC, required: true },
      ...CREATE_TAIL,
    ],
  },
  {
    key: "PO",
    label: "Purchase",
    endpoint: "/api/input/purchaseorder/",
    columns: [
      { key: "reference", label: "Reference" },
      { key: "item", label: "Item" },
      { key: "supplier", label: "Supplier" },
      { key: "location", label: "Location" },
      ...CORE_TAIL,
    ],
    create: [
      ...CREATE_HEAD,
      { key: "item", label: "Item", kind: "fk", fkSource: ITEM_SRC, required: true },
      { key: "supplier", label: "Supplier", kind: "fk", fkSource: SUPPLIER_SRC, required: true },
      { key: "location", label: "Location", kind: "fk", fkSource: LOCATION_SRC, required: true },
      ...CREATE_TAIL,
    ],
  },
  {
    key: "DO",
    label: "Distribution",
    endpoint: "/api/input/distributionorder/",
    columns: [
      { key: "reference", label: "Reference" },
      { key: "item", label: "Item" },
      { key: "origin", label: "Origin" },
      { key: "destination", label: "Destination" },
      ...CORE_TAIL,
    ],
    create: [
      ...CREATE_HEAD,
      { key: "item", label: "Item", kind: "fk", fkSource: ITEM_SRC, required: true },
      { key: "origin", label: "Origin", kind: "fk", fkSource: LOCATION_SRC, required: true },
      { key: "destination", label: "Destination", kind: "fk", fkSource: LOCATION_SRC, required: true },
      ...CREATE_TAIL,
    ],
  },
];

// Executed orders (completed/closed) are read-only — the engine won't move them.
export function canEditOrder(row: RecordRow): boolean {
  return !LOCKED.has(String(row.status ?? "").toLowerCase());
}

// A date edit comes from a <input type=date> as "YYYY-MM-DD"; the API wants a
// naive ISO timestamp. Normalise date-only edits to midnight; pass others through.
export function normalizeChange(key: string, value: unknown): unknown {
  if ((key === "startdate" || key === "enddate") && typeof value === "string") {
    return value.length === 10 ? `${value}T00:00:00` : value;
  }
  return value;
}

// PATCH the changed fields of one order. `listEndpoint` is the tab's list URL;
// the detail resource is `<list>/<reference>/`. Throws AuthError/HttpError.
export async function patchOrder(
  listEndpoint: string,
  reference: string,
  changes: Record<string, unknown>,
  scenario = "",
): Promise<void> {
  const prefix = scenario ? `/${scenario}` : "";
  const body: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(changes)) body[k] = normalizeChange(k, v);
  const res = await authedFetch(
    `${prefix}${listEndpoint}${encodeURIComponent(reference)}/`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new HttpError(res.status, `save failed: ${res.status}`);
}

// DELETE one order. Throws AuthError/HttpError on failure.
export async function deleteOrder(
  listEndpoint: string,
  reference: string,
  scenario = "",
): Promise<void> {
  const prefix = scenario ? `/${scenario}` : "";
  const res = await authedFetch(
    `${prefix}${listEndpoint}${encodeURIComponent(reference)}/`,
    { method: "DELETE" },
  );
  // DRF returns 204 No Content on a successful delete.
  if (!res.ok && res.status !== 204)
    throw new HttpError(res.status, `delete failed: ${res.status}`);
}

// Build the POST body for a new order: normalise dates, drop empty values (so a
// blank reference lets the engine assign one), default an unset status to
// "proposed". Exported for unit testing.
export function buildCreateBody(
  draft: Record<string, unknown>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(draft)) {
    if (v === "" || v === null || v === undefined) continue;
    body[k] = normalizeChange(k, v);
  }
  if (!body.status) body.status = "proposed";
  return body;
}

// POST a new order to the tab's list endpoint. Throws AuthError/HttpError; the
// error message carries the DRF validation body so the UI can surface it.
export async function createOrder(
  listEndpoint: string,
  draft: Record<string, unknown>,
  scenario = "",
): Promise<void> {
  const prefix = scenario ? `/${scenario}` : "";
  const res = await authedFetch(`${prefix}${listEndpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildCreateBody(draft)),
  });
  if (!res.ok && res.status !== 201) {
    let detail = "";
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      /* ignore */
    }
    throw new HttpError(res.status, `create failed: ${res.status}${detail ? ` — ${detail}` : ""}`);
  }
}

// The natural key (`name`, or `reference` as a fallback) of each record, sorted
// and de-duped — the picker options for a foreign-key field. Pure; unit-tested.
export function fkOptionsFromRows(rows: RecordRow[]): string[] {
  const names = new Set<string>();
  for (const r of rows) {
    const n = r.name ?? r.reference;
    if (typeof n === "string" && n) names.add(n);
  }
  return [...names].sort();
}

// Fetch the selectable options for a foreign-key field (operation / item /
// supplier / location). NB: the DRF list may paginate — this reads the first
// page, which covers typical master-data sizes; server-side search is a follow-on.
export async function fetchFkOptions(
  listEndpoint: string,
  scenario = "",
): Promise<string[]> {
  const prefix = scenario ? `/${scenario}` : "";
  const sep = listEndpoint.includes("?") ? "&" : "?";
  const res = await authedFetch(`${prefix}${listEndpoint}${sep}format=json`);
  if (!res.ok) throw new HttpError(res.status, `options fetch failed: ${res.status}`);
  const json = (await res.json()) as unknown;
  return fkOptionsFromRows(parseRecords(json as Parameters<typeof parseRecords>[0]));
}
