import { isLongKind } from '@/model/grid'
import type { Tool } from '@/store/types'
import { colours, drawnBig, noteFill } from './colours'

/** A note tool as the timeline draws its notes: the circle, bigger for the big ones, and a short body behind a roll. Null is a pointer. */
export function NoteGlyph({ kind }: { kind: Tool }) {
  if (kind === null)
    return (
      <svg width={26} height={20} viewBox="-5 -2 26 20" aria-hidden>
        <path
          d="M4 2 L4 13 L6.9 10.3 L8.7 14.2 L10.4 13.4 L8.6 9.6 L12.3 9.3 Z"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  const r = drawnBig(kind) ? 7.5 : 5.5
  const long = isLongKind(kind)
  const x = long ? r + 2 : 13
  const fill = noteFill(kind)
  const drumroll = kind === 5 || kind === 6
  return (
    <svg width={26} height={20} aria-hidden>
      {drumroll ? <rect x={x} y={10 - r * 0.7} width={24 - x} height={r * 1.4} rx={r * 0.7} fill={fill} stroke={colours.rim} strokeWidth={1.5} /> : null}
      {long && !drumroll ? <path d={`M${x + r} 10H23`} stroke={fill} strokeWidth={2} strokeLinecap="round" /> : null}
      {kind === 15 ? (
        <circle cx={x} cy={10} r={r} fill={fill} stroke={colours.adlibRim} strokeWidth={1.5} strokeDasharray="3 3" />
      ) : (
        <circle cx={x} cy={10} r={r} fill={fill} stroke={colours.rim} strokeWidth={1.5} />
      )}
      {kind === 12 ? <path d={`M${x - 2.5} 7.5l5 5m0-5l-5 5`} stroke={colours.don} strokeWidth={2} /> : null}
      {kind === 9 ? <circle cx={x} cy={10} r={r * 0.55} fill="none" stroke={colours.rim} strokeWidth={1.5} /> : null}
    </svg>
  )
}
