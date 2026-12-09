import NumericInput from "../components/NumericInput";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useBranch } from "../context/BranchContext";
import { loadPurchaseDisbursements, settlementStatus, type PurchaseDisbursement } from "../lib/purchaseDisbursements";
import { supabase } from "../lib/supabase";

type SelectOption = { id: string; name: string };
type AuditEvent = { event_at: string; actor: string; event_name: string; amount: number; detail: string };
const control = "w-full rounded-lg border p-2";
const money = (amount: number) => `${Number(amount).toFixed(2)} د.ل`;
const dateKey = (value: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Tripoli" }).format(new Date(value));

export default function PurchaseSettlements() {
  const { effectiveBranchId } = useBranch();
  const [rows, setRows] = useState<PurchaseDisbursement[]>([]);
  const [suppliers, setSuppliers] = useState<SelectOption[]>([]);
  const [buyers, setBuyers] = useState<SelectOption[]>([]);
  const [search, setSearch] = useState("");
  const [buyerFilter, setBuyerFilter] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [movement, setMovement] = useState<PurchaseDisbursement | null>(null);
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [recipient, setRecipient] = useState<"supplier" | "buyer">("supplier");
  const [account, setAccount] = useState("bank");
  const [supplier, setSupplier] = useState("");
  const [buyer, setBuyer] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);
  const [audit, setAudit] = useState<{ reference: string; events: AuditEvent[] } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const savingRef = useRef(false);
  const branchRef = useRef(effectiveBranchId);
  branchRef.current = effectiveBranchId;

  useEffect(() => {
    let active = true;
    setMovement(null);
    setAudit(null);
    setRows([]);
    setSupplier("");
    setBuyer("");
    setFeedback("");
    Promise.all([
      loadPurchaseDisbursements(effectiveBranchId),
      supabase.from("suppliers").select("id,name,branch_id").eq("is_active", true).order("name"),
      supabase.from("user_profiles").select("id,full_name").eq("is_active", true).order("full_name"),
    ]).then(([result, supplierResult, buyerResult]) => {
      if (!active) return;
      if (supplierResult.error || buyerResult.error) throw supplierResult.error ?? buyerResult.error;
      setRows(result);
      setSuppliers((supplierResult.data || []).filter((row) => !row.branch_id || row.branch_id === effectiveBranchId));
      setBuyers((buyerResult.data || []).map((row) => ({ id: row.id, name: row.full_name || row.id })));
    }).catch((error) => { if (active) setFeedback(error.message || "تعذر تحميل التسويات."); });
    return () => { active = false; };
  }, [effectiveBranchId]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current || !effectiveBranchId) return;
    const branch = effectiveBranchId;
    const input = {
      disbursement_id: movement?.id, branch_id: branch, buyer_id: buyer || null,
      supplier_id: supplier || null, recipient, account, amount: Number(amount),
      payment_reference: account === "bank" ? reference.trim() : null, reason: reason.trim(),
      direction: movement ? direction : "out",
    };
    const key = JSON.stringify(input);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    savingRef.current = true;
    setSaving(true);
    setFeedback("");
    try {
      const { error } = await supabase.rpc("record_purchase_disbursement", { p_request: request.current.id, p_input: input });
      if (error) throw error;
      request.current = null;
      if (branch !== branchRef.current) return;
      setAmount("");
      setReason("");
      setReference("");
      setMovement(null);
      setFeedback("تم تسجيل الحركة المالية.");
      const refreshed = await loadPurchaseDisbursements(branch).catch(() => null);
      if (refreshed && branch === branchRef.current) setRows(refreshed);
    } catch (error) {
      if (branch === branchRef.current) setFeedback((error as { message?: string }).message || "تعذر حفظ الحركة.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const visible = rows.filter((row) => {
    const day = dateKey(row.created_at);
    return (!buyerFilter || row.buyer_name === buyerFilter) && (!status || row.status === status)
      && (!from || day >= from) && (!to || day <= to)
      && `${row.reference} ${row.supplier_name} ${row.branch_name} ${row.buyer_name}`.toLowerCase().includes(search.trim().toLowerCase());
  });

  async function showAudit(row: PurchaseDisbursement) {
    const branch = branchRef.current;
    const { data, error } = await supabase.rpc("purchase_disbursement_audit", { p_disbursement: row.id });
    if (branch !== branchRef.current) return;
    if (error) {
      setFeedback(error.message);
      return;
    }
    setAudit({ reference: row.reference, events: data ?? [] });
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">صرف مشتريات وتسويات</h1>
      {effectiveBranchId ? (
        <form onSubmit={save} className="space-y-3 rounded-xl bg-white p-4">
          <h2 className="font-bold">{movement ? `${direction === "in" ? "إرجاع مبلغ" : "دفعة إضافية"} · ${movement.reference}` : "صرف مشتريات"}</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {!movement && <>
              <label>جهة الصرف<select className={control} value={recipient} onChange={(e) => setRecipient(e.target.value as typeof recipient)}>
                <option value="supplier">دفعة مقدمة للمورد</option><option value="buyer">عهدة مشتريات</option>
              </select></label>
              <label>المورد<select className={control} value={supplier} required={recipient === "supplier"} onChange={(e) => setSupplier(e.target.value)}>
                <option value="">اختر المورد</option>{suppliers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
              <label>مسؤول المشتريات<select className={control} required value={buyer} onChange={(e) => setBuyer(e.target.value)}>
                <option value="">اختر المسؤول</option>{buyers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select></label>
            </>}
            <label>الحساب<select className={control} value={account} onChange={(e) => setAccount(e.target.value)}>
              <option value="bank">المصرف</option><option value="cash">الكاش</option>
            </select></label>
            <label>المبلغ<NumericInput className={control} required min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            {account === "bank" && <label>رقم التحويل المصرفي<input className={control} required maxLength={160} value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
            <label>السبب<input className={control} required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          </div>
          <div className="flex gap-2">
            <button disabled={saving} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-50">اعتماد الحركة</button>
            {movement && <button type="button" disabled={saving} onClick={() => setMovement(null)} className="rounded-lg border px-4">إلغاء</button>}
          </div>
        </form>
      ) : <p>اختر فرعًا لتسجيل حركة صرف.</p>}
      {feedback && <p role="status">{feedback}</p>}
      <section className="space-y-3 rounded-xl bg-white p-4">
        <div className="grid gap-2 md:grid-cols-5">
          <label>بحث<input className={control} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <label>المسؤول<select className={control} value={buyerFilter} onChange={(e) => setBuyerFilter(e.target.value)}>
            <option value="">الكل</option>{Array.from(new Set(rows.map((row) => row.buyer_name))).map((name) => <option key={name}>{name}</option>)}
          </select></label>
          <label>الحالة<select className={control} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">الكل</option>{Object.entries(settlementStatus).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>من تاريخ<input className={control} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>إلى تاريخ<input className={control} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{["المرجع", "التاريخ", "الفرع", "المورد", "المسؤول", "المصروف", "المرتجع", "الفواتير", "غير مسوّى", "مستحق", "الحالة", "تسوية"].map((label) => <th className="p-2 text-start" key={label}>{label}</th>)}</tr></thead>
            <tbody>{visible.map((row) => (
              <tr key={row.id} className="border-t">
                {[row.reference, dateKey(row.created_at), row.branch_name, row.supplier_name || "عهدة",
                  row.buyer_name, money(row.spent), money(row.returned), money(row.invoice_total),
                  money(row.unsettled), money(row.due), settlementStatus[row.status]].map((value, index) => <td key={index} className="p-2">{value}</td>)}
                <td className="space-y-1 p-2">
                  <button type="button" className="rounded border px-2 py-1" onClick={() => void showAudit(row)}>السجل</button>
                  {row.branch_id === effectiveBranchId && row.status !== "complete" && (
                  <button type="button" disabled={saving} className="rounded border px-2 py-1"
                    onClick={() => {
                      const incoming = row.status === "pending";
                      setMovement(row);
                      setDirection(incoming ? "in" : "out");
                      setAmount(String(incoming ? row.unsettled : row.due));
                      setReason("");
                      setReference("");
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}>{row.status === "due" ? "دفعة إضافية" : "إرجاع الفرق"}</button>
                )}</td>
              </tr>
            ))}</tbody>
          </table>
          {!visible.length && <p className="p-3">ما فيش حركات مطابقة.</p>}
        </div>
      </section>
      {audit && <section className="space-y-2 rounded-xl bg-white p-4">
        <div className="flex justify-between">
          <h2 className="font-bold">سجل {audit.reference}</h2>
          <button type="button" onClick={() => setAudit(null)}>إغلاق</button>
        </div>
        <ul className="divide-y">{audit.events.map((event, index) => (
          <li className="py-2" key={index}>
            <p>{event.event_name} · {money(event.amount)} · {event.actor}</p>
            <p className="text-sm text-gray-600">
              {new Date(event.event_at).toLocaleString("ar-LY", { timeZone: "Africa/Tripoli" })} · {event.detail}
            </p>
          </li>
        ))}</ul>
      </section>}
    </div>
  );
}
