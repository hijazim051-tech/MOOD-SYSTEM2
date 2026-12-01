const sections = ["natural", "boxes", "artificial", "wrapping", "additions"] as const;
type ProductSection = typeof sections[number];

export type AssistantDraft =
  | { kind: "product"; section: ProductSection; name: string; accessory: boolean }
  | { kind: "detail"; product: string; name: string; stock: number };

export type AssistantPlan =
  | { kind: "message"; message: string }
  | { kind: "navigate"; page: string }
  | { kind: "draft"; branch: string; draft: AssistantDraft };

function shortText(value: unknown, length = 120): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= length;
}

export function parseAssistantPlan(value: unknown): AssistantPlan {
  if (!value || typeof value !== "object") throw new Error("رد المساعد غير صالح.");
  const data = value as Record<string, unknown>;
  if (data.kind === "navigate" && shortText(data.page)) return { kind: "navigate", page: data.page };
  if (data.kind === "message" && shortText(data.message, 600)) return { kind: "message", message: data.message };
  if (data.kind === "draft" && shortText(data.branch) && data.draft && typeof data.draft === "object") {
    const row = data.draft as Record<string, unknown>;
    if (row.kind === "product" && sections.includes(row.section as ProductSection) && shortText(row.name) && typeof row.accessory === "boolean") {
      return { kind: "draft", branch: data.branch, draft: { kind: "product", section: row.section as ProductSection, name: row.name.trim(), accessory: row.accessory } };
    }
    if (row.kind === "detail" && shortText(row.product) && shortText(row.name) && typeof row.stock === "number" && Number.isFinite(row.stock) && row.stock >= 0) {
      return { kind: "draft", branch: data.branch, draft: { kind: "detail", product: row.product.trim(), name: row.name.trim(), stock: row.stock } };
    }
  }
  throw new Error("رد المساعد غير صالح. جرّب تطلب عملية واحدة.");
}
