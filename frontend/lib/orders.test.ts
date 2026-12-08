import { describe, it, expect } from "vitest";
import {
  buildCreateBody,
  canEditOrder,
  fkOptionsFromRows,
  normalizeChange,
  ORDER_TABS,
} from "./orders";

describe("canEditOrder", () => {
  it("allows proposed/approved/confirmed, locks completed/closed", () => {
    expect(canEditOrder({ status: "proposed" })).toBe(true);
    expect(canEditOrder({ status: "confirmed" })).toBe(true);
    expect(canEditOrder({ status: "completed" })).toBe(false);
    expect(canEditOrder({ status: "closed" })).toBe(false);
  });
  it("is case-insensitive and tolerant of a missing status", () => {
    expect(canEditOrder({ status: "CLOSED" })).toBe(false);
    expect(canEditOrder({})).toBe(true);
  });
});

describe("normalizeChange", () => {
  it("expands a date-only edit to a naive midnight timestamp", () => {
    expect(normalizeChange("startdate", "2026-06-26")).toBe("2026-06-26T00:00:00");
    expect(normalizeChange("enddate", "2026-07-01")).toBe("2026-07-01T00:00:00");
  });
  it("passes a full datetime and non-date fields through unchanged", () => {
    expect(normalizeChange("startdate", "2026-06-26T08:00:00")).toBe(
      "2026-06-26T08:00:00",
    );
    expect(normalizeChange("quantity", "50")).toBe("50");
    expect(normalizeChange("status", "confirmed")).toBe("confirmed");
  });
});

describe("ORDER_TABS", () => {
  it("each tab has editable status/date/qty columns + a detail endpoint", () => {
    for (const tab of ORDER_TABS) {
      expect(tab.endpoint).toMatch(/^\/api\/input\/.+\/$/);
      const status = tab.columns.find((c) => c.key === "status");
      expect(status?.pill).toBe(true);
      expect(status?.edit).toBe("select");
      expect(tab.columns.find((c) => c.key === "quantity")?.edit).toBe("number");
    }
  });

  it("each tab has a create form with required qty + a status select", () => {
    for (const tab of ORDER_TABS) {
      expect(tab.create.length).toBeGreaterThan(0);
      expect(tab.create.find((f) => f.key === "quantity")?.required).toBe(true);
      expect(tab.create.find((f) => f.key === "status")?.kind).toBe("select");
      // reference is optional (the engine auto-assigns when blank).
      expect(tab.create.find((f) => f.key === "reference")?.required).toBeFalsy();
    }
  });

  it("create forms carry the right fk pickers per order type", () => {
    const fks = (key: string) =>
      ORDER_TABS.find((t) => t.key === key)!.create.filter((f) => f.kind === "fk");
    expect(fks("MO").map((f) => f.key)).toEqual(["operation"]);
    expect(fks("PO").map((f) => f.key)).toEqual(["item", "supplier", "location"]);
    expect(fks("DO").map((f) => f.key)).toEqual(["item", "origin", "destination"]);
    // every fk field names a source endpoint
    for (const tab of ORDER_TABS)
      for (const f of tab.create.filter((f) => f.kind === "fk"))
        expect(f.fkSource).toMatch(/^\/api\/input\/.+\/$/);
  });
});

describe("buildCreateBody", () => {
  it("drops blank fields so the engine can auto-assign the reference", () => {
    const body = buildCreateBody({ reference: "", operation: "make", quantity: "5" });
    expect(body).not.toHaveProperty("reference");
    expect(body.operation).toBe("make");
    expect(body.quantity).toBe("5");
  });
  it("normalises date-only fields to midnight and defaults status to proposed", () => {
    const body = buildCreateBody({ enddate: "2026-07-01", quantity: "1" });
    expect(body.enddate).toBe("2026-07-01T00:00:00");
    expect(body.status).toBe("proposed");
  });
  it("keeps an explicit status", () => {
    expect(buildCreateBody({ status: "confirmed" }).status).toBe("confirmed");
  });
});

describe("fkOptionsFromRows", () => {
  it("takes each record's name, sorted and de-duped", () => {
    expect(
      fkOptionsFromRows([{ name: "beta" }, { name: "alpha" }, { name: "beta" }]),
    ).toEqual(["alpha", "beta"]);
  });
  it("falls back to reference and skips missing/blank keys", () => {
    expect(
      fkOptionsFromRows([{ reference: "PO#1" }, { name: "" }, { other: "x" }]),
    ).toEqual(["PO#1"]);
  });
});
