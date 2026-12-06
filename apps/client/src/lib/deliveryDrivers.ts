import { supabase } from "./supabase";

export type DeliveryDriver = {
  id: string;
  name: string;
  phone: string | null;
  company_name: string | null;
  notes: string | null;
  is_active: boolean;
};

const fields = "id,name,phone,company_name,notes,is_active";

export async function getActiveDeliveryDrivers(branchId: string, includeLegacy: boolean) {
  let query = supabase.from("delivery_drivers").select(fields).eq("is_active", true);
  query = includeLegacy
    ? query.or(`branch_id.eq.${branchId},branch_id.is.null`)
    : query.eq("branch_id", branchId);
  const { data, error } = await query.order("name");
  if (error) throw error;
  return data ?? [];
}

export async function addDeliveryDriver(
  branchId: string,
  input: { name: string; phone: string; company: string; notes?: string },
) {
  if (!input.name.trim()) throw new Error("اكتب اسم المندوب.");
  const { data, error } = await supabase.from("delivery_drivers").insert({
    branch_id: branchId,
    name: input.name.trim(),
    phone: input.phone.trim() || null,
    company_name: input.company.trim() || null,
    notes: input.notes?.trim() || null,
  }).select(fields).single();
  if (error) {
    if (error.code === "23505") throw new Error("الاسم مسجل في هذا المحل. اختاره من القائمة أو فعّل حسابه من صفحة المندوبين.");
    throw error;
  }
  return data;
}
