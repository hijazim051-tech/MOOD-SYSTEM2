import { useEffect, useState } from "react";
import { tripoliDate } from "../lib/payrollDate";
import { supabase } from "../lib/supabase";

type Mode = "off" | "weekly" | "alternate";
type Rule = { effective_from: string; mode: Mode; first_working_friday: string | null; start_time: string | null; end_time: string | null };
const names: Record<Mode,string> = {off:"عطلة",weekly:"دوام كل جمعة",alternate:"جمعة دوام وجمعة عطلة"};
const input = "block w-full rounded-xl border p-2";

export default function FridayPayrollRules() {
  const [rules,setRules] = useState<Rule[]>([]);
  const [from,setFrom] = useState(tripoliDate());
  const [mode,setMode] = useState<Mode>("alternate");
  const [first,setFirst] = useState("");
  const [start,setStart] = useState("");
  const [end,setEnd] = useState("");
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState("");

  async function load() {
    const {data,error} = await supabase.from("payroll_friday_rules").select("*").order("effective_from",{ascending:false});
    if (error) setStatus(error.code === "PGRST205" ? "شغّل تحديث SQL لإعداد دوام الجمعة." : error.message);
    else setRules(data ?? []);
  }

  useEffect(() => { void load(); }, []);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const {error} = await supabase.rpc("save_payroll_friday_rule",{
      p_from:from,p_mode:mode,p_first:mode === "alternate" ? first : null,
      p_start:mode === "off" ? null : start,p_end:mode === "off" ? null : end,
    });
    setBusy(false);
    setStatus(error?.code === "PGRST202" ? "شغّل تحديث SQL في Supabase قبل حفظ الدوام." : error?.message ?? "تم حفظ قاعدة الجمعة.");
    if (!error) await load();
  }

  const [startHour,startMinute] = start.split(":").map(Number);
  const [endHour,endMinute] = end.split(":").map(Number);
  const minutes = endHour * 60 + endMinute - startHour * 60 - startMinute;
  return <section className="space-y-3 rounded-2xl bg-white p-4 shadow">
    <h2 className="text-lg font-black">دوام الجمعة</h2>
    <p className="text-sm text-gray-700">تُطبق القاعدة على المحلين من تاريخ التفعيل. جمعة العطلة تظهر راحة في الكشف.</p>
    <form onSubmit={save} className="space-y-3">
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>تاريخ تفعيل الجمعة<input required type="date" min={tripoliDate()} className={input} value={from} onChange={e=>setFrom(e.target.value)} /></label>
        <label>نظام الجمعة<select className={input} value={mode} onChange={e=>setMode(e.target.value as Mode)}>
          {Object.entries(names).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {mode === "alternate" && <label>تاريخ أول جمعة دوام<input required type="date" min={from} className={input} value={first} onChange={e=>setFirst(e.target.value)} /></label>}
        {mode !== "off" && <>
          <label>بداية دوام الجمعة<input required type="time" className={input} value={start} onChange={e=>setStart(e.target.value)} /></label>
          <label>نهاية دوام الجمعة<input required type="time" className={input} value={end} onChange={e=>setEnd(e.target.value)} /></label>
        </>}
      </fieldset>
      {mode !== "off" && minutes > 0 && <p>المدة {Math.floor(minutes / 60)} ساعة و{minutes % 60} دقيقة</p>}
      <button disabled={busy} className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white">حفظ دوام الجمعة</button>
      {status && <p role="status">{status}</p>}
    </form>
    {rules.map(rule => <p key={rule.effective_from} className="rounded-lg bg-slate-50 p-2">
      {rule.effective_from} · {names[rule.mode]}
      {rule.start_time && rule.end_time && ` · ${rule.start_time.slice(0,5)} إلى ${rule.end_time.slice(0,5)}`}
      {rule.first_working_friday && ` · أول جمعة دوام ${rule.first_working_friday}`}
    </p>)}
  </section>;
}
