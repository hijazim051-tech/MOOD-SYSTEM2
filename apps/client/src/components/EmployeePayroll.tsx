import { useEffect, useState } from "react";
import { tripoliDate } from "../lib/payrollDate";
import { supabase } from "../lib/supabase";

type Attendance = {
  day: string; check_in: string | null; check_out: string | null; start_time: string | null; end_time: string | null;
  status: string; notes: string | null; late_minutes: number; rule_date: string | null; tier_minutes: number | null; deduction: number;
};
type Withdrawal = {id: string; at: string; amount: number; reason: string | null; method: string; recorder: string | null};
type Shift = {weekday: number; start_time: string; end_time: string};
type Report = {days: Attendance[]; withdrawals: Withdrawal[]; shifts: Shift[]; schedule_date: string | null;
  deductions: number; withdrawn: number; salary: number | null; net: number | null};
const statuses: Record<string,string> = {
  present:"حاضر", absent:"غائب", leave:"إجازة", holiday:"عطلة", excused:"بعذر", incomplete:"تسجيل ناقص", unrecorded:"بدون تسجيل",
};
const weekdays = ["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
const formatTime = new Intl.DateTimeFormat("ar-LY",{timeZone:"Africa/Tripoli",hour:"2-digit",minute:"2-digit"});
const formatDay = new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Tripoli",year:"numeric",month:"2-digit",day:"2-digit"});
const money = (value: number | null) => value === null ? "غير محدد" : `${Number(value).toFixed(2)} د.ل`;
const time = (value: string | null) => value ? formatTime.format(new Date(value)) : "—";
const input = "rounded-lg border bg-white p-2";

function deductionReason(day: Attendance) {
  if (day.status === "absent") return day.notes ? `غياب · ${day.notes}` : "غياب";
  return `تأخير ${day.late_minutes} دقيقة${day.tier_minutes ? ` · درجة ${day.tier_minutes} دقيقة` : ""}`;
}

export default function EmployeePayroll({ employeeId }: {employeeId: string}) {
  const [month,setMonth] = useState(tripoliDate().slice(0,7));
  const [report,setReport] = useState<Report | null>(null);
  const [error,setError] = useState("");
  const [revision,refresh] = useState(0);

  useEffect(() => {
    let active = true;
    setReport(null);
    setError("");
    if (month) void supabase.rpc("get_employee_monthly_payroll",{p_employee:employeeId,p_month:`${month}-01`})
      .then(result => {
        if (!active) return;
        if (result.error) setError(result.error.message);
        else setReport(result.data);
      });
    return () => { active = false; };
  },[employeeId,month,revision]);

  const deductions = report?.days.filter(day => day.deduction > 0) ?? [];
  return <section className="space-y-4 border-t pt-4">
    <label className="flex flex-wrap items-center gap-2 font-bold">شهر كشف المرتب
      <input type="month" className={input} value={month} onChange={e => setMonth(e.target.value)} />
    </label>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!error && !report && <p>{month ? "جاري تحميل الكشف…" : "اختر شهرًا لعرض الكشف."}</p>}
    {report && <>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {([["المرتب الأساسي",report.salary],["خصومات الدوام",report.deductions],["مسحوبات مخصصة للشهر",report.withdrawn],["الصافي المحسوب",report.net]] as const)
          .map(([label,value]) => <div key={label} className="rounded-xl bg-slate-100 p-3"><dt className="text-sm">{label}</dt><dd className="font-black">{money(value)}</dd></div>)}
      </dl>
      {report.net !== null && report.net < 0 && <p role="status" className="rounded-lg bg-amber-50 p-2">الخصومات والمسحوبات أعلى من المرتب الأساسي لهذا الشهر.</p>}
      {report.shifts.length === 0 && <p className="rounded-lg bg-amber-50 p-2">جدول الدوام الحالي فارغ. اضبط أيام العمل ومواعيدها من «جدول الدوام الأسبوعي» لحساب التأخير والغياب تلقائيًا.</p>}
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer font-bold">الحضور والانصراف والغياب · {report.days.filter(d => d.status === "present").length} حضور، {report.days.filter(d => d.status === "absent").length} غياب</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[650px] text-right text-sm">
            <thead><tr className="bg-slate-100">{["اليوم","الدوام","الحضور","الانصراف","الحالة","التأخير","الخصم"].map(label => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
            <tbody>{report.days.map(day => <tr key={day.day} className="border-b">
              <td className="p-2">{day.day}</td><td>{day.start_time && day.end_time ? `${day.start_time.slice(0,5)} – ${day.end_time.slice(0,5)}` : "—"}</td>
              <td>{time(day.check_in)}</td><td>{time(day.check_out)}</td><td>{statuses[day.status] || day.status}{day.notes && <small className="block">{day.notes}</small>}</td>
              <td>{day.late_minutes} د</td><td>{money(day.deduction)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>
      <details open className="rounded-xl border p-3">
        <summary className="cursor-pointer font-bold">تفاصيل الخصومات والمسحوبات</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-right text-sm">
            <thead><tr className="bg-slate-100">{["التاريخ","سبب الخصم أو المسحوب","المبلغ"].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>
              {deductions.map(day => <tr key={day.day} className="border-b"><td className="p-2">{day.day}</td><td>{deductionReason(day)}<small className="block">قاعدة {day.rule_date}</small></td><td>{money(day.deduction)}</td></tr>)}
              {report.withdrawals.map(row => <tr key={row.id} className="border-b"><td className="p-2">{formatDay.format(new Date(row.at))}</td><td>مسحوب {row.method === "cash" ? "كاش" : "مصرف"} · {row.reason || "لم يُسجّل سبب"}{row.recorder && <small className="block">سجّله {row.recorder}</small>}</td><td>{money(row.amount)}</td></tr>)}
            </tbody>
          </table>
          {deductions.length + report.withdrawals.length === 0 && <p className="p-2 text-sm">ما فيش خصومات أو مسحوبات لهذا الشهر.</p>}
        </div>
      </details>
      <ScheduleEditor key={`${employeeId}-${revision}`} employeeId={employeeId} shifts={report.shifts} activeDate={report.schedule_date} onSaved={() => refresh(n=>n+1)} />
    </>}
  </section>;
}

function ScheduleEditor({employeeId,shifts,activeDate,onSaved}: {employeeId:string;shifts:Shift[];activeDate:string|null;onSaved:()=>void}) {
  const [from,setFrom] = useState(tripoliDate());
  const [days,setDays] = useState(() => weekdays.map((_,weekday) => {
    const existing = shifts.find(shift => shift.weekday === weekday);
    return {weekday,start_time:existing?.start_time.slice(0,5) ?? "09:00",end_time:existing?.end_time.slice(0,5) ?? "21:00",enabled:Boolean(existing)};
  }));
  const [message,setMessage] = useState("");
  const [saving,setSaving] = useState(false);

  function edit(index:number,patch:Partial<(typeof days)[number]>) {
    setDays(rows=>rows.map((row,i)=>i===index?{...row,...patch}:row));
  }
  async function save(event:React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const {error}=await supabase.rpc("save_employee_payroll_schedule",{p_employee:employeeId,p_from:from,
      p_shifts:days.filter(day=>day.enabled).map(({weekday,start_time,end_time})=>({weekday,start_time,end_time}))});
    setSaving(false);
    if(error) setMessage(error.message);
    else onSaved();
  }

  return <details className="rounded-xl border p-3">
    <summary className="cursor-pointer font-bold">جدول الدوام الأسبوعي</summary>
    <form onSubmit={save} className="mt-3 space-y-2">
      <p className="text-sm text-gray-600">{activeDate ? `الجدول الحالي من ${activeDate}.` : "يُحسب التأخير والغياب تلقائيًا ابتداءً من جدول الدوام المفعّل."}</p>
      <label className="flex flex-wrap gap-2">تاريخ بدء الجدول الجديد<input required className={input} type="date" min={tripoliDate()} value={from} onChange={e=>setFrom(e.target.value)} /></label>
      {days.map((day,i)=><div key={day.weekday} className="grid gap-2 border-b py-2 sm:grid-cols-3">
        <label><input type="checkbox" checked={day.enabled} onChange={e=>edit(i,{enabled:e.target.checked})} /> {weekdays[i]}</label>
        <label>من <input required disabled={!day.enabled} className={input} type="time" value={day.start_time} onChange={e=>edit(i,{start_time:e.target.value})} /></label>
        <label>إلى <input required disabled={!day.enabled} className={input} type="time" value={day.end_time} onChange={e=>edit(i,{end_time:e.target.value})} /></label>
      </div>)}
      <button disabled={saving} className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white">حفظ جدول الدوام</button>
      {message && <p role="alert">{message}</p>}
    </form>
  </details>;
}
