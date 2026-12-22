import type { BranchRoute, NoteKind } from '@/model/types'
import type { T } from '@/i18n'

/** At most `digits` decimals, without trailing zeros. */
export const short = (value: number, digits = 3) => String(Number(value.toFixed(digits)))

const ROUTE_NAMES = ['RouteNormal', 'RouteExpert', 'RouteMaster'] as const
export const routeName = (t: T, route: BranchRoute) => t(ROUTE_NAMES[route])

const NOTE_NAMES: Record<NoteKind, string> = {
  0: '',
  1: 'Don',
  2: 'Ka',
  3: 'BigDon',
  4: 'BigKa',
  5: 'Roll',
  6: 'BigRoll',
  7: 'Balloon',
  9: 'Kusudama',
  12: 'Mine',
  15: 'AdLib',
  16: 'Kadon',
}
export const toolName = (t: T, kind: NoteKind | null) => (kind === null ? t('ToolSelect') : t('Note' + NOTE_NAMES[kind]))
export const toolTip = (t: T, kind: NoteKind | null, long: boolean) => {
  if (kind === null) return t('ToolSelectTip')
  const tip = t('Tip' + NOTE_NAMES[kind])
  return long ? t('TipDrag', tip) : tip
}
