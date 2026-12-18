export const frequencies = ["Daily", "Weekly", "Monthly", "Quarterly"] as const;
export const windows = [
  "Today",
  "This week",
  "Last week",
  "This month",
  "Last month",
  "This quarter",
  "Date range",
] as const;
export type Frequency = (typeof frequencies)[number];
export type ReportWindow = (typeof windows)[number];
export interface ReportPeriod {
  frequency: Frequency;
  from: string;
  to: string;
}

export const defaultWindows: Record<Frequency, ReportWindow> = {
  Daily: "Today",
  Weekly: "This week",
  Monthly: "This month",
  Quarterly: "This quarter",
};

// Africa/Lagos has a fixed UTC+1 offset. Use UTC calendar arithmetic on the
// shifted day so the browser and server agree even across local DST changes.
const hour = 3_600_000;
const day = 24 * hour;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function reportDates(window: Exclude<ReportWindow, "Date range">, now = new Date()) {
  const date = new Date(now.getTime() + hour);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const today = Date.UTC(year, month, date.getUTCDate());
  if (window === "Today") return { from: iso(today), to: iso(today) };
  if (window === "This week" || window === "Last week") {
    const monday = today - (((date.getUTCDay() + 6) % 7) + (window === "Last week" ? 7 : 0)) * day;
    return { from: iso(monday), to: iso(monday + 6 * day) };
  }
  const start = window === "This quarter" ? month - (month % 3) : month - Number(window === "Last month");
  return {
    from: iso(Date.UTC(year, start, 1)),
    to: iso(Date.UTC(year, start + (window === "This quarter" ? 3 : 1), 0)),
  };
}

export function periodError({ from, to }: Pick<ReportPeriod, "from" | "to">, now = new Date()) {
  for (const value of [from, to]) {
    const time = Date.parse(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(time) || iso(time) !== value)
      return "Choose two valid dates.";
  }
  if (from > to) return "The end date must be on or after the start date.";
  if (from > reportDates("Today", now).from) return "The reporting period cannot start in the future.";
  return null;
}

export function reportBounds({ from, to }: ReportPeriod) {
  return { start: new Date(Date.parse(from) - hour), until: new Date(Date.parse(to) - hour + day) };
}

export function periodLabel({ from, to }: Pick<ReportPeriod, "from" | "to">) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return fmt.format(Date.parse(from)) + (from === to ? "" : " – " + fmt.format(Date.parse(to)));
}
