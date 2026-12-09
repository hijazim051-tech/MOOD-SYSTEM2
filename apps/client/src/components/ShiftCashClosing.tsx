import NumericInput from "./NumericInput";
import { useEffect, useState, type FormEvent } from "react";
import { closingToday, shiftNames, tripoliTimezone, type ClosingPeriod, type Shift } from "../lib/closingShifts";
import { supabase } from "../lib/supabase";

type ShopCash = { id: string; name: string; cash: number };
type Closing = {
  branch_id: string; shift_period: Shift; amount: number; balance_before: number;
  balance_after: number; deficit: number; note: string; occurred_at: string;
};
type Form = {
  shop: ShopCash; shift: Shift; date: string; requestId: string;
  taken: string; kept: string; note: string;
};

const money = (value: number) => `${Number(value).toFixed(2)} د.ل`;
const numberField = "mt-1 block w-full rounded-lg border p-2";

export default function ShiftCashClosing({ date, period }: { date: string; period: ClosingPeriod }) {
  const [data, setData] = useState<{ date: string; shops: ShopCash[]; closings: Closing[] }>();
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<Form>();
  const [saving, setSaving] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let active = true;
    setError("");
    void Promise.all([
      supabase.rpc("get_cash_collection_summary"),
      supabase.rpc("get_shift_cash_closings", { p_date: date }),
    ]).then(([cash, closings]) => {
      if (!active) return;
      const failure = cash.error || closings.error;
      if (failure) {
        setData(undefined);
        setForbidden(failure.code === "42501");
        if (failure.code !== "42501") setError(failure.message);
        return;
      }
      setForbidden(false);
      setData({ date, shops: cash.data.branches || [], closings: closings.data || [] });
    }, () => { if (active) setError("تعذر تحميل أرصدة المحلات."); });
    return () => { active = false; };
  }, [date, revision]);

  const currentForm = form?.date === date && form.shift === period ? form : undefined;
  const ready = data?.date === date;
  const edit = (changes: Partial<Form>) => {
    if (!currentForm || saving) return;
    setForm({ ...currentForm, ...changes });
  };

  function open(shop: ShopCash, shift: Shift) {
    setFeedback("");
    setForm({ shop, shift, date, requestId: crypto.randomUUID(), taken: "", kept: "0", note: "" });
  }

  async function record(event: FormEvent) {
    event.preventDefault();
    if (!currentForm || saving) return;
    const taken = Number(currentForm.taken);
    const kept = Number(currentForm.kept);
    const cashInput = /^\d+(\.\d{1,2})?$/;
    if (!cashInput.test(currentForm.taken) || !cashInput.test(currentForm.kept) || !Number.isFinite(taken + kept)) {
      setFeedback("اكتب المبلغ اللي خديته واللي خليته. استخدم صفر لو ما فيش.");
      return;
    }

    setSaving(true);
    setFeedback("");
    try {
      const { error } = await supabase.rpc("record_shift_cash_closing", {
        p_request_id: currentForm.requestId,
        p_branch_id: currentForm.shop.id,
        p_date: currentForm.date,
        p_shift: currentForm.shift,
        p_expected: currentForm.shop.cash,
        p_taken: taken,
        p_kept: kept,
        p_note: currentForm.note.trim(),
      });
      if (error) {
        setFeedback(error.message);
        setRevision((value) => value + 1);
        return;
      }
      setForm(undefined);
      setFeedback(`تم إقفال الوردية ${shiftNames[currentForm.shift]} في ${currentForm.shop.name}.`);
      setData(undefined);
      setRevision((value) => value + 1);
    } catch {
      setFeedback("تعذر تأكيد الإقفال. أعد التأكيد من نفس النموذج.");
    } finally {
      setSaving(false);
    }
  }

  if (forbidden) return null;
  const difference = currentForm && currentForm.taken !== ""
    ? Math.round((Number(currentForm.taken) + Number(currentForm.kept) - Math.max(0, currentForm.shop.cash)) * 100) / 100
    : 0;
  const isToday = date === closingToday();
  const shifts: Shift[] = period === "all" ? ["morning", "evening"] : [period];

  return (
    <section className="space-y-4 rounded-2xl bg-white p-5 shadow">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-black">إقفال الوردية وسحب الكاش</h2>
        <button type="button" disabled={saving} onClick={() => { setForm(undefined); setData(undefined); setRevision((value) => value + 1); }} className="rounded-lg border px-3 py-2 print:hidden">تحديث الرصيد</button>
      </div>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {!error && !ready && <p role="status">جاري تحميل أرصدة المحلات…</p>}
      {ready && (
        <div className="grid gap-3 md:grid-cols-2">
          {data.shops.map((shop) => (
            <article key={shop.id} className="space-y-3 rounded-xl border p-4">
              <h3 className="font-bold">{shop.name}</h3>
              {isToday && <p>رصيد الدرج الحالي <strong>{money(shop.cash)}</strong></p>}
              {shifts.map((shift) => {
                const closing = data.closings.find((entry) => entry.branch_id === shop.id && entry.shift_period === shift);
                if (!closing) return <p key={shift} className="text-sm text-gray-600">الوردية {shiftNames[shift]} · مفتوحة</p>;
                const kept = Number(closing.balance_after) - Math.min(Number(closing.balance_before), 0);
                const surplus = Math.max(0, Math.round((Number(closing.amount) + kept - Math.max(Number(closing.balance_before), 0)) * 100) / 100);
                return (
                  <div key={shift} className="space-y-1 rounded-lg bg-gray-50 p-2 text-sm">
                    <p className="font-bold">الوردية {shiftNames[shift]} · مقفلة</p>
                    <p>استلمت {money(closing.amount)} · بقي في الدرج {money(kept)}</p>
                    {closing.deficit > 0 && <p className="font-bold text-red-700">العجز {money(closing.deficit)}</p>}
                    {surplus > 0 && <p className="font-bold text-amber-800">الزيادة {money(surplus)}</p>}
                    <p>{new Date(closing.occurred_at).toLocaleTimeString("ar-LY", { timeZone: tripoliTimezone, hour: "2-digit", minute: "2-digit" })}{closing.note && ` · ${closing.note}`}</p>
                  </div>
                );
              })}
              {isToday && period !== "all" && !data.closings.some((entry) => entry.branch_id === shop.id && entry.shift_period === period) && (
                <button type="button" disabled={saving || !!currentForm} onClick={() => open(shop, period)} className="rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white disabled:opacity-50 print:hidden">إقفال وسحب الكاش</button>
              )}
            </article>
          ))}
        </div>
      )}
      {isToday && period === "all" && <p className="text-sm text-gray-600">اختر الوردية الصباحية أو الليلية لتسجيل الإقفال.</p>}
      {currentForm && (
        <form onSubmit={record} className="space-y-3 rounded-xl border bg-gray-50 p-4 print:hidden">
          <h3 className="font-bold">{currentForm.shop.name} · الوردية {shiftNames[currentForm.shift]}</h3>
          <p>الكاش المتوقع في الدرج <strong>{money(Math.max(currentForm.shop.cash, 0))}</strong></p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>كم كاش خديت؟
              <NumericInput className={numberField} min="0" step="0.01" required disabled={saving} value={currentForm.taken} onChange={(e) => edit({ taken: e.target.value })} />
            </label>
            <label>كم كاش خليت في الدرج؟
              <NumericInput className={numberField} min="0" step="0.01" required disabled={saving} value={currentForm.kept} onChange={(e) => edit({ kept: e.target.value })} />
            </label>
          </div>
          {difference < 0 && <p className="font-bold text-red-700">العجز {money(-difference)}. يتسجل مع الإقفال.</p>}
          {difference > 0 && <p className="font-bold text-amber-800">الزيادة {money(difference)}. تتسجل مع الإقفال.</p>}
          <label className="block">ملاحظة (اختياري)
            <input className={numberField} maxLength={300} disabled={saving} value={currentForm.note} onChange={(e) => edit({ note: e.target.value })} />
          </label>
          <div className="flex gap-2">
            <button disabled={saving} className="rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white">{saving ? "جاري التسجيل…" : "تأكيد الإقفال"}</button>
            <button type="button" disabled={saving} onClick={() => setForm(undefined)} className="rounded-lg border px-3 py-2">إلغاء</button>
          </div>
        </form>
      )}
      {feedback && <p role="status" className="rounded-lg bg-gray-100 p-3">{feedback}</p>}
    </section>
  );
}
