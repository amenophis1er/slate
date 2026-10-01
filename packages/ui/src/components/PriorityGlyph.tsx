const NAMES = ["None", "Low", "Medium", "High"];

/** ▲ in danger for high, muted for medium, nothing for low or none. */
export function PriorityGlyph({ priority }: { priority: number }) {
  if (priority < 2) return null;
  return (
    <span className={`pri ${priority === 3 ? "pri-high" : "pri-medium"}`} title={NAMES[priority]} aria-label={`${NAMES[priority]} priority`}>
      ▲
    </span>
  );
}

export const PRIORITY_NAMES = NAMES;
