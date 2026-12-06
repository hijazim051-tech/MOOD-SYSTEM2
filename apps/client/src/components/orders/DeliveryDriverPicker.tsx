import { useEffect, useRef, useState } from "react";
import { useBranch } from "../../context/BranchContext";
import { addDeliveryDriver, getActiveDeliveryDrivers, type DeliveryDriver } from "../../lib/deliveryDrivers";

const emptyForm = { name: "", phone: "", company: "" };
const field = "w-full rounded-xl border bg-white p-2";

export default function DeliveryDriverPicker({
  branchId, name, onSelect, disabled = false,
}: {
  branchId: string | null;
  name: string;
  onSelect: (driver: DeliveryDriver | null) => void;
  disabled?: boolean;
}) {
  const { branches } = useBranch();
  const includeLegacy = branches.some((branch) => branch.id === branchId && branch.code === "MAIN");
  const [directory, setDirectory] = useState<{ branchId: string; rows: DeliveryDriver[] }>();
  const [form, setForm] = useState<typeof emptyForm>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const currentBranch = useRef(branchId);
  const selectDriver = useRef(onSelect);
  currentBranch.current = branchId;
  selectDriver.current = onSelect;

  useEffect(() => {
    if (!branchId) return;
    currentBranch.current = branchId;
    let active = true;
    void getActiveDeliveryDrivers(branchId, includeLegacy).then(
      (rows) => { if (active) setDirectory({ branchId, rows }); },
      (failure) => {
        if (!active) return;
        setDirectory({ branchId, rows: [] });
        setError(failure.message || "تعذر تحميل المندوبين.");
      },
    );
    return () => { active = false; currentBranch.current = null; };
  }, [branchId, includeLegacy]);

  async function add() {
    if (!branchId || !form || saving || disabled) return;
    setSaving(true);
    setError("");
    try {
      const driver = await addDeliveryDriver(branchId, form);
      if (currentBranch.current !== branchId) return;
      setDirectory((current) => ({ branchId, rows: [...(current?.branchId === branchId ? current.rows : []), driver] }));
      selectDriver.current(driver);
      setForm(undefined);
    } catch (failure) {
      if (currentBranch.current === branchId) setError(failure instanceof Error ? failure.message : "تعذر حفظ المندوب.");
    } finally {
      setSaving(false);
    }
  }

  if (!branchId) return <p className="text-sm text-amber-800">حدد محل الطلب لعرض المندوبين.</p>;
  const rows = directory?.branchId === branchId ? directory.rows : [];
  const selected = rows.find((driver) => driver.name === name);
  return (
    <div className="space-y-3 rounded-xl border bg-gray-50 p-3">
      <label className="block">
        <span className="mb-1 block text-sm font-bold">مندوب التوصيل</span>
        <select className={field} disabled={disabled || saving} value={selected?.id ?? (name ? "previous" : "")}
          onChange={(event) => onSelect(rows.find((driver) => driver.id === event.target.value) ?? null)}>
          <option value="">{directory?.branchId === branchId ? "اختر مندوبًا" : "جاري تحميل المندوبين…"}</option>
          {name && !selected && <option value="previous" disabled>{name}</option>}
          {rows.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}{driver.phone ? ` · ${driver.phone}` : ""}</option>)}
        </select>
      </label>
      {form ? (
        <div className="grid gap-2">
          <input className={field} aria-label="اسم المندوب" placeholder="اسم المندوب *" value={form.name} disabled={saving} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className={field} aria-label="هاتف المندوب" placeholder="رقم الهاتف" type="tel" value={form.phone} disabled={saving} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <input className={field} aria-label="شركة التوصيل" placeholder="شركة التوصيل (اختياري)" value={form.company} disabled={saving} onChange={(e) => setForm({ ...form, company: e.target.value })} />
          <div className="flex gap-2">
            <button type="button" disabled={disabled || saving || !form.name.trim()} className="rounded-lg bg-emerald-700 px-3 py-2 text-white disabled:opacity-50" onClick={() => void add()}>{saving ? "جاري الحفظ…" : "حفظ واختيار المندوب"}</button>
            <button type="button" disabled={saving} className="rounded-lg border px-3 py-2" onClick={() => setForm(undefined)}>إلغاء</button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={disabled || saving} className="rounded-lg border px-3 py-2 font-bold" onClick={() => { setForm(emptyForm); setError(""); }}>إضافة مندوب جديد</button>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
