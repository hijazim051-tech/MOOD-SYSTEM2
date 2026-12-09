import NumericInput from "./NumericInput";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";

type Branch = { id: string; name: string };
type MoneyTransfer = {
  id: string;
  from_branch_id: string;
  to_branch_id: string;
  account: "cash" | "bank";
  amount: number;
  note: string;
  occurred_at: string;
};

const money = new Intl.NumberFormat("ar-LY", { maximumFractionDigits: 2 });
const inputClass = "mt-1 min-h-11 w-full rounded-xl border bg-white p-2";

export default function BranchMoneyTransfers({ branches }: { branches: Branch[] }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [account, setAccount] = useState<"cash" | "bank">("cash");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<MoneyTransfer[]>([]);
  const [status, setStatus] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const pendingRequest = useRef<{ key: string; id: string } | null>(null);
  const submitting = useRef(false);
  const branchName = (id: string) => branches.find(branch => branch.id === id)?.name ?? "محل غير نشط";

  async function loadHistory() {
    const { data, error } = await supabase.from("branch_money_transfers")
      .select("id,from_branch_id,to_branch_id,account,amount,note,occurred_at")
      .order("occurred_at", { ascending: false }).limit(50);
    setLoadError(error ? `تعذر تحميل سجل نقل الأموال · ${error.message}` : "");
    if (!error) setHistory(data);
  }

  useEffect(() => { void loadHistory(); }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    if (!from || !to || from === to || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      setStatus("اختار محلين مختلفين واكتب مبلغًا أكبر من صفر.");
      return;
    }
    const key = JSON.stringify([from, to, account, Number(amount), note.trim()]);
    if (!window.confirm(`تأكيد نقل ${money.format(Number(amount))} د.ل من ${branchName(from)} إلى ${branchName(to)}؟`)) return;

    submitting.current = true;
    setSaving(true);
    setStatus("");
    try {
      if (pendingRequest.current?.key !== key) pendingRequest.current = { key, id: crypto.randomUUID() };
      const { error } = await supabase.rpc("transfer_branch_money", {
        p_request_id: pendingRequest.current.id,
        p_from_branch: from,
        p_to_branch: to,
        p_account: account,
        p_amount: Number(amount),
        p_note: note.trim(),
      });
      if (error) {
        setStatus(`تعذر نقل الأموال · ${error.message}`);
        return;
      }
      pendingRequest.current = null;
      setAmount("");
      setNote("");
      setStatus("تم تسجيل نقل الأموال في خزينة المحلين.");
      await loadHistory();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "تعذر تسجيل العملية.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <section className="space-y-4 rounded-2xl bg-white p-4 shadow sm:p-5">
    <h2 className="text-xl font-black">نقل الأموال</h2>
    <p className="text-sm text-gray-600">ينخصم المبلغ من رصيد المحل المرسل ويضاف لنفس نوع الحساب في المحل المستلم. سجل الحركة بعد ما يصير النقل فعليًا.</p>
    <form onSubmit={submit}>
      <fieldset disabled={saving || branches.length < 2} className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-bold">المحل المرسل
          <select required className={inputClass} value={from} onChange={e => setFrom(e.target.value)}>
            <option value="">اختر المحل</option>
            {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold">المحل المستلم
          <select required className={inputClass} value={to} onChange={e => setTo(e.target.value)}>
            <option value="">اختر المحل</option>
            {branches.map(branch => <option key={branch.id} value={branch.id} disabled={branch.id === from}>{branch.name}</option>)}
          </select>
        </label>
        <label className="text-sm font-bold">الحساب
          <select className={inputClass} value={account} onChange={e => setAccount(e.target.value === "bank" ? "bank" : "cash")}>
            <option value="cash">كاش</option><option value="bank">مصرف</option>
          </select>
        </label>
        <label className="text-sm font-bold">المبلغ بالدينار
          <NumericInput required className={inputClass} min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
        </label>
        <label className="text-sm font-bold sm:col-span-2">ملاحظة
          <input className={inputClass} maxLength={300} value={note} onChange={e => setNote(e.target.value)} />
        </label>
        <button className="min-h-11 self-end rounded-xl bg-emerald-700 px-4 font-bold text-white disabled:opacity-50">
          {saving ? "جاري النقل…" : "سجّل نقل الأموال"}
        </button>
      </fieldset>
    </form>
    {status && <p role="status" className="break-words text-sm font-bold">{status}</p>}
    {loadError && <p role="alert" className="break-words text-sm text-red-700">{loadError}</p>}
    <h3 className="font-bold">آخر عمليات نقل الأموال</h3>
    {history.length === 0 && !loadError && <p className="text-sm text-gray-500">ما فيش عمليات مسجلة.</p>}
    <ul className="divide-y">
      {history.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
        <span>{branchName(item.from_branch_id)} ← {branchName(item.to_branch_id)}</span>
        <strong>{money.format(item.amount)} د.ل · {item.account === "cash" ? "كاش" : "مصرف"}</strong>
        <time dateTime={item.occurred_at}>{new Date(item.occurred_at).toLocaleString("ar-LY")}</time>
        {item.note && <span className="w-full break-words text-gray-600">{item.note}</span>}
      </li>)}
    </ul>
  </section>;
}
