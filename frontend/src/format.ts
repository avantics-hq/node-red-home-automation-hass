// Units, times and durations, worded per the UX guide (R13).

/** Text made safe to put inside HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** "30 min", "1 h", "1 h 30". */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest}`;
}

/** A reading to one decimal, or "—" when unknown. */
export function formatReading(celsius: number | null): string {
  return celsius === null ? "—" : `${celsius.toFixed(1)} °C`;
}

/** A clock time in the user's language, 24-hour where that language uses it. */
export function clockFormatter(language: string): (date: Date) => string {
  const format = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" });
  return (date) => format.format(date);
}

/** "just now", "4 min ago", "2 h ago", "3 d ago". */
export function formatAge(then: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
}

/** Split a temperature into its whole and tenths parts for the big readout. */
export function splitTemperature(celsius: number): { whole: string; tenths: string } {
  const fixed = celsius.toFixed(1);
  const [whole = fixed, tenths = "0"] = fixed.split(".");
  return { whole, tenths };
}
