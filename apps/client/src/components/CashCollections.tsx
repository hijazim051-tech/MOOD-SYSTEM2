import NumericInput from "./NumericInput";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";

type CashBranch = { id: string; name: string; cash: number };
type Movement = {
  id: string;
  branch_name: string;
  action: "receive" | "withdraw";
  amount: number;
  balance_after: number;
  deficit: number;
  note: string;
  occurred_at: string;
};
type Summary = { branches: CashBranch[]; received: number; history: Movement[] };
type Pending = { branch: CashBranch; action: Movement["action"]; requestId: string };

function money(value: number) {
  return `${Number(value).toFixed(2)} د.ل`;
}

export default function CashCollections({ refreshedAt, onRecorded }: {
  refreshedAt: Date | null;
  onRecorded: () => Promise<void>;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await supabase.rpc("get_cash_collection_summary");
      if (!active) return;
      if (error) {
        setSummary(null);
        setError(error.code === "42501" ? "" : `تعذر تحميل كاش الفروع: ${error.message}`);
      } else {
        setSummary(data);
        setError("");
      }
    })();
    return () => { active = false; };
  }, [refreshedAt]);

  function open(branch: CashBranch, action: Movement["action"]) {
    setPending({ branch, action, requestId: crypto.randomUUID() });
    setAmount(action === "receive" ? String(branch.cash) : "");
    setReason("");
    setFeedback("");
  }

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || saving) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setFeedback("اكتب مبلغًا أكبر من صفر.");
      return;
    }
    if (pending.action === "withdraw" && value <= Math.max(pending.branch.cash, 0)) {
      setFeedback("المبلغ متوفر بالكامل. استعمل سحب الكاش.");
      return;
    }
    setSaving(true);
    setFeedback("");
    try {
      const { data, error } = await supabase.rpc("record_branch_cash_movement", {
        p_request_id: pending.requestId,
        p_branch_id: pending.branch.id,
        p_action: pending.action === "withdraw" ? "withdraw_deficit" : "receive",
        p_amount: value,
        p_note: reason.trim(),
      });
      if (error) {
        setFeedback(error.message);
        return;
      }
      setPending(null);
      setFeedback(pending.action === "receive"
        ? `تم استلام ${money(value)} من ${pending.branch.name}.`
        : Number(data.deficit) > 0
          ? `تم السحب بعجز ${money(data.deficit)}. رصيد الفرع ${money(data.balance_after)}.`
          : `تم تسجيل السحب. رصيد الفرع ${money(data.balance_after)}.`);
      await onRecorded();
    } catch {
      setFeedback("تعذر تأكيد الحركة. جرّب التأكيد مرة ثانية من نفس النموذج.");
    } finally {
      setSaving(false);
    }
  }

  if (error) return <p role="alert" className="mt-4 rounded-xl bg-amber-50 p-3 text-amber-900">{error}</p>;
  if (!summary) return null;

  const expectedDeficit = pending?.action === "withdraw"
    ? Math.max(Number(amount || 0) - Math.max(pending.branch.cash, 0), 0)
    : 0;

  return (
    <div className="mt-5 border-t border-gray-100 pt-5">
      <h3 className="mb-3 text-xl font-black">كاش المحلات والإدارة</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {summary.branches.map((branch) => (
          <div key={branch.id} className="rounded-2xl border p-4">
            <p className="font-bold">{branch.name}</p>
            <p className={`my-2 text-2xl font-black ${branch.cash < 0 ? "text-red-700" : "text-emerald-800"}`}>{money(branch.cash)}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={saving || branch.cash <= 0} onClick={() => open(branch, "receive")}
                className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">سحب الكاش</button>
              <button type="button" disabled={saving} onClick={() => open(branch, "withdraw")}
                className="rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-50">سحب بعجز</button>
            </div>
          </div>
        ))}
        <div className="rounded-2xl bg-emerald-50 p-4">
          <p className="font-bold text-emerald-900">الكاش الإجمالي المستلَم عند الإدارة</p>
          <p className="mt-2 text-2xl font-black text-emerald-900">{money(summary.received)}</p>
        </div>
      </div>

      {pending && (
        <form onSubmit={record} className="mt-4 space-y-3 rounded-2xl border bg-gray-50 p-4">
          <h4 className="font-bold">{pending.action === "receive" ? "سحب الكاش للإدارة" : "سحب بعجز"} · {pending.branch.name}</h4>
          {pending.action === "receive" ? (
            <p>ينتقل {money(pending.branch.cash)} إلى كاش الإدارة ويصير كاش المحل صفر.</p>
          ) : (
            <>
              <label className="block font-semibold">المبلغ
                <NumericInput min="0.01" step="0.01" required disabled={saving} className="mt-1 block w-full rounded-lg border p-2"
                  value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              <label className="block font-semibold">سبب السحب
                <input type="text" required maxLength={300} disabled={saving} className="mt-1 block w-full rounded-lg border p-2"
                  value={reason} onChange={(event) => setReason(event.target.value)} />
              </label>
              {expectedDeficit > 0 && (
                <p className="font-bold text-red-800">سحب بعجز {money(expectedDeficit)} · الرصيد المتوقع {money(pending.branch.cash - Number(amount))}</p>
              )}
            </>
          )}
          <div className="flex gap-2">
            <button disabled={saving} className="rounded-lg bg-gray-900 px-4 py-2 font-bold text-white disabled:opacity-50">
              {saving ? "جاري التسجيل…" : "تأكيد"}
            </button>
            <button type="button" disabled={saving} onClick={() => setPending(null)} className="rounded-lg border px-4 py-2">إلغاء</button>
          </div>
        </form>
      )}
      {feedback && <p role="status" className="mt-3 rounded-xl bg-gray-100 p-3 font-semibold">{feedback}</p>}

      <section className="mt-4 rounded-xl border border-red-100 bg-red-50/50 p-3">
        <h4 className="font-bold">قائمة العجز الحالي</h4>
        {summary.branches.some((branch) => branch.cash < 0) ? (
          <ul className="mt-2 space-y-1">{summary.branches.filter((branch) => branch.cash < 0).map((branch) => (
            <li key={branch.id} className="flex justify-between gap-2 text-red-800">
              <span>{branch.name}</span><strong>{money(-branch.cash)}</strong>
            </li>
          ))}</ul>
        ) : <p className="mt-1 text-sm text-gray-600">ما فيش عجز حالي في الفروع.</p>}
      </section>

      {summary.history.length > 0 && (
        <details className="mt-4 rounded-xl border p-3">
          <summary className="cursor-pointer font-bold">آخر 20 حركة كاش</summary>
          <ul className="mt-2 divide-y">
            {summary.history.map((row) => (
              <li key={row.id} className="py-2 text-sm">
                <span className="font-bold">{row.branch_name} · {row.action === "receive" ? "سحب الكاش للإدارة" : row.deficit > 0 ? "سحب بعجز" : "سحب"} · {money(row.amount)}</span>
                {row.deficit > 0 && <span className="ms-2 text-red-800">العجز {money(row.deficit)}</span>}
                <p className="text-gray-600">{new Date(row.occurred_at).toLocaleString("ar-LY")} · الرصيد بعد الحركة {money(row.balance_after)}</p>
                {row.action === "withdraw" && <p className="break-words">{row.note}</p>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
