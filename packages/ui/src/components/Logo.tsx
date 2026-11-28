/** The slate mark: milestones on a rising path, the last one where you are. Same drawing as public/favicon.svg. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#2453c9" />
      <path d="M9 23 23 9" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="9" cy="23" r="3.25" fill="#fff" />
      <circle cx="16" cy="16" r="3.25" fill="#fff" />
      <circle cx="23" cy="9" r="3.25" fill="#2453c9" stroke="#ee8420" strokeWidth="2.5" />
    </svg>
  );
}
