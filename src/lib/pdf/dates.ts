/** The numbered date formats Acrobat forms can ask for, by position. */
const NUMBERED = [
  "m/d", "m/d/yy", "mm/dd/yy", "mm/yy", "d-mmm", "d-mmm-yy", "dd-mmm-yy", "yy-mm-dd",
  "mmm-yy", "mmmm-yy", "mmm d, yyyy", "mmmm d, yyyy", "m/d/yy h:MM tt", "m/d/yy HH:MM",
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Reads the date format a form field declares in its scripts (for example "mm/dd/yyyy"), if it is a plain date. */
export function dateFormatOf(scripts: string[]): string | null {
  for (const js of scripts) {
    const named = /AFDate_(?:Format|Keystroke)Ex\(\s*["']([^"']+)["']/.exec(js);
    const numbered = /AFDate_(?:Format|Keystroke)\(\s*(\d+)/.exec(js);
    const format = named?.[1] ?? (numbered ? NUMBERED[Number(numbered[1])] : undefined);
    if (format && !/[hHMst]/.test(format)) return format;
  }
  return null;
}

/** Writes a date the way the form asks: d/dd/ddd/dddd for the day, m/mm/mmm/mmmm for the month, yy/yyyy for the year. */
export function formatDate(date: Date, format: string): string {
  const d = date.getDate();
  const m = date.getMonth();
  const y = String(date.getFullYear());
  const two = (n: number) => String(n).padStart(2, "0");
  return format.replace(/yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d/g, (t) => {
    switch (t) {
      case "yyyy": return y;
      case "yy": return y.slice(-2);
      case "mmmm": return MONTHS[m] ?? "";
      case "mmm": return (MONTHS[m] ?? "").slice(0, 3);
      case "mm": return two(m + 1);
      case "m": return String(m + 1);
      case "dddd": return DAYS[date.getDay()] ?? "";
      case "ddd": return (DAYS[date.getDay()] ?? "").slice(0, 3);
      case "dd": return two(d);
      default: return String(d);
    }
  });
}

/** Whether a field's name or description says it holds a date, for forms that don't declare a format. */
export function looksLikeDate(...labels: (string | undefined)[]): boolean {
  return labels.some((l) => !!l && /(^|[^a-z])(date|dated|dob|birthdate)([^a-z]|$)/i.test(l.split(".").pop() ?? ""));
}
