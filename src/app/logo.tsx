/** The app's mark: a don with a ka behind it, as the timeline draws its notes. */
export function Logo({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg width={size * 1.5} height={size} viewBox="0 0 48 32" aria-hidden="true" className={className}>
      <circle cx="33" cy="16" r="13.5" className="fill-text" />
      <circle cx="33" cy="16" r="10.5" className="fill-ka" />
      <circle cx="15" cy="16" r="13.5" className="fill-text" />
      <circle cx="15" cy="16" r="10.5" className="fill-accent" />
    </svg>
  )
}
