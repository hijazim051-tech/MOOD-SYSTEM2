import NumericInput from "../components/NumericInput";
import { useEffect, useRef, useState } from "react";
import { tripoliDate } from "../lib/payrollDate";
import { supabase } from "../lib/supabase";
import { useBranch } from "../context/BranchContext";

type Employee = { id: string; name: string };
type Withdrawal = { id: string; user_id: string | null; amount: number; reason: string | null; created_at: string; status: string; payroll_month: string | null };
const input = "mt-1 min-h-11 w-full rounded-xl border bg-white p-2";

export default function Withdrawals() {
  const { effectiveBranchId } = useBranch();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [rows, setRows] = useState<Withdrawal[]>([]);
  const [employee, setEmployee] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [payrollMonth, setPayrollMonth] = useState(tripoliDate().slice(0, 7));
  const [method, setMethod] = useState("cash");
  const [errorText, setErrorText] = useState("");
  const [saving, setSaving] = useState(false);
  const [revision, refresh] = useState(0);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const branch = useRef(effectiveBranchId);
  branch.current = effectiveBranchId;

  useEffect(() => {
    let active = true;
    setEmployees([]);
    setRows([]);
    setEmployee("");
    setErrorText("");
    if (!effectiveBranchId) return;
    void Promise.all([
      supabase.rpc("get_withdrawal_employees", { p_branch: effectiveBranchId }),
      supabase.from("employee_withdrawals").select("id,user_id,amount,reason,created_at,status,payroll_month")
        .eq("branch_id", effectiveBranchId).order("created_at", { ascending: false }).limit(100),
    ]).then(([people, history]) => {
      if (!active) return;
      setEmployees(people.data ?? []);
      setRows(history.data ?? []);
      setErrorText(people.error?.message || history.error?.message || "");
    });
    return () => { active = false; };
  }, [effectiveBranchId, revision]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !payrollMonth || !effectiveBranchId || !employees.some(person => person.id === employee)) return;
    if (payrollMonth > tripoliDate().slice(0,7)) return setErrorText("ما ينفعش تخصم المسحوب من مرتب شهر ما بداش");
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return setErrorText("اكتب مبلغًا أكبر من صفر");
    const person = employees.find(row => row.id === employee);
    if (!window.confirm(`تسجيل مسحوب بقيمة ${value.toFixed(2)} د.ل باسم ${person?.name} وخصمه من مرتب ${payrollMonth}؟`)) return;
    const key = JSON.stringify([effectiveBranchId, employee, value, method, reason.trim(), payrollMonth]);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    setErrorText("");
    setSaving(true);
    try {
      const { error } = await supabase.rpc("record_employee_withdrawal", {
        p_request: pending.current.id, p_branch: effectiveBranchId, p_employee: employee,
        p_amount: value, p_method: method, p_reason: reason.trim(), p_payroll_month: `${payrollMonth}-01`,
      });
      if (branch.current !== effectiveBranchId) return;
      if (error) return setErrorText(error.message);
      pending.current = null;
      setAmount("");
      setReason("");
      refresh(value => value + 1);
    } finally {
      setSaving(false);
    }
  }

  return <div dir="rtl" className="space-y-5 p-3 sm:p-6 lg:p-8">
    <h1 className="text-2xl font-black">مسحوبات الموظفين</h1>
    {!effectiveBranchId && <p className="rounded-xl bg-amber-50 p-4">اختر محلًا من الشريط العلوي لتسجيل المسحوب.</p>}
    {errorText && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{errorText}</p>}
    <form onSubmit={submit} className="rounded-2xl bg-white p-4 shadow-sm">
      <fieldset disabled={saving || !employees.length} className="grid gap-3 sm:grid-cols-2">
        <label>الموظف<select required className={input} value={employee} onChange={e => setEmployee(e.target.value)}>
          <option value="">اختر الموظف</option>
          {employees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        <label>المبلغ بالدينار<NumericInput required min="0.01" step="0.01" className={input} value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>طريقة الصرف<select className={input} value={method} onChange={e => setMethod(e.target.value)}>
          <option value="cash">كاش</option><option value="bank">مصرف</option>
        </select></label>
        <label>شهر الخصم<input required type="month" max={tripoliDate().slice(0,7)} className={input} value={payrollMonth} onChange={e => setPayrollMonth(e.target.value)} /></label>
        <label>السبب<input maxLength={500} className={input} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className="rounded-xl bg-emerald-700 p-3 font-bold text-white disabled:opacity-50">{saving ? "جاري الحفظ…" : "تسجيل المسحوب"}</button>
      </fieldset>
    </form>
    <section className="space-y-2">
      <h2 className="text-lg font-bold">آخر المسحوبات</h2>
      {rows.map(row => <article key={row.id} className="flex flex-wrap justify-between gap-3 rounded-xl bg-white p-4">
        <strong>{employees.find(person => person.id === row.user_id)?.name || "موظف غير نشط أو منقول"}</strong>
        <span>{Number(row.amount).toFixed(2)} د.ل</span>
        <time>{new Date(row.created_at).toLocaleString("ar-LY", { timeZone: "Africa/Tripoli" })}</time>
        <span>{row.status === "approved" ? "معتمد" : row.status === "pending" ? "بانتظار الاعتماد" : "مرفوض"}</span>
        <span>مرتب {row.payroll_month?.slice(0, 7) ?? new Intl.DateTimeFormat("en-CA", {timeZone:"Africa/Tripoli",year:"numeric",month:"2-digit"}).format(new Date(row.created_at))}</span>
        {row.reason && <span className="w-full text-gray-600">{row.reason}</span>}
      </article>)}
    </section>
  </div>;
}
