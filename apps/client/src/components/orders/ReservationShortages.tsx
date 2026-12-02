import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

type Shortage = {
  order_id: number;
  order_number: string | null;
  customer_name: string | null;
  delivery_date: string | null;
  branch_id: string;
  material_name: string;
  required: number;
  available: number;
};

export default function ReservationShortages({ branchId, onBack }: {
  branchId: string | null;
  onBack: () => void;
}) {
  const [rows, setRows] = useState<Shortage[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    async function load() {
      const { data, error } = await supabase.rpc("list_reservation_shortages", { p_branch_id: branchId });
      if (!active) return;
      setError(error?.message ?? "");
      setRows(data || []);
      setLoading(false);
    }
    void load();
    const interval = window.setInterval(() => void load(), 15000);
    return () => { active = false; window.clearInterval(interval); };
  }, [branchId, refresh]);

  return (
    <section dir="rtl" aria-labelledby="reservation-shortages-title" className="m-4 space-y-4 rounded-2xl bg-white p-4 shadow-sm md:m-8 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="reservation-shortages-title" className="text-2xl font-black">نواقص الحجوزات</h1>
        <div className="flex gap-2">
          <button type="button" onClick={() => setRefresh((value) => value + 1)} className="rounded-lg border px-3 py-2 font-bold">تحديث</button>
          <button type="button" onClick={onBack} className="rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white">رجوع للطلبات</button>
        </div>
      </header>
      <p className="text-sm text-gray-600">نواقص كل حجز في الفرع. المتوفر يُخصم للحجز تلقائيًا، والحجز ينتقل للتجهيز لما يكتمل.</p>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {loading ? <p>جاري التحميل…</p> : !error && rows.length === 0 ? <p>ما فيش نواقص حاليًا.</p> : null}
      {!loading && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-right">
            <thead className="bg-gray-50"><tr>{["الحجز", "موعد الحجز", "المادة", "المطلوب", "المتوفر", "الناقص"].map((label) => <th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => (
              <tr key={`${row.order_id}-${index}`} className="border-t">
                <td className="p-3">{row.order_number || row.order_id} · {row.customer_name}</td>
                <td className="p-3">{row.delivery_date || "بدون موعد"}</td>
                <td className="p-3 font-semibold">{row.material_name}</td>
                <td className="p-3">{row.required}</td>
                <td className="p-3">{row.available}</td>
                <td className="p-3 font-bold text-amber-800">{Number(row.required) > Number(row.available) ? Number(row.required) - Number(row.available) : "بانتظار الخصم"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
