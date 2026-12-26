/** How long something took, in the largest unit that says it: `40 min`, `5 h`, `3.5 days`, `23 days`, `4 months`. */
export function duration(ms: number): string {
  const minutes = ms / 60_000;
  if (minutes < 1) return "under a minute";
  if (Math.round(minutes) < 60) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  if (Math.round(hours) < 48) return `${Math.round(hours)} h`;
  const days = hours / 24;
  if (Math.round(days) >= 120) return `${Math.round(days / 30.44)} months`;
  return `${days < 9.95 ? Math.round(days * 10) / 10 : Math.round(days)} days`;
}
