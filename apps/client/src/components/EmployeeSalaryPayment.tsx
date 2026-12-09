import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { tripoliDate } from "../lib/payrollDate";
import NumericInput from "./NumericInput";

type Payment = {
  id: string; period_start: string; period_end: string; amount: number; account: string; paid_at: string;
  extra_deduction: number; deduction_reason: string | null; bonus: number; bonus_reason: string | null;
};
const field = "mt-1 w-full rounded-xl border p-2";
const money = (value: number) => `${Number(value).toFixed(2)} د.ل`;

export default function EmployeeSalaryPayment({ employeeId, from, to, net }: { employeeId: string; from: string; to: string; net: number | null }) {
  const [records,setRecords] = useState<Payment[] | null>(null);
  const [open,setOpen] = useState(false);
  const [deduction,setDeduction] = useState("");
  const [deductionReason,setDeductionReason] = useState("");
  const [bonus,setBonus] = useState("");
  const [bonusReason,setBonusReason] = useState("");
  const [account,setAccount] = useState("cash");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const pending = useRef<{key:string;id:string} | null>(null);
  const finalAmount = net === null ? 0 : Math.round((net-Number(deduction || 0)+Number(bonus || 0))*100)/100;

  useEffect(() => {
    let active = true;
    void supabase.from("employee_salary_payments")
      .select("id,period_start,period_end,amount,account,paid_at,extra_deduction,deduction_reason,bonus,bonus_reason")
      .eq("employee_id",employeeId).lte("period_start",to).gte("period_end",from).order("period_start")
      .then(({data,error:failure}) => {
        if (!active) return;
        if (failure) setError(failure.message);
        else setRecords(data ?? []);
      });
    return () => { active=false; };
  },[employeeId,from,to]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || net === null || !records || records.length || to > tripoliDate()) return;
    if (Number(deduction)<0 || Number(bonus)<0 || finalAmount<0 || !Number.isFinite(finalAmount)) {
      setError("راجع مبالغ الخصم والمكافأة"); return;
    }
    const payload = {p_employee:employeeId,p_from:from,p_to:to,p_account:account,p_expected_net:net,
      p_deduction:Number(deduction || 0),p_deduction_reason:deductionReason.trim(),p_bonus:Number(bonus || 0),p_bonus_reason:bonusReason.trim()};
    const key = JSON.stringify(payload);
    if (pending.current?.key !== key) pending.current = {key,id:crypto.randomUUID()};
    setBusy(true);
    setError("");
    try {
      const {data,error:failure} = await supabase.rpc("pay_employee_salary",{p_id:pending.current.id,...payload});
      if (failure) setError(failure.code === "PGRST202" ? "شغّل تحديث دفع المرتب في Supabase أولًا." : failure.message);
      else {
        setRecords([data]);
        setOpen(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="mt-2 space-y-2">
    {records?.length ? records.map(record => <div key={record.id} className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900">
      <p className="font-bold">مدفوع {money(record.amount)} · {record.account === "cash" ? "كاش" : "مصرف"}</p>
      <p>{record.period_start} إلى {record.period_end}</p>
      {record.extra_deduction > 0 && <p>خصم إضافي {money(record.extra_deduction)} · {record.deduction_reason}</p>}
      {record.bonus > 0 && <p>مكافأة {money(record.bonus)}{record.bonus_reason ? ` · ${record.bonus_reason}` : ""}</p>}
    </div>) : <button type="button" className="rounded-xl bg-emerald-700 px-3 py-2 font-bold text-white disabled:opacity-50"
      disabled={!records || net === null || to > tripoliDate()} onClick={() => setOpen(true)}>دفع المرتب</button>}
    {to > tripoliDate() && <p className="text-sm">اختار نهاية الفترة اليوم أو قبله للدفع.</p>}
    {error && !open && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {open && <div className="fixed inset-0 z-[9999] grid place-items-center bg-black/50 p-3" role="dialog" aria-modal="true" aria-label="دفع المرتب">
      <form onSubmit={submit} className="max-h-[90dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-2xl bg-white p-5">
        <h3 className="text-xl font-black">دفع المرتب</h3>
        <p className="text-sm">{from} إلى {to} · صافي الكشف {money(net ?? 0)}</p>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <label>خصم إضافي<NumericInput className={field} min="0" step="0.01" value={deduction} onChange={e=>setDeduction(e.target.value)} /></label>
          <label>سبب الخصم<input className={field} required={Number(deduction)>0} maxLength={300} value={deductionReason} onChange={e=>setDeductionReason(e.target.value)} /></label>
          <label>مكافأة<NumericInput className={field} min="0" step="0.01" value={bonus} onChange={e=>setBonus(e.target.value)} /></label>
          <label>سبب المكافأة (اختياري)<input className={field} maxLength={300} value={bonusReason} onChange={e=>setBonusReason(e.target.value)} /></label>
          <label>الدفع من خزينة محل الموظف<select className={field} value={account} onChange={e=>setAccount(e.target.value)}>
            <option value="cash">كاش</option><option value="bank">مصرف</option>
          </select></label>
        </fieldset>
        <p className="rounded-xl bg-emerald-50 p-3 font-black">المبلغ النهائي {money(finalAmount)}</p>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || finalAmount<0} className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-50">{busy ? "جاري التسجيل…" : "تأكيد دفع المرتب"}</button>
          <button type="button" disabled={busy} className="rounded-xl border px-4 py-2" onClick={()=>{setOpen(false);setError("");}}>رجوع</button>
        </div>
      </form>
    </div>}
  </div>;
}
