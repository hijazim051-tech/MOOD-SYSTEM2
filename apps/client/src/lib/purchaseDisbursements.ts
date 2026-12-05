import { supabase } from "./supabase";

export type PurchaseDisbursement = {
  id: string;
  reference: string;
  branch_id: string;
  branch_name: string;
  supplier_id: string | null;
  supplier_name: string;
  buyer_name: string;
  recipient: "supplier" | "buyer";
  created_at: string;
  spent: number;
  returned: number;
  invoice_total: number;
  unsettled: number;
  due: number;
  status: "pending" | "complete" | "due";
  reason: string;
};

export const settlementStatus = {
  pending: "بانتظار التسوية",
  complete: "مكتملة",
  due: "مستحق للمورد",
};

export async function loadPurchaseDisbursements(branchId: string | null) {
  const { data, error } = await supabase.rpc("list_purchase_disbursements", { p_branch: branchId });
  if (error) throw error;
  return (data ?? []) as PurchaseDisbursement[];
}
