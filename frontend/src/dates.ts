/** Days as they are stored: 2026-12-24. That also sorts and compares well. */

export function toDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Noon, so that summer time cannot make it another day. */
const toDate = (day: string) => new Date(`${day}T12:00:00`);

export const today = () => toDay(new Date());

export function addDays(day: string, count: number): string {
  const date = toDate(day);
  date.setDate(date.getDate() + count);
  return toDay(date);
}

export const mondayOf = (day: string) => addDays(day, -((toDate(day).getDay() + 6) % 7));

export const daysBetween = (from: string, to: string) =>
  Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);

const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  toDate(day).toLocaleDateString("nl-NL", options);

export const shortDay = (day: string) =>
  format(day, { weekday: "short", day: "numeric", month: "short" });

/** With the year, for what can be long ago. */
export const fullDay = (day: string) =>
  format(day, { day: "numeric", month: "long", year: "numeric" });

export function longDay(day: string): string {
  const text = format(day, { weekday: "long", day: "numeric", month: "long" });
  const distance = daysBetween(today(), day);
  const near = distance === 0 ? "Vandaag" : distance === 1 ? "Morgen" : null;
  return near ? `${near}, ${text}` : text.charAt(0).toUpperCase() + text.slice(1);
}

export const weekTitle = (monday: string) =>
  `${format(monday, { day: "numeric", month: "short" })} – ${format(addDays(monday, 6), {
    day: "numeric",
    month: "short",
  })}`;
