import type { CareerProfile, CareerApplication } from "./career";
import { normalizeProfileTimezone } from "./careerTimezones";
export const visibleLogHeaders = [
  "Num",
  "Date",
  "Job Title",
  "Company Name",
  "Application Link",
  "Job Description",
  "Resume Type",
  "Salary",
  "Apply Status",
  "Comment",
  "Resume Link",
  "Cover Letter",
  "Last Run",
  "Error",
  "Status",
];
export const displayDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}/${y}`;
};
export function profileToday(p: Pick<CareerProfile, "timezone">) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: normalizeProfileTimezone(p.timezone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
export function paymentPeriod(
  p: CareerProfile,
  apps: CareerApplication[],
  today = profileToday(p),
) {
  let start = p.payPeriodStart;
  if (!start) {
    const monday = new Date(today + "T12:00:00Z");
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    start = monday.toISOString().slice(0, 10);
  }
  const days = Array.from({ length: p.payPeriodWeeks * 7 }, (_, i) => {
    const d = new Date(start + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    return d;
  })
    .filter((d) => p.includeWeekends || ![0, 6].includes(d.getUTCDay()))
    .map((d) => {
      const date = d.toISOString().slice(0, 10),
        applied = apps.filter(
          (a) => a.date === date && a.status === "Applied" && !a.excluded,
        ).length,
        adjustment =
          p.paymentAdjustments.find((x) => x.date === date)?.count || 0;
      return { date, applied, adjustment };
    });
  const count = days.reduce((n, d) => n + d.applied + d.adjustment, 0);
  return { start, days, count, fee: Number((count * p.bidRate).toFixed(2)) };
}
export function countColor(count: number) {
  const colors = [
      [249, 203, 156],
      [230, 145, 56],
      [60, 181, 122],
    ],
    v = Math.max(0, Math.min(50, count)),
    a = colors[v <= 25 ? 0 : 1],
    b = colors[v <= 25 ? 1 : 2],
    t = (v <= 25 ? v : v - 25) / 25;
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(",")})`;
}
