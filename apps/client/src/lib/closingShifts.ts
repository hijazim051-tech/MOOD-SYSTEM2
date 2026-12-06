export type Shift = "morning" | "evening";
export type ClosingPeriod = Shift | "all";

export const shiftNames: Record<Shift, string> = { morning: "صباحية", evening: "ليلية" };
export const tripoliTimezone = "Africa/Tripoli";
const shiftChange = "15:00:00";

export function closingToday() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: tripoliTimezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (part: string) => parts.find((entry) => entry.type === part)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function closingRange(date: string, period: ClosingPeriod) {
  // Libya uses UTC+02:00. Include the handover time in the evening shift only.
  const midnight = new Date(`${date}T00:00:00+02:00`);
  const cutoff = new Date(`${date}T${shiftChange}+02:00`);
  const nextMidnight = new Date(midnight.getTime() + 24 * 60 * 60 * 1000);
  return {
    start: (period === "evening" ? cutoff : midnight).toISOString(),
    end: (period === "morning" ? cutoff : nextMidnight).toISOString(),
  };
}

export function orderPaymentSplit(order: {
  cash_amount?: unknown; bank_amount?: unknown; transfer_amount?: unknown;
  deposit_amount?: unknown; deposit_method?: unknown;
}) {
  const deposit = Number(order.deposit_amount || 0);
  const method = String(order.deposit_method || "").toLowerCase();
  const bankDeposit = ["bank", "bank_transfer", "transfer", "card"].includes(method);
  return {
    cash: Number(order.cash_amount || 0) + (!bankDeposit && !["balance", "credit"].includes(method) ? deposit : 0),
    bank: Number(order.bank_amount || 0) + Number(order.transfer_amount || 0) + (bankDeposit ? deposit : 0),
  };
}
