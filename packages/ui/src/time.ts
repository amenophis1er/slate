const pad = (n: number) => String(n).padStart(2, "0");

/** Local date as YYYY-MM-DD; with `withTime`, today's stamps show HH:MM instead. */
export function stamp(iso: string, withTime: boolean): string {
  const d = new Date(iso);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = new Date().toDateString() === d.toDateString();
  if (!withTime) return date;
  return today ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}
