export interface ExpenseHistoryIdentity {
  id: number;
  submitted_by_user_id?: number | string;
  expense_date: string;
}

export const latestExpensePerPerson = <T extends ExpenseHistoryIdentity>(rows: T[]): T[] => {
  const latest = new Map<number, T>();
  for (const row of rows) {
    const personId = Number(row.submitted_by_user_id);
    if (!Number.isSafeInteger(personId) || personId <= 0) continue;
    const current = latest.get(personId);
    const day = String(row.expense_date).slice(0, 10);
    const currentDay = current ? String(current.expense_date).slice(0, 10) : "";
    if (!current || day > currentDay || (day === currentDay && Number(row.id) > Number(current.id))) latest.set(personId, row);
  }
  return [...latest.values()];
};

export const monthCalendarDays = (month: string): string[] => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return [];
  const [year, monthNumber] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const offset = new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay();
  return [...Array(offset).fill(""), ...Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`)];
};
