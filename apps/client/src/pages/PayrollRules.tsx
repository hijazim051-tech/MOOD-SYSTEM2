import NumericInput from "../components/NumericInput";
import FridayPayrollRules from "../components/FridayPayrollRules";
import { useEffect, useState } from "react";
import { tripoliDate } from "../lib/payrollDate";
import { supabase } from "../lib/supabase";

type Tier = { minutes: string; amount: string };
type Rule = { effective_from: string; absence_amount: number; late_tiers: { minutes: number; amount: number }[] };
const field = "block w-full rounded-xl border p-2";

export default function PayrollRules() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [from, setFrom] = useState(tripoliDate());
  const [absence, setAbsence] = useState("");
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    const { data, error } = await supabase.from("employee_payroll_rules").select("effective_from,absence_amount,late_tiers")
      .order("effective_from", { ascending: false });
    if (error) setMessage(error.message);
    else setRules(data ?? []);
  }

  useEffect(() => { void load(); }, []);

  function editTier(index: number, key: keyof Tier, value: string) {
    setTiers(rows => rows.map((row, i) => i === index ? { ...row, [key]: value } : row));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const { error } = await supabase.rpc("save_employee_payroll_rules", {
      p_from: from, p_absence: Number(absence),
      p_tiers: tiers.map(tier => ({ minutes: Number(tier.minutes), amount: Number(tier.amount) })),
    });
    setSaving(false);
    setMessage(error?.code === "PGRST202" ? "دالة حفظ الخصومات غير موجودة في Supabase. شغّل ملف تحديث SQL المرفق." : error?.message ?? "تم حفظ قاعدة الخصم بتاريخ التفعيل المحدد.");
    if (!error) await load();
  }

  return <div dir="rtl" className="space-y-4 p-3 sm:p-6">
    <h1 className="text-2xl font-black">قواعد خصومات المرتب</h1>
    <form onSubmit={save} className="space-y-4 rounded-2xl bg-white p-4 shadow">
      <p>اختَر تاريخ التفعيل. في التأخير يُطبق مبلغ أعلى حد وصل له الموظف، مرة واحدة في اليوم.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>تاريخ التفعيل<input required className={field} type="date" min={tripoliDate()} value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label>خصم يوم الغياب بالدينار<NumericInput required className={field} min="0" step="0.01" value={absence} onChange={e => setAbsence(e.target.value)} /></label>
      </div>
      <fieldset disabled={saving} className="space-y-3">
        <legend className="font-bold">درجات التأخير</legend>
        {tiers.map((tier,index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <label>من دقيقة<NumericInput required className={field} min="1" max="1440" value={tier.minutes} onChange={e => editTier(index,"minutes",e.target.value)} /></label>
          <label>الخصم بالدينار<NumericInput required className={field} min="0" step="0.01" value={tier.amount} onChange={e => editTier(index,"amount",e.target.value)} /></label>
          <button type="button" className="self-end rounded-lg border px-3 py-2" onClick={() => setTiers(rows => rows.filter((_,i) => i !== index))}>حذف الدرجة</button>
        </div>)}
        <button type="button" disabled={tiers.length >= 20} className="rounded-xl border px-4 py-2" onClick={() => setTiers(rows => [...rows,{ minutes:"",amount:"" }])}>إضافة درجة تأخير</button>
      </fieldset>
      <button disabled={saving} className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white">حفظ القاعدة</button>
      {message && <p role="status">{message}</p>}
    </form>
    <FridayPayrollRules />
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow">
      <h2 className="font-bold">سجل القواعد وتواريخ تفعيلها</h2>
      {rules.length === 0 && <p>ما فيش قواعد خصم مسجلة.</p>}
      {rules.map(rule => <div key={rule.effective_from} className="rounded-xl border p-3">
        <p className="font-bold">{rule.effective_from} · خصم الغياب {rule.absence_amount} د.ل</p>
        <p>{[...rule.late_tiers].sort((a,b) => a.minutes-b.minutes).map(tier => `من ${tier.minutes} دقيقة: ${tier.amount} د.ل`).join(" · ") || "بدون خصم تأخير"}</p>
        <button type="button" className="mt-2 text-emerald-800 underline" onClick={() => {
          setAbsence(String(rule.absence_amount));
          setTiers(rule.late_tiers.map(tier => ({minutes:String(tier.minutes),amount:String(tier.amount)})));
        }}>نسخ القيم لنموذج قاعدة جديدة</button>
      </div>)}
    </section>
  </div>;
}
