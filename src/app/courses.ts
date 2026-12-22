// The colours of the difficulties, by the course as the chart's reader names it.

const colours: Record<string, string> = { easy: 'bg-easy', normal: 'bg-normal', hard: 'bg-hard', oni: 'bg-oni', edit: 'bg-ura', ura: 'bg-ura' }

export const courseColour = (course: string) => colours[course.toLowerCase()] ?? 'bg-muted'

const order = Object.keys(colours)

/** From the easiest on, whatever order they are written in. */
export function byCourse<B extends { course: string }>(blocks: readonly B[]): B[] {
  const rank = ({ course }: B) => (order.indexOf(course.toLowerCase()) + 1 || order.length + 1)
  return [...blocks].sort((a, b) => rank(a) - rank(b))
}
