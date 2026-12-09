import { useEffect, useState } from "react";
import { useBranch } from "../context/BranchContext";
import { PAGE_PERMISSION_KEYS } from "../lib/pageAccess";

type SidebarProps = {
  page: string;
  setPage: (page: string) => void;
  userRole: string;
  allowedPages?: Set<string> | null;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
};

type MenuItem = {
  key: string;
  label: string;
  roles?: string[];
};

const items: MenuItem[] = [
  { key: "packaging", label: "🎁 واجهة التغليف" },
  { key: "dashboard", label: "🏠 لوحة التحكم" },
  { key: "pos", label: "🧮 نقطة البيع" },
  { key: "tasks", label: "✅ المهام" },
  { key: "task-create", label: "➕ إنشاء مهمة", roles: ["owner", "admin", "manager"] },
  { key: "orders", label: "📋 الطلبات" },
  { key: "web-store", label: "إدارة المتجر الإلكتروني", roles: ["owner", "admin", "manager"] },
  { key: "new-order", label: "➕ طلب جديد" },
  { key: "drafts", label: "📝 مسودات الطلبات" },
  { key: "ready-products", label: "🛍️ بيع العروض الجاهزة" },
  { key: "production", label: "🏭 مركز الإنتاج", roles: ["owner", "admin", "manager"] },
  { key: "recipes", label: "🧾 الوصفات", roles: ["owner", "admin", "manager"] },
  { key: "offers", label: "🏷️ العروض الجاهزة", roles: ["owner", "admin", "manager"] },
  { key: "items", label: "🌹 إدارة المنتجات" },
  { key: "inventory", label: "📦 المخزون" },
  { key: "opening-stock", label: "📥 المخزون الافتتاحي", roles: ["owner", "admin", "manager"] },
  { key: "item-tracking", label: "🔎 تتبع الأصناف" },
  { key: "purchases", label: "💰 المشتريات" },
  { key: "purchase-settlements", label: "صرف مشتريات وتسويات", roles: ["owner", "admin", "accountant"] },
  { key: "treasury", label: "💵 الرصيد الحالي", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "purchase-invoices", label: "🧾 فواتير المشتريات" },
  { key: "order-returns", label: "↩️ مرتجعات الطلبات", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "waste", label: "🗑️ التوالف والهالك" },
  { key: "expenses", label: "💸 المصروفات" },
  { key: "withdrawals", label: "💳 مسحوبات الموظفين", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "daily-closing", label: "🔒 الإقفال اليومي", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "activity-log", label: "🕘 سجل العمليات", roles: ["owner", "admin"] },
  { key: "trash", label: "♻️ سلة المحذوفات", roles: ["owner", "admin"] },
  { key: "owner-notifications", label: "🔔 إشعارات المالك", roles: ["owner", "admin"] },
  { key: "whatsapp-campaigns", label: "📣 أرقام واتساب والعروض", roles: ["owner", "admin", "manager"] },
  { key: "whatsapp-logs", label: "📱 سجل واتساب", roles: ["owner", "admin", "manager"] },
  { key: "suppliers", label: "🚚 الموردون" },
  { key: "supplier-reports", label: "📈 تقارير الموردين", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "drivers", label: "🚚 مندوبو التوصيل", roles: ["owner", "admin", "manager"] },
  { key: "driver-collections", label: "💰 تحصيلات المندوبين", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "customers", label: "👥 العملاء" },
  { key: "employees", label: "👨‍💼 الموظفون" },
  { key: "payroll-rules", label: "قواعد خصومات المرتب", roles: ["owner", "admin"] },
  { key: "attendance", label: "📍 الحضور والانصراف" },
  { key: "branches", label: "🏢 الفروع", roles: ["owner", "admin", "manager"] },
  { key: "users", label: "🛡️ المستخدمون والصلاحيات", roles: ["owner", "admin"] },
  { key: "reports", label: "📊 التقارير", roles: ["owner", "admin", "manager", "accountant"] },
  { key: "advanced-operations", label: "النقل بين المحلات", roles: ["owner", "admin"] },
  { key: "growth-center", label: "📈 مركز النمو", roles: ["owner", "admin", "manager"] },
  { key: "settings", label: "⚙️ الإعدادات" },
];

const groups = [
  { label: "المبيعات والطلبات", keys: ["pos","orders","new-order","drafts","order-returns","web-store","customers","drivers","driver-collections"] },
  { label: "المخزون والإنتاج", keys: ["inventory","items","opening-stock","item-tracking","production","packaging","recipes","offers","ready-products","waste","advanced-operations"] },
  { label: "المشتريات والموردون", keys: ["purchases","purchase-invoices","purchase-settlements","suppliers","supplier-reports"] },
  { label: "المالية والتقارير", keys: ["treasury","expenses","daily-closing","reports","growth-center"] },
  { label: "الموظفون والدوام", keys: ["employees","attendance","withdrawals","payroll-rules"] },
  { label: "المهام والتواصل", keys: ["tasks","task-create","whatsapp-campaigns","whatsapp-logs","owner-notifications"] },
  { label: "الإدارة والإعدادات", keys: ["branches","users","settings","activity-log","trash"] },
];
const itemsByKey = new Map(items.map(item => [item.key, item]));

export function getVisiblePages(userRole: string, allowedPages: Set<string> | null) {
  const role = String(userRole || "employee").toLowerCase();
  return items.filter((item) =>
    (!item.roles || item.roles.includes(role)) &&
    (allowedPages === null || !PAGE_PERMISSION_KEYS.has(item.key) || allowedPages.has(item.key))
  );
}

export default function Sidebar({
  page,
  setPage,
  userRole,
  allowedPages = null,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const { selectedBranch, effectiveBranchId, canViewAllBranches } = useBranch();

  const displayName = effectiveBranchId
    ? selectedBranch?.name || "الفرع"
    : canViewAllBranches
      ? "جميع الفروع"
      : selectedBranch?.name || "MOOD";

  function openPage(nextPage: string) {
    setPage(nextPage);
    onCloseMobile?.();
  }

  const [openGroup, setOpenGroup] = useState(() => groups.find(group => group.keys.includes(page))?.label ?? "");
  useEffect(() => {
    setOpenGroup(groups.find(group => group.keys.includes(page))?.label ?? "");
  }, [page]);

  const visible = new Set(getVisiblePages(userRole, allowedPages)
    .filter(item => item.key !== "web-store" || userRole !== "manager" || canViewAllBranches)
    .map(item => item.key));

  function renderItem(key: string) {
    return <li key={key}>
      <button type="button" aria-current={page === key ? "page" : undefined}
        className={`w-full rounded-xl px-3 py-2 text-right font-semibold hover:bg-white/10 ${page === key ? "bg-white/25" : ""}`}
        onClick={() => openPage(key)}>{itemsByKey.get(key)?.label}</button>
    </li>;
  }

  return (
    <>
      {mobileOpen && (
        <button
          type="button"
          aria-label="إغلاق القائمة"
          onClick={onCloseMobile}
          className="fixed inset-0 z-[9997] bg-black/45 md:hidden"
        />
      )}

      <aside
        dir="rtl"
        className={`fixed inset-y-0 right-0 z-[9998] flex w-[86vw] max-w-72 flex-col p-4 text-white shadow-2xl transition-transform duration-200 md:sticky md:top-0 md:z-20 md:h-[100dvh] md:w-48 md:shrink-0 md:translate-x-0 lg:w-64 xl:p-6 md:shadow-none ${
          mobileOpen ? "translate-x-0" : "translate-x-full"
        }`}
        style={{
          background:
            "linear-gradient(to bottom, color-mix(in srgb, var(--branch-primary) 100%, black), color-mix(in srgb, var(--branch-primary) 86%, black))",
        }}
      >
        <div className="mb-5 flex items-center justify-between gap-3 xl:mb-8">
          <div className="flex min-w-0 items-center gap-3">
            {selectedBranch?.logoUrl ? (
              <img
                src={selectedBranch.logoUrl}
                alt={displayName}
                className="h-12 w-12 shrink-0 rounded-2xl bg-white object-contain p-1.5 shadow"
              />
            ) : (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-xl font-black shadow">
                {displayName.trim().charAt(0) || "M"}
              </div>
            )}

            <div className="min-w-0">
              <h1 className="truncate text-2xl font-black tracking-wide xl:text-3xl">
                {displayName}
              </h1>
              {selectedBranch?.code && (
                <p className="mt-1 truncate text-xs font-bold text-white/65">
                  {selectedBranch.code}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-xl md:hidden"
            aria-label="إغلاق القائمة"
          >
            ✕
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
          <ul className="space-y-2 text-base xl:text-lg">
            {visible.has("dashboard") && renderItem("dashboard")}
            {groups.map(group => {
              const keys = group.keys.filter(key => visible.has(key));
              if (!keys.length) return null;
              const expanded = openGroup === group.label;
              return <li key={group.label}>
                <button type="button" aria-expanded={expanded}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-3 text-right font-bold hover:bg-white/10"
                  onClick={() => setOpenGroup(expanded ? "" : group.label)}>
                  {group.label}<span aria-hidden="true">{expanded ? "−" : "+"}</span>
                </button>
                {expanded && <ul className="mr-3 space-y-1 border-r border-white/25 pr-2 text-sm">{keys.map(renderItem)}</ul>}
              </li>;
            })}
          </ul>
        </nav>
      </aside>
    </>
  );
}
