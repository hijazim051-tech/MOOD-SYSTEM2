import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { useBranch } from "../context/BranchContext";
import ShiftCashClosing from "../components/ShiftCashClosing";
import { closingRange, closingToday, orderPaymentSplit, shiftNames, tripoliTimezone, type ClosingPeriod } from "../lib/closingShifts";

type OrderRow = Record<string, any>;
type ReturnRow = Record<string, any>;
type ExpenseRow = Record<string, any>;
const EMPTY_ROWS: OrderRow[] = [];

function amount(value: unknown) {
  return Number(value || 0);
}

function money(value: unknown) {
  return `${amount(value).toFixed(2)} د.ل`;
}

async function allRows<T>(query: (from: number, to: number) => PromiseLike<{
  data: T[] | null; error: { message: string } | null;
}>) {
  const rows: T[] = [];
  const pageSize = 500;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await query(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

function methodName(value: string) {
  const labels: Record<string, string> = {
    cash: "كاش",
    bank: "مصرف",
    card: "مصرف",
    transfer: "تحويل",
    balance: "رصيد",
    credit: "رصيد",
    deposit: "عربون",
    none: "بدون رد",
    exchange: "استبدال",
  };
  return labels[value] || value || "غير محدد";
}

export default function DailyClosing() {
  const { branches, canViewAllBranches, effectiveBranchId, selectedBranch, setSelectedBranchId } = useBranch();
  const [date, setDate] = useState(closingToday);
  const [period, setPeriod] = useState<ClosingPeriod>("all");
  const [report, setReport] = useState<{
    key: string; orders: OrderRow[]; returns: ReturnRow[]; expenses: ExpenseRow[];
  }>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const reportKey = JSON.stringify([date, period, effectiveBranchId, selectedBranch?.code, revision]);
  const activeReport = report?.key === reportKey ? report : undefined;
  const orders = activeReport?.orders ?? EMPTY_ROWS;
  const returns = activeReport?.returns ?? EMPTY_ROWS;
  const expenses = activeReport?.expenses ?? EMPTY_ROWS;

  useEffect(() => {
    let active = true;
    setError("");
    void (async () => {
      try {
        const { start, end } = closingRange(date, period);
        const [orders, returns, expenses] = await Promise.all([
          allRows<OrderRow>((from, to) => supabase.from("orders")
            .select("id,branch_id,created_at,order_number,customer_name,status,total,paid_amount,remaining_amount,cash_amount,bank_amount,transfer_amount,balance_amount,deposit_method,deposit_amount")
            .gte("created_at", start).lt("created_at", end)
            .order("created_at", { ascending: false }).order("id").range(from, to)),
          allRows<ReturnRow>((from, to) => supabase.from("order_returns").select("*")
            .gte("created_at", start).lt("created_at", end)
            .order("created_at", { ascending: false }).order("id").range(from, to)),
          allRows<ExpenseRow>((from, to) => {
            let query = supabase.from("expenses").select("*").eq("expense_date", date);
            if (period !== "all") query = query.gte("created_at", start).lt("created_at", end);
            return query.order("created_at", { ascending: false }).order("id").range(from, to);
          }),
        ]);

        const belongsToBranch = (row: { branch_id?: string | null }) => !effectiveBranchId ||
          row.branch_id === effectiveBranchId || (selectedBranch?.code === "MAIN" && !row.branch_id);
        if (active) {
          setReport({
            key: reportKey,
            orders: orders.filter(belongsToBranch),
            returns: returns.filter(belongsToBranch),
            expenses: expenses.filter(belongsToBranch),
          });
        }
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : "تعذر تحميل تقرير الإقفال.");
      }
    })();
    return () => { active = false; };
  }, [date, period, effectiveBranchId, selectedBranch?.code, reportKey]);

  const branchNames = new Map(branches.map((branch) => [branch.id, branch.name]));
  const mainBranch = branches.find((branch) => branch.code === "MAIN");
  const branchTotals = new Map<string, { total: number; cash: number; bank: number; count: number }>();
  for (const order of orders) {
    if (order.status === "cancelled") continue;
    const branchName = branchNames.get(order.branch_id || mainBranch?.id) || "غير محدد";
    const current = branchTotals.get(branchName) || { total: 0, cash: 0, bank: 0, count: 0 };
    const payment = orderPaymentSplit(order);
    branchTotals.set(branchName, {
      total: current.total + amount(order.total),
      cash: current.cash + payment.cash,
      bank: current.bank + payment.bank,
      count: current.count + 1,
    });
  }
  for (const branch of branches) {
    if ((!effectiveBranchId || branch.id === effectiveBranchId) && !branchTotals.has(branch.name)) {
      branchTotals.set(branch.name, { total: 0, cash: 0, bank: 0, count: 0 });
    }
  }
  const periodLabel = period === "all" ? "اليوم الكامل" : `الوردية ${shiftNames[period]}`;

  const totals = useMemo(() => {
    const activeOrders = orders.filter(
      (order) => !["cancelled"].includes(String(order.status || ""))
    );

    const sales = activeOrders.reduce((sum, order) => sum + amount(order.total), 0);
    const paid = activeOrders.reduce(
      (sum, order) => sum + amount(order.paid_amount),
      0
    );
    const remaining = activeOrders.reduce(
      (sum, order) => sum + amount(order.remaining_amount),
      0
    );

    const cashIn = activeOrders.reduce(
      (sum, order) => sum + orderPaymentSplit(order).cash,
      0
    );
    const bankIn = activeOrders.reduce(
      (sum, order) =>
        sum + orderPaymentSplit(order).bank,
      0
    );
    const balanceIn = activeOrders.reduce(
      (sum, order) => sum + amount(order.balance_amount),
      0
    );

    const refundBy = (method: string[]) =>
      returns
        .filter((item) => method.includes(String(item.refund_method || "")))
        .reduce((sum, item) => sum + amount(item.refund_amount), 0);

    const cashRefund = refundBy(["cash"]);
    const bankRefund = refundBy(["bank", "card", "bank_transfer", "transfer"]);
    const balanceRefund = refundBy(["balance", "credit"]);
    const totalRefunds = returns.reduce(
      (sum, item) => sum + amount(item.refund_amount),
      0
    );
    const returnedValue = returns.reduce(
      (sum, item) => sum + amount(item.return_value),
      0
    );

    const expenseBy = (method: string[]) =>
      expenses
        .filter((item) => method.includes(String(item.payment_method || "")))
        .reduce(
          (sum, item) =>
            sum + amount(item.paid_amount ?? item.amount ?? item.total_amount),
          0
        );

    const cashExpenses = expenseBy(["cash"]);
    const bankExpenses = expenseBy(["bank", "card", "bank_transfer", "transfer"]);
    const balanceExpenses = expenseBy(["balance", "credit"]);
    const totalExpenses = expenses.reduce(
      (sum, item) =>
        sum + amount(item.paid_amount ?? item.amount ?? item.total_amount),
      0
    );

    return {
      sales,
      paid,
      remaining,
      cashIn,
      bankIn,
      balanceIn,
      cashRefund,
      bankRefund,
      balanceRefund,
      totalRefunds,
      returnedValue,
      cashExpenses,
      bankExpenses,
      balanceExpenses,
      totalExpenses,
      netCash: cashIn - cashRefund - cashExpenses,
      netBank: bankIn - bankRefund - bankExpenses,
      netBalance: balanceIn - balanceRefund - balanceExpenses,
      netDay: paid - totalRefunds - totalExpenses,
      delivered: activeOrders.filter((item) => item.status === "delivered").length,
      packaging: activeOrders.filter((item) => item.status === "packaging").length,
      ready: activeOrders.filter((item) => item.status === "ready").length,
      delivery: activeOrders.filter((item) => item.status === "out_for_delivery")
        .length,
    };
  }, [orders, returns, expenses]);

  function printReport() {
    window.print();
  }

  return (
    <div dir="rtl" className="space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black">إقفال الورديات</h1>
          <p className="mt-2 text-gray-600">{date} · {periodLabel} · {selectedBranch?.name || "كل المحلات"}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2 print:hidden">
          <label className="grid gap-1 text-sm font-bold">التاريخ
            <input type="date" value={date} onChange={(event) => { if (event.target.value) setDate(event.target.value); }} className="rounded-xl border bg-white p-3" />
          </label>
          {canViewAllBranches && (
            <label className="grid gap-1 text-sm font-bold">المحل
              <select value={effectiveBranchId || "all"} onChange={(event) => setSelectedBranchId(event.target.value)} className="rounded-xl border bg-white p-3">
                <option value="all">كل المحلات</option>
                {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
            </label>
          )}
          <button type="button" onClick={() => setRevision((value) => value + 1)} className="rounded-xl border bg-white px-4 py-3">تحديث المبيعات</button>
          <button type="button" onClick={printReport} disabled={!activeReport} className="rounded-xl bg-gray-900 px-5 py-3 font-bold text-white disabled:opacity-50">طباعة / PDF</button>
        </div>
      </header>
      <nav className="flex flex-wrap items-center gap-2 print:hidden" aria-label="الوردية">
        {(["all", "morning", "evening"] as const).map((choice) => (
          <button key={choice} type="button" aria-pressed={period === choice} onClick={() => setPeriod(choice)}
            className="rounded-xl border bg-white px-4 py-2 font-bold aria-pressed:bg-emerald-100">
            {choice === "all" ? "اليوم الكامل" : shiftNames[choice]}
          </button>
        ))}
        <span className="text-sm text-gray-600">الوردية الليلية تبدأ 15:00 بتوقيت ليبيا</span>
      </nav>

      <ShiftCashClosing date={date} period={period} />
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}
      {!error && !activeReport && <p role="status" className="p-3">جاري تحميل مبيعات الوردية…</p>}

      {activeReport && <>
        <section className="overflow-x-auto rounded-2xl bg-white p-5 shadow">
          <h2 className="mb-3 text-xl font-black">مبيعات المحلات · {periodLabel}</h2>
          <table className="w-full min-w-[520px] text-right">
            <thead className="bg-gray-50"><tr><Th>المحل</Th><Th>الطلبات</Th><Th>المبيعات</Th><Th>الكاش</Th><Th>المصرف والتحويل</Th></tr></thead>
            <tbody>
              {[...branchTotals].map(([shop, value]) => <tr key={shop} className="border-b">
                <Td>{shop}</Td><Td>{value.count}</Td><Td>{money(value.total)}</Td><Td>{money(value.cash)}</Td><Td>{money(value.bank)}</Td>
              </tr>)}
              {!branchTotals.size && <Empty colSpan={5} />}
            </tbody>
          </table>
        </section>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card label="إجمالي المبيعات" value={totals.sales} />
        <Card label="إجمالي المقبوض" value={totals.paid} />
        <Card label="المتبقي على الزبائن" value={totals.remaining} warning />
        <Card label="صافي الفترة" value={totals.netDay} strong />
      </section>

      <section className="rounded-2xl bg-white p-5 shadow">
        <h2 className="mb-4 text-2xl font-black">حركة الخزينة حسب وسيلة الدفع</h2>
        <div className="grid gap-4 md:grid-cols-3">
          <MoneyBox
            title="الكاش"
            incoming={totals.cashIn}
            refunds={totals.cashRefund}
            expenses={totals.cashExpenses}
            net={totals.netCash}
          />
          <MoneyBox
            title="المصرف والتحويل"
            incoming={totals.bankIn}
            refunds={totals.bankRefund}
            expenses={totals.bankExpenses}
            net={totals.netBank}
          />
          <MoneyBox
            title="الرصيد"
            incoming={totals.balanceIn}
            refunds={totals.balanceRefund}
            expenses={totals.balanceExpenses}
            net={totals.netBalance}
          />
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <SmallCard label="طلبات قيد التغليف" value={totals.packaging} />
        <SmallCard label="طلبات جاهزة" value={totals.ready} />
        <SmallCard label="خرجت للتوصيل" value={totals.delivery} />
        <SmallCard label="تم تسليمها" value={totals.delivered} />
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <div className="overflow-x-auto rounded-2xl bg-white p-5 shadow">
          <h2 className="mb-4 text-xl font-black">طلبات الفترة ({orders.length})</h2>
          <table className="w-full min-w-[700px] text-right">
            <thead className="bg-gray-50">
              <tr>
                <Th>الطلب</Th>
                <Th>المحل والوقت</Th>
                <Th>العميل</Th>
                <Th>الحالة</Th>
                <Th>الإجمالي</Th>
                <Th>كاش</Th>
                <Th>مصرف وتحويل</Th>
                <Th>المدفوع</Th>
                <Th>المتبقي</Th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => (
                <tr key={order.id} className="border-b">
                  <Td>#{order.order_number || order.id}</Td>
                  <Td>{branchNames.get(order.branch_id || mainBranch?.id) || "—"} · {new Date(order.created_at).toLocaleTimeString("ar-LY", { timeZone: tripoliTimezone, hour: "2-digit", minute: "2-digit" })}</Td>
                  <Td>{order.customer_name || "-"}</Td>
                  <Td>{order.status === "cancelled" ? "ملغي" : String(order.status || "-")}</Td>
                  <Td>{money(order.total)}</Td>
                  <Td>{money(orderPaymentSplit(order).cash)}</Td>
                  <Td>{money(orderPaymentSplit(order).bank)}</Td>
                  <Td>{money(order.paid_amount)}</Td>
                  <Td>{money(order.remaining_amount)}</Td>
                </tr>
              ))}
              {orders.length === 0 && <Empty colSpan={9} />}
            </tbody>
          </table>
        </div>

        <div className="overflow-x-auto rounded-2xl bg-white p-5 shadow">
          <h2 className="mb-4 text-xl font-black">
            مرتجعات الفترة ({returns.length}) · قيمة مرتجعة {money(totals.returnedValue)}
          </h2>
          <table className="w-full min-w-[650px] text-right">
            <thead className="bg-orange-50">
              <tr>
                <Th>الطلب</Th>
                <Th>النوع</Th>
                <Th>قيمة الجزء</Th>
                <Th>المبلغ المردود</Th>
                <Th>الطريقة</Th>
                <Th>السبب</Th>
              </tr>
            </thead>
            <tbody>
              {returns.map((item) => (
                <tr key={item.id} className="border-b">
                  <Td>#{item.order_number_snapshot || item.order_id}</Td>
                  <Td>{item.return_type === "full" ? "كامل" : "جزئي"}</Td>
                  <Td>{money(item.return_value)}</Td>
                  <Td>{money(item.refund_amount)}</Td>
                  <Td>{methodName(String(item.refund_method || ""))}</Td>
                  <Td>{item.reason || "-"}</Td>
                </tr>
              ))}
              {returns.length === 0 && <Empty colSpan={6} />}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-x-auto rounded-2xl bg-white p-5 shadow">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-black">مصروفات الفترة ({expenses.length})</h2>
          <div className="rounded-xl bg-red-50 px-4 py-2 font-black text-red-700">
            الإجمالي {money(totals.totalExpenses)}
          </div>
        </div>
        <table className="w-full min-w-[850px] text-right">
          <thead className="bg-red-50">
            <tr>
              <Th>الفئة</Th>
              <Th>القيمة</Th>
              <Th>المدفوع</Th>
              <Th>طريقة الدفع</Th>
              <Th>الموظف</Th>
              <Th>ملاحظات</Th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((item) => (
              <tr key={item.id} className="border-b">
                <Td>{item.category_name_snapshot || item.expense_type || "-"}</Td>
                <Td>{money(item.amount)}</Td>
                <Td>{money(item.paid_amount ?? item.amount)}</Td>
                <Td>{methodName(String(item.payment_method || ""))}</Td>
                <Td>{item.employee_name || "-"}</Td>
                <Td>{item.notes || "-"}</Td>
              </tr>
            ))}
            {expenses.length === 0 && <Empty colSpan={6} />}
          </tbody>
        </table>
      </section>
      </>}
    </div>
  );
}

function Card({
  label,
  value,
  warning = false,
  strong = false,
}: {
  label: string;
  value: number;
  warning?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl p-5 shadow ${
        strong ? "bg-emerald-700 text-white" : warning ? "bg-amber-50" : "bg-white"
      }`}
    >
      <p className={strong ? "text-emerald-100" : "text-gray-500"}>{label}</p>
      <p className="mt-2 text-3xl font-black">{money(value)}</p>
    </div>
  );
}

function MoneyBox({
  title,
  incoming,
  refunds,
  expenses,
  net,
}: {
  title: string;
  incoming: number;
  refunds: number;
  expenses: number;
  net: number;
}) {
  return (
    <div className="rounded-2xl border p-5">
      <h3 className="text-xl font-black">{title}</h3>
      <Row label="داخل" value={incoming} />
      <Row label="مرتجعات" value={-refunds} danger />
      <Row label="مصروفات" value={-expenses} danger />
      <div className="mt-3 border-t pt-3">
        <Row label="الصافي المتوقع" value={net} strong />
      </div>
    </div>
  );
}

function Row({
  label,
  value,
  danger = false,
  strong = false,
}: {
  label: string;
  value: number;
  danger?: boolean;
  strong?: boolean;
}) {
  return (
    <div className={`mt-3 flex justify-between ${strong ? "font-black" : ""}`}>
      <span>{label}</span>
      <span className={danger ? "text-red-700" : ""}>{money(value)}</span>
    </div>
  );
}

function SmallCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl bg-white p-4 text-center shadow">
      <p className="text-sm text-gray-500">{label}</p>
      <p className="mt-2 text-3xl font-black">{value}</p>
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th className="p-3">{children}</th>;
}

function Td({ children }: { children: React.ReactNode }) {
  return <td className="p-3">{children}</td>;
}

function Empty({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="p-8 text-center text-gray-500">
        لا توجد بيانات في هذه الفترة
      </td>
    </tr>
  );
}
