import { useEffect, useState, type FormEvent } from "react";
import { useBranch } from "../context/BranchContext";
import { supabase } from "../lib/supabase";
import type { DisplayOffer, OfferEditor } from "../lib/displayOffers";
import Offers from "./Offers";
import ReadyProducts from "./ReadyProducts";

const price = (value: number) => `${Number(value).toFixed(2)} د.ل`;
const emptySale = { customer: "", phone: "", address: "", delivery: false, method: "cash" };

export default function DisplayOffers({ manage, onEdit }: {
  manage: boolean;
  onEdit?: (draft: OfferEditor) => void;
}) {
  const { branches, effectiveBranchId, setSelectedBranchId } = useBranch();
  const [offers, setOffers] = useState<DisplayOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<DisplayOffer | null>(null);
  const [sale, setSale] = useState(emptySale);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [legacy, setLegacy] = useState<"ready" | "offers" | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setOffers([]);
    setSelection(null);
    void (async () => {
      try {
        const query = supabase.from("display_offers")
          .select("id,branch_id,name,normal_price,sale_price,photo,notes,updated_at")
          .eq("status", "ready").order("created_at", { ascending: false });
        const { data, error } = await (effectiveBranchId ? query.eq("branch_id", effectiveBranchId) : query);
        if (!active) return;
        if (error) setFeedback(error.message);
        else setOffers(data as DisplayOffer[]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [effectiveBranchId]);

  async function edit(offer: DisplayOffer) {
    if (!onEdit) return;
    setBusy(true);
    setFeedback("");
    try {
      const { data, error } = await supabase.from("display_offers").select("entries")
        .eq("id", offer.id).eq("status", "ready").eq("updated_at", offer.updated_at).single();
      if (error) throw error;
      setSelectedBranchId(offer.branch_id);
      onEdit({ branchId: offer.branch_id, offer, entries: data.entries });
    } catch {
      setFeedback("تعذر فتح العرض. حدّث القائمة وتأكد إنه ما زال متاح.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(offer: DisplayOffer) {
    if (!confirm(`تمسح «${offer.name}» وترجّع مكوناته للمخزون؟`)) return;
    setBusy(true);
    setFeedback("");
    try {
      const { error } = await supabase.rpc("remove_display_offer", { p_id: offer.id });
      if (error) setFeedback(error.message);
      else setOffers((rows) => rows.filter((row) => row.id !== offer.id));
    } finally {
      setBusy(false);
    }
  }

  async function sell(event: FormEvent) {
    event.preventDefault();
    if (!selection || busy) return;
    const offer = selection;
    setBusy(true);
    setFeedback("");
    try {
      const { data, error } = await supabase.rpc("sell_display_offer", {
        p_id: offer.id, p_customer: sale.customer.trim(), p_phone: sale.phone.trim(),
        p_address: sale.address.trim(), p_delivery: sale.delivery, p_method: sale.method,
        p_expected_price: offer.sale_price, p_updated_at: offer.updated_at,
      });
      if (error) {
        setFeedback(error.message);
      } else {
        setOffers((rows) => rows.filter((row) => row.id !== offer.id));
        setSelection(null);
        setFeedback(`تم البيع وتسجيل الطلب ${data.order_number}.`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div dir="rtl" className="space-y-5 p-4 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">{manage ? "العروض الجاهزة" : "بيع العروض الجاهزة"}</h1>
        {manage && onEdit && (
          <button type="button" disabled={busy} className="rounded-xl bg-emerald-700 px-5 py-3 font-bold text-white" onClick={() => {
            if (!effectiveBranchId) { setFeedback("اختار المحل من فوق قبل إضافة العرض."); return; }
            onEdit({ branchId: effectiveBranchId });
          }}>+ إضافة عرض</button>
        )}
      </header>

      {!selection && feedback && <p role="status" className="rounded-xl bg-gray-100 p-3">{feedback}</p>}

      {loading ? <p>جاري التحميل…</p> : offers.length === 0 ? <p>ما فيش عروض جاهزة حاليًا.</p> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {offers.map((offer) => (
            <article key={offer.id} className="min-w-0 overflow-hidden rounded-2xl border bg-white shadow-sm">
              {offer.photo && <img src={offer.photo} alt={offer.name} loading="lazy" className="aspect-[4/3] w-full bg-gray-100 object-cover" />}
              <div className="space-y-3 p-4">
                <div>
                  <h2 className="break-words text-lg font-black">{offer.name}</h2>
                  <p className="text-sm text-gray-600">{branches.find((branch) => branch.id === offer.branch_id)?.name || "فرع العرض"}</p>
                  {offer.notes && <p className="mt-1 break-words text-sm text-gray-600">{offer.notes}</p>}
                </div>
                <div className="flex items-baseline gap-2">
                  <strong className="text-xl text-emerald-800">{price(offer.sale_price)}</strong>
                  {Number(offer.sale_price) < Number(offer.normal_price) && <s className="text-sm text-gray-500">{price(offer.normal_price)}</s>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => { setSale(emptySale); setFeedback(""); setSelection(offer); }}
                    className="rounded-lg bg-emerald-700 px-4 py-2 font-bold text-white">بيع</button>
                  {manage && <>
                    {onEdit && <button type="button" disabled={busy} onClick={() => void edit(offer)} className="rounded-lg border px-4 py-2 font-bold">تعديل</button>}
                    <button type="button" disabled={busy} onClick={() => void remove(offer)} className="rounded-lg bg-red-50 px-4 py-2 font-bold text-red-700">مسح</button>
                  </>}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {manage && (
        <section className="rounded-xl border bg-white p-4">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setLegacy(legacy === "ready" ? null : "ready")} className="rounded-lg border px-3 py-2">الجاهزات قبل التحديث</button>
            <button type="button" onClick={() => setLegacy(legacy === "offers" ? null : "offers")} className="rounded-lg border px-3 py-2">العروض قبل التحديث</button>
          </div>
          {legacy === "ready" && <ReadyProducts />}
          {legacy === "offers" && <Offers />}
        </section>
      )}

      {selection && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={sell} className="max-h-[90vh] w-full max-w-md space-y-3 overflow-auto rounded-2xl bg-white p-5">
            <h2 className="text-xl font-black">بيع {selection.name}</h2>
            <p className="font-bold text-emerald-800">{price(selection.sale_price)} · {branches.find((branch) => branch.id === selection.branch_id)?.name}</p>
            <label className="block">اسم الزبون<input required maxLength={140} disabled={busy} value={sale.customer} onChange={(e) => setSale({ ...sale, customer: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="block">الهاتف<input type="tel" maxLength={45} disabled={busy} value={sale.phone} onChange={(e) => setSale({ ...sale, phone: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={sale.delivery} disabled={busy} onChange={(e) => setSale({ ...sale, delivery: e.target.checked })} /> يحتاج توصيل</label>
            {sale.delivery && <label className="block">مكان التوصيل<input required maxLength={350} disabled={busy} value={sale.address} onChange={(e) => setSale({ ...sale, address: e.target.value })} className="mt-1 w-full rounded-lg border p-2" /></label>}
            <label className="block">طريقة الدفع<select value={sale.method} disabled={busy} onChange={(e) => setSale({ ...sale, method: e.target.value })} className="mt-1 w-full rounded-lg border p-2">
              <option value="cash">كاش</option><option value="bank">بطاقة مصرفية</option><option value="transfer">تحويل</option>
            </select></label>
            <p className="text-sm text-gray-600">يتسجّل كامل سعر العرض كمبلغ مدفوع.</p>
            {feedback && <p role="alert" className="text-sm text-red-700">{feedback}</p>}
            <div className="flex gap-2">
              <button disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 font-bold text-white">{busy ? "جاري الحفظ…" : "تأكيد البيع"}</button>
              <button type="button" disabled={busy} onClick={() => { setSelection(null); setFeedback(""); }} className="rounded-lg border px-4 py-2">إلغاء</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
