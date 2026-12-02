const sections = ["natural", "boxes", "artificial", "wrapping", "additions"] as const;
type ProductSection = typeof sections[number];

export type CatalogAssistantDraft =
  | { kind: "product"; section: ProductSection; name: string; accessory: boolean }
  | { kind: "detail"; product: string; name: string; stock: number }
  | { kind: "colors"; products: { product: string; colors: string[] }[] };

export type ExpenseAssistantDraft = {
  kind: "expense";
  category: string;
  amount: number;
  method: "cash" | "bank" | "transfer";
  notes: string;
};

export type TaskAssistantDraft = {
  kind: "task";
  title: string;
  description: string;
  assignedTo: string;
  priority: "normal" | "important" | "urgent";
};

export type PurchaseAssistantDraft = {
  kind: "purchase";
  supplier: string;
  lines: { product: string; detail: string; quantity: number; buy: number; sell: number | null }[];
};

export type AssistantDraft = CatalogAssistantDraft | ExpenseAssistantDraft | TaskAssistantDraft | PurchaseAssistantDraft;
export type AssistantRequest<T extends AssistantDraft> = { draft: T; branchId: string };
type PageOption = { key: string; label: string };

export function normalizeAssistantText(value: string) {
  return value.toLowerCase()
    .replace(/[أإآ]/g, "ا").replace(/ى/g, "ي")
    .replace(/[\u064B-\u065Fـ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function assistantDraftPage(draft: AssistantDraft) {
  if (draft.kind === "purchase") return "purchases";
  if (draft.kind === "expense") return "expenses";
  if (draft.kind === "task") return "task-create";
  return "items";
}

export function localAssistantNavigation(prompt: string, pages: PageOption[]) {
  const match = normalizeAssistantText(prompt).match(/^(?:افتح(?:لي)?|وريني|خش ع|خش علي) (.+)$/);
  if (!match) return null;
  const aliases: Record<string, string[]> = {
    dashboard: ["الداشبورد", "الرئيسية"], "new-order": ["طلب", "حجز جديد"],
    "ready-products": ["الجاهزات"], "supplier-reports": ["تقرير الموردين"],
    "driver-collections": ["تحصيل المندوبين"], items: ["المنتجات", "الأصناف"],
    expenses: ["المصاريف"], treasury: ["الكاش", "الرصيد"], "task-create": ["مهمة جديدة"],
  };
  return pages.find((page) => [page.label, ...(aliases[page.key] || [])]
    .some((label) => normalizeAssistantText(label) === match[1]))?.key ?? null;
}

export function parseLocalCatalog(prompt: string): CatalogAssistantDraft | null {
  const [command, first, second, ...extra] = prompt.trim().split("|").map((field) => field.trim());
  const action = normalizeAssistantText(command);
  if (action !== "منتج" && action !== "لون") return null;
  if (!shortText(first) || !shortText(second) || extra.length || /[\r\n]/.test(prompt.trim())) {
    throw new Error("اكتب «منتج | القسم | اسم المنتج» أو «لون | اسم المنتج | اسم اللون».");
  }
  if (action === "لون") return { kind: "detail", product: first, name: second, stock: 0 };

  const categories: Record<string, ProductSection> = {
    "ورد طبيعي": "natural", "الورد الطبيعي": "natural", "بوكسات": "boxes", "البوكسات": "boxes",
    "ورد صناعي": "artificial", "الورد الصناعي": "artificial", "اكسسوارات ورد صناعي": "artificial",
    "ورق تغليف": "wrapping", "التغليف": "wrapping", "اضافات": "additions", "الاضافات": "additions",
  };
  const category = normalizeAssistantText(first);
  if (!Object.prototype.hasOwnProperty.call(categories, category)) throw new Error("اختار قسم: ورد طبيعي، بوكسات، ورد صناعي، ورق تغليف أو إضافات.");
  return { kind: "product", section: categories[category], name: second, accessory: category === "اكسسوارات ورد صناعي" };
}

export const purchaseExample = "شراء | اسم المورد\nكيني | أبيض | 20 | 4 | 8";

function purchaseNumber(value: string) {
  const normalized = value
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٫,]/g, ".");
  return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
}

export function parseLocalPurchase(prompt: string): PurchaseAssistantDraft | null {
  const rows = prompt.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const [command, supplier, ...extra] = (rows[0] || "").split("|").map((field) => field.trim());
  if (!["شراء", "مشتريات"].includes(normalizeAssistantText(command))) return null;
  if (extra.length || !supplier || supplier.length > 120 || rows.length < 2 || rows.length > 21) {
    throw new Error("اكتب «شراء | اسم المورد»، وبعده سطر لكل صنف: المنتج | اللون | الكمية | سعر الشراء | سعر البيع.");
  }
  return { kind: "purchase", supplier, lines: rows.slice(1).map((row, index) => {
    const [product, detail, quantityText, buyText, sellText, ...extra] = row.split("|").map((field) => field.trim());
    const quantity = purchaseNumber(quantityText || "");
    const buy = purchaseNumber(buyText || "");
    const sell = sellText ? purchaseNumber(sellText) : null;
    if (extra.length || !product || !detail || !Number.isFinite(quantity) || quantity <= 0 ||
      !Number.isFinite(buy) || buy <= 0 || (sell !== null && (!Number.isFinite(sell) || sell <= 0))) {
      throw new Error(`راجع الصنف رقم ${index + 1}: المنتج | اللون | الكمية | سعر الشراء | سعر البيع.`);
    }
    return { product, detail, quantity, buy, sell };
  }) };
}

export type AssistantMemory = { request: string; reply: string }[];

export function readAssistantMemory(key: string): AssistantMemory {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter((row) => typeof row?.request === "string" && typeof row?.reply === "string")
      .slice(-4).map(({ request, reply }) => ({ request: request.slice(0, 500), reply: reply.slice(0, 300) }));
  } catch {
    return [];
  }
}

export function saveAssistantMemory(key: string, rows: AssistantMemory) {
  try {
    if (rows.length) localStorage.setItem(key, JSON.stringify(rows.slice(-4)));
    else localStorage.removeItem(key);
  } catch {
    // Memory can be unavailable when the browser restricts storage.
  }
}

export function describeAssistantDraft(draft: AssistantDraft): string {
  if (draft.kind === "product") return `تم تجهيز نموذج المنتج «${draft.name}» للمراجعة.`;
  if (draft.kind === "detail") return `تم تجهيز نموذج «${draft.name}» للمنتج «${draft.product}» للمراجعة.`;
  if (draft.kind === "colors") return `طلب تجهيز ألوان للمراجعة: ${draft.products.map(({ product, colors }) => `${product}: ${colors.join("، ")}`).join("؛ ")}.`;
  if (draft.kind === "purchase") return `تم تجهيز أمر شراء للمورد «${draft.supplier}» للمراجعة.`;
  if (draft.kind === "expense") return `تم تجهيز نموذج مصروف «${draft.category}» للمراجعة.`;
  return `تم تجهيز مهمة «${draft.title}» للمراجعة.`;
}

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
    if (row.kind === "colors" && Array.isArray(row.products) && row.products.length > 0 && row.products.length <= 6) {
      const products: { product: string; colors: string[] }[] = [];
      for (const entry of row.products) {
        if (!shortText(entry?.product) || !Array.isArray(entry.colors) || !entry.colors.length ||
          entry.colors.length > 12 || !entry.colors.every((color: unknown) => shortText(color, 60))) {
          throw new Error("راجع أسماء المنتجات والألوان في الطلب.");
        }
        products.push({ product: entry.product.trim(), colors: entry.colors.map((color: string) => color.trim()) });
      }
      return { kind: "draft", branch: data.branch, draft: { kind: "colors", products } };
    }
    if (row.kind === "purchase" && shortText(row.supplier) && Array.isArray(row.lines) &&
      row.lines.length > 0 && row.lines.length <= 20) {
      const lines: PurchaseAssistantDraft["lines"] = [];
      for (const line of row.lines) {
        if (!shortText(line?.product) || !shortText(line.detail) ||
          typeof line.quantity !== "number" || !Number.isFinite(line.quantity) || line.quantity <= 0 ||
          typeof line.buy !== "number" || !Number.isFinite(line.buy) || line.buy <= 0 ||
          (line.sell !== null && (typeof line.sell !== "number" || !Number.isFinite(line.sell) || line.sell <= 0))) {
          throw new Error("راجع الصنف والكمية والأسعار في أمر المشتريات.");
        }
        lines.push({ product: line.product.trim(), detail: line.detail.trim(), quantity: line.quantity, buy: line.buy, sell: line.sell });
      }
      return { kind: "draft", branch: data.branch, draft: { kind: "purchase", supplier: row.supplier.trim(), lines } };
    }
    if (row.kind === "expense" && shortText(row.category) &&
      typeof row.amount === "number" && Number.isFinite(row.amount) && row.amount > 0 &&
      (row.method === "cash" || row.method === "bank" || row.method === "transfer") &&
      typeof row.notes === "string" && row.notes.length <= 500) {
      return { kind: "draft", branch: data.branch, draft: {
        kind: "expense", category: row.category.trim(), amount: row.amount, method: row.method, notes: row.notes.trim(),
      } };
    }
    if (row.kind === "task" && shortText(row.title) &&
      typeof row.description === "string" && row.description.length <= 600 &&
      typeof row.assignedTo === "string" && row.assignedTo.length <= 120 &&
      (row.priority === "normal" || row.priority === "important" || row.priority === "urgent")) {
      return { kind: "draft", branch: data.branch, draft: {
        kind: "task", title: row.title.trim(), description: row.description.trim(),
        assignedTo: row.assignedTo.trim(), priority: row.priority,
      } };
    }
  }
  throw new Error("رد المساعد غير صالح. جرّب تطلب عملية واحدة.");
}
