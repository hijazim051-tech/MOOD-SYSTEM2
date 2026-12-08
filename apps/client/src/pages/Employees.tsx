import { useEffect, useMemo, useState } from "react";
import EmployeePayroll from "../components/EmployeePayroll";
import UserDialog from "../components/users/UserDialog";
import { useBranch } from "../context/BranchContext";
import { supabase } from "../lib/supabase";
import { getUsers } from "../lib/users";

type EmployeeDetails = {
  user_id: string;
  job_title: string;
  monthly_salary: number;
  phone: string;
  address: string;
  hire_date: string | null;
  notes: string;
};

type Employee = {
  id: string;
  name: string;
  email: string | null;
  username: string | null;
  role: string;
  branch: string;
  active: boolean;
  withdrawals: number;
  absences: number;
  details?: EmployeeDetails;
};

export default function Employees({ userRole }: { userRole: string }) {
  const { effectiveBranchId } = useBranch();
  const canManage = ["owner", "admin"].includes(userRole);
  const [rows, setRows] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [errorText, setErrorText] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorText("");
    void (async () => {
      try {
        const allUsers = await getUsers();
        const users = allUsers.filter((user) => !effectiveBranchId || user.branch_id === effectiveBranchId);
        const ids = users.map((user) => user.id);
        if (!ids.length) {
          if (active) setRows([]);
          return;
        }

        const [withdrawals, absences, records] = await Promise.all([
          supabase.from("employee_withdrawals").select("user_id,amount,status").in("user_id", ids),
          supabase.from("employee_absences").select("user_id,status").in("user_id", ids),
          canManage ? supabase.from("employee_records").select("*").in("user_id", ids) : Promise.resolve({ data: [], error: null }),
        ]);
        if (!active) return;
        const withdrawalsByUser = new Map<string, number>();
        const absencesByUser = new Map<string, number>();
        for (const row of withdrawals.data || []) {
          if (!row.status || row.status === "approved") {
            withdrawalsByUser.set(row.user_id, (withdrawalsByUser.get(row.user_id) || 0) + Number(row.amount || 0));
          }
        }
        for (const row of absences.data || []) {
          if (row.status === "absent") absencesByUser.set(row.user_id, (absencesByUser.get(row.user_id) || 0) + 1);
        }
        const detailsByUser = new Map<string, EmployeeDetails>((records.data || []).map((row) => [row.user_id, row]));
        setRows(users.map((user) => ({
          id: user.id,
          name: user.full_name || user.username || user.email || "موظف",
          email: user.email,
          username: user.username,
          role: user.roles?.name || "employee",
          branch: user.branches?.name || "غير محدد",
          active: user.is_active,
          withdrawals: withdrawalsByUser.get(user.id) || 0,
          absences: absencesByUser.get(user.id) || 0,
          details: detailsByUser.get(user.id),
        })));
        const failure = withdrawals.error || absences.error || records.error;
        if (failure) setErrorText(`تعذر تحميل بعض بيانات الموظفين. ${failure.message}`);
      } catch (error) {
        if (active) {
          setRows([]);
          setErrorText(error instanceof Error ? error.message : "تعذر تحميل الموظفين");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [canManage, effectiveBranchId, revision]);

  const filtered = useMemo(() => rows.filter((employee) =>
    [employee.name, employee.role, employee.branch, employee.details?.job_title, employee.details?.phone]
      .join(" ").toLowerCase().includes(search.trim().toLowerCase())), [rows, search]);
  const total = rows.reduce((sum, employee) => sum + employee.withdrawals, 0);

  const selected = rows.find(row => row.id === selectedId);
  if (selected && !loading) return (
    <main dir="rtl" className="min-w-0 space-y-5 p-3 sm:p-6 lg:p-8">
      <button type="button" className="rounded-xl border bg-white px-4 py-2 font-bold" onClick={() => setSelectedId("")}>
        رجوع للموظفين
      </button>
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-6">
        <h1 className="text-2xl font-black">{selected.name}</h1>
        <p className="text-gray-600">{selected.details?.job_title || selected.role} · {selected.branch} · {selected.active ? "نشط" : "موقوف"}</p>
        {canManage && <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            ["المرتب الشهري", selected.details ? `${Number(selected.details.monthly_salary).toFixed(2)} د.ل` : "غير محدد"],
            ["اسم المستخدم",selected.username],["البريد",selected.email],["الهاتف",selected.details?.phone],
            ["العنوان",selected.details?.address],["تاريخ المباشرة",selected.details?.hire_date],["ملاحظات",selected.details?.notes],
          ].map(([label,value]) => <div key={label} className="rounded-xl bg-slate-50 p-2">
            <dt className="text-sm text-gray-600">{label}</dt><dd className="break-words font-bold">{value || "—"}</dd>
          </div>)}
        </dl>}
      </section>
      {canManage && <EmployeePayroll key={selected.id} employeeId={selected.id} />}
    </main>
  );

  return (
    <div dir="rtl" className="space-y-5 p-3 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-black sm:text-3xl">الموظفون</h1>
        {canManage && <button type="button" onClick={() => setAddOpen(true)} className="rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white">إضافة موظف</button>}
      </header>
      {errorText && (
        <div role="alert" className="rounded-2xl bg-red-50 p-4 text-red-700">
          {errorText}
          <button type="button" onClick={() => setRevision((value) => value + 1)} className="mr-3 rounded-lg bg-red-700 px-3 py-1 text-white">إعادة المحاولة</button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card title="الموظفون" value={rows.length} />
        <Card title="النشطون" value={rows.filter((employee) => employee.active).length} />
        <Card title="الغياب المسجل" value={rows.reduce((sum, employee) => sum + employee.absences, 0)} />
        <Card title="إجمالي المسحوبات" value={`${total.toFixed(2)} د.ل`} />
      </div>
      <input className="w-full rounded-xl border bg-white p-3" aria-label="بحث في الموظفين" placeholder="بحث بالاسم أو الوظيفة أو المحل" value={search} onChange={(event) => setSearch(event.target.value)} />
      {loading ? <p className="p-8 text-center">جاري التحميل…</p> : (
        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {!filtered.length && <p className="p-4 text-gray-600">لا يوجد موظفون مطابقون.</p>}
          {filtered.map((employee) => (
            <article key={employee.id} className="rounded-2xl bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-black">
                    <button type="button" className="text-right underline decoration-emerald-500"
                      onClick={() => { setSelectedId(employee.id); window.scrollTo(0,0); }}>{employee.name}</button>
                  </h2>
                  <p className="text-sm text-gray-600">{employee.details?.job_title || employee.role} · {employee.branch}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${employee.active ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>{employee.active ? "نشط" : "موقوف"}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-red-50 p-3">الغياب <strong>{employee.absences} يوم</strong></div>
                <div className="rounded-xl bg-amber-50 p-3">المسحوبات <strong>{employee.withdrawals.toFixed(2)} د.ل</strong></div>
              </div>
            </article>
          ))}
        </section>
      )}
      {canManage && addOpen && (
        <UserDialog open employeeMode defaultBranchId={effectiveBranchId}
          onClose={() => setAddOpen(false)} onSaved={() => setRevision((value) => value + 1)} />
      )}
    </div>
  );
}

function Card({ title, value }: { title: string; value: string | number }) {
  return <div className="rounded-2xl bg-white p-4 shadow-sm"><p className="text-sm text-gray-500">{title}</p><p className="mt-2 text-xl font-black text-emerald-700">{value}</p></div>;
}
