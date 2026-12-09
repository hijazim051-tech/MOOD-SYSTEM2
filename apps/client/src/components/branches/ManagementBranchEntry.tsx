import { useEffect, useState, type ReactNode } from "react";
import { useBranch } from "../../context/BranchContext";
import { supabase } from "../../lib/supabase";

type Totals = { branch_id: string; cash: number; bank: number; packing: number; ready: number; low_stock: number };
const money = (amount: number) => `${amount.toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2})} د.ل`;

export default function ManagementBranchEntry({ enabled, onLogout, children }: { enabled: boolean; onLogout: () => void; children: ReactNode }) {
  const {branches,canViewAllBranches,userBranchId,loading,error,refreshBranches,setSelectedBranchId} = useBranch();
  const [entered,setEntered] = useState(false);
  const [stats,setStats] = useState<Totals[] | null>(null);
  const [statsError,setStatsError] = useState(false);

  useEffect(() => {
    if (!enabled || entered) return;
    let active = true;
    void supabase.rpc("get_management_branch_entry").then(({data,error:failure}) => {
      if (active) {
        setStats(data ?? []);
        setStatsError(Boolean(failure));
      }
    });
    return () => { active=false; };
  },[enabled,entered]);

  if (!enabled || entered) return children;
  const visible = branches.filter(branch => canViewAllBranches || branch.id === userBranchId);
  const options = visible.map(branch => ({id:branch.id,name:branch.name,logo:branch.logoUrl}));
  if (canViewAllBranches && options.length) options.push({id:"all",name:"جميع الفروع",logo:null});

  function enter(id: string) {
    setSelectedBranchId(id);
    setEntered(true);
  }

  return <main dir="rtl" className="min-h-screen bg-slate-100 px-4 py-8 sm:px-6 sm:py-12">
    <div className="mx-auto max-w-5xl">
      <header className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-black sm:text-3xl">اختار المحل</h1>
        <button type="button" onClick={onLogout} className="rounded-xl border bg-white px-4 py-2">تسجيل خروج</button>
      </header>
      {loading && <p>جاري تحميل المحلات…</p>}
      {!loading && (error || !options.length) && <div role="alert" className="space-y-3">
        <p>{error || "ما فيش محل متاح لحسابك."}</p>
        <button type="button" className="rounded-xl border bg-white px-4 py-2" onClick={() => void refreshBranches()}>إعادة المحاولة</button>
      </div>}
      {statsError && <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3">ملخص الخزينة والتنبيهات غير متاح توا. تقدر تختار المحل.</p>}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {options.map(option => {
          const rows = stats?.filter(row => option.id === "all" ? visible.some(branch => branch.id === row.branch_id) : row.branch_id === option.id);
          const sum = (key: Exclude<keyof Totals,"branch_id">) => rows?.reduce((total,row) => total+Number(row[key] || 0),0) ?? 0;
          return <button type="button" key={option.id} onClick={() => enter(option.id)}
            className="space-y-3 rounded-2xl border bg-white p-5 text-right shadow-sm hover:border-emerald-600 focus-visible:outline-emerald-700">
            <span className="flex items-center gap-3">
              {option.logo && <img src={option.logo} alt="" className="h-12 w-12 rounded-xl object-contain" />}
              <strong className="text-xl">{option.name}</strong>
            </span>
            {rows?.length ? <>
              <span className="block rounded-xl bg-emerald-50 p-3 font-bold">داخل الخزينة {money(sum("cash")+sum("bank"))}
                <small className="mt-1 block font-normal">كاش {money(sum("cash"))} · مصرف {money(sum("bank"))}</small>
              </span>
              <span className="block text-sm text-gray-700">{sum("packing")} قيد التغليف · {sum("ready")} جاهز · {sum("low_stock")} تنبيه مخزون</span>
            </> : !stats && <span className="block text-sm text-gray-600">جاري تحميل الملخص…</span>}
          </button>;
        })}
      </section>
    </div>
  </main>;
}
