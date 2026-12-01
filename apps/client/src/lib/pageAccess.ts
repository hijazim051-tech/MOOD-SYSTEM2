import { supabase } from "./supabase";

export const PAGE_PERMISSION_KEYS = new Set([
  "packaging", "dashboard", "tasks", "task-create", "orders", "new-order",
  "ready-products", "offers", "production", "items", "inventory", "item-tracking",
  "purchases", "purchase-invoices", "waste", "expenses", "activity-log", "trash",
  "whatsapp-logs", "suppliers", "supplier-reports", "customers", "employees",
  "attendance", "withdrawals", "drivers", "branches", "users", "reports",
  "daily-closing", "settings",
]);

export async function getCurrentUserPageAccess(role: string) {
  const normalized = String(role || "employee").toLowerCase();
  if (["owner", "admin"].includes(normalized)) return null;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Set<string>();

  const [{ data: permissions, error: permissionsError }, { data: profile, error: profileError }] = await Promise.all([
    supabase.from("app_permissions").select("id,code").like("code", "page.%"),
    supabase.from("user_profiles").select("role_id").eq("id", user.id).maybeSingle(),
  ]);
  if (permissionsError || profileError) throw permissionsError ?? profileError;
  const rows = permissions || [];
  const ids = rows.map((x: any) => String(x.id));
  if (ids.length === 0) return null;
  const [{ data: roleRows, error: roleError }, { data: overrides, error: overridesError }] = await Promise.all([
    profile?.role_id
      ? supabase.from("role_permissions").select("permission_id").eq("role_id", profile.role_id).in("permission_id", ids)
      : Promise.resolve({ data: [], error: null }),
    supabase.from("user_permission_overrides").select("permission_id,allowed").eq("user_id", user.id).in("permission_id", ids),
  ]);
  if (roleError || overridesError) throw roleError ?? overridesError;
  const allowed = new Set<string>((roleRows || []).map((x: any) => String(x.permission_id)));
  (overrides || []).forEach((x: any) => x.allowed ? allowed.add(String(x.permission_id)) : allowed.delete(String(x.permission_id)));
  return new Set(rows.filter((x: any) => allowed.has(String(x.id))).map((x: any) => String(x.code).replace(/^page\./, "")));
}
