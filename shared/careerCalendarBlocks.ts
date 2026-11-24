import { z } from "zod";
import { callTimeCandidates, shiftCallDate, validCallTimezone, zonedCallInput } from "./careerCallTime";

export const calendarBlockRepeats = {
  none: "Does not repeat",
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Every week",
  biweekly: "Every two weeks",
  monthly: "Every month",
} as const;
export const calendarBlockWeekdays = [
  [1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"],
  [5, "Friday"], [6, "Saturday"], [0, "Sunday"],
] as const;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(date => {
  const stamp = Date.parse(date);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date;
}, "Choose a valid date.");

export const calendarBlockSchema = z.object({
  id: z.string().uuid(),
  profileId: z.string().uuid(),
  title: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime({ offset: true }),
  duration: z.number().int().min(5).max(1440),
  timezone: z.string().max(100).refine(validCallTimezone),
  repeat: z.enum(["none", "daily", "weekdays", "weekly", "biweekly", "monthly"]).default("none"),
  repeatDays: z.array(z.number().int().min(0).max(6)).min(1).max(7)
    .refine(days => new Set(days).size === days.length, "Choose each weekday only once.").optional(),
  until: dateSchema.optional(),
}).refine(block => block.repeat === "none" || !block.until || !validCallTimezone(block.timezone) || !Number.isFinite(Date.parse(block.startsAt)) ||
  block.until >= zonedCallInput(block.startsAt, block.timezone).slice(0, 10),
{ path: ["until"], message: "The repeat end date must be on or after the start date." });

export type CalendarBlock = z.infer<typeof calendarBlockSchema>;
export type CalendarBlockOccurrence = { id: string; block: CalendarBlock; start: number; end: number };
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / 86400000;
export const calendarBlockWeekday = (date: string) => new Date(date + "T00:00:00Z").getUTCDay();

function repeatsOn({ repeat, repeatDays }: CalendarBlock, first: string, day: string) {
  const offset = dayNumber(day) - dayNumber(first);
  if (repeat === "weekly" || repeat === "biweekly") {
    const firstWeekday = calendarBlockWeekday(first);
    const selected = repeatDays ?? [firstWeekday];
    return (repeat === "weekly" || Math.floor((offset + (firstWeekday + 6) % 7) / 7) % 2 === 0)
      && selected.includes(calendarBlockWeekday(day));
  }
  if (repeat === "monthly") return day.slice(8) === first.slice(8);
  if (repeat === "weekdays") return offset === 0 || [1, 2, 3, 4, 5].includes(new Date(day + "T00:00:00Z").getUTCDay());
  return true;
}

export function calendarBlockOccurrences(blocks: readonly CalendarBlock[], start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return [];
  const result: CalendarBlockOccurrence[] = [];
  for (const block of blocks) {
    const firstStart = Date.parse(block.startsAt), duration = block.duration * 60000;
    const append = (time: number) => {
      if (time < end && time + duration > start) result.push({ id: block.id + ":" + time, block, start: time, end: time + duration });
    };
    if (block.repeat === "none") { append(firstStart); continue; }
    if (firstStart >= end) continue;
    const wall = zonedCallInput(firstStart, block.timezone);
    const first = wall.slice(0, 10);
    const earliest = zonedCallInput(start - duration, block.timezone).slice(0, 10);
    const last = zonedCallInput(end, block.timezone).slice(0, 10);
    const finalDay = block.until && block.until < last ? block.until : last;
    for (let day = earliest > first ? earliest : first; day <= finalDay; day = shiftCallDate(day, 1)) {
      if (repeatsOn(block, first, day)) {
        if (day === first) append(firstStart);
        else {
          const [instant] = callTimeCandidates(day + wall.slice(10), block.timezone);
          if (instant) append(Date.parse(instant));
        }
      }
      if (day === finalDay) break;
    }
  }
  return result.sort((a, b) => a.start - b.start);
}

export function calendarBlockConflict(blocks: readonly CalendarBlock[], profileId: string, startsAt: string, duration: number) {
  const start = Date.parse(startsAt);
  return calendarBlockOccurrences(blocks.filter(block => block.profileId === profileId), start, start + duration * 60000)[0];
}
