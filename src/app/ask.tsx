import { useState } from 'react'
import { t, useT } from '@/i18n'
import { Button, cn, Dialog } from '@/ui'
import { ask } from './state'

/** What went wrong, in words a person can use. */
export function reason(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return t('StorageFull')
  return error instanceof Error && error.message ? error.message : String(error)
}

type Asked<V> = { title: string; text: string; onAnswer: (value: V) => void }

export function Notice({ title, text, onAnswer }: Asked<void>) {
  const t = useT()
  return (
    <Dialog
      title={title}
      onClose={() => onAnswer()}
      onSubmit={() => onAnswer()}
      width={420}
      footer={
        <Button variant="accent" type="submit">
          {t('Ok')}
        </Button>
      }
    >
      <p className="whitespace-pre-wrap text-muted">{text}</p>
    </Dialog>
  )
}

/** `yes`: the words of the button that goes on. `final`: there is no way back from it, so Enter alone does not go on. */
export function Confirm({ title, text, yes, final, onAnswer }: Asked<boolean> & { yes: string; final?: boolean }) {
  const t = useT()
  return (
    <Dialog
      title={title}
      onClose={() => onAnswer(false)}
      onSubmit={() => onAnswer(true)}
      width={420}
      footer={
        <>
          <Button data-autofocus={final || undefined} onClick={() => onAnswer(false)}>
            {t('Cancel')}
          </Button>
          <Button variant="accent" type="submit">
            {yes}
          </Button>
        </>
      }
    >
      <p className="whitespace-pre-wrap text-muted">{text}</p>
    </Dialog>
  )
}

export const say = (title: string, text: string) => ask<void>((answer) => <Notice title={title} text={text} onAnswer={answer} />)

export async function sayError(title: string, error: unknown): Promise<void> {
  console.error(title, error)
  await say(title, reason(error))
}

export const confirm = (question: { title: string; text: string; yes: string; final?: boolean }) => ask<boolean>((answer) => <Confirm {...question} onAnswer={answer} />)

/** One of a folder's charts; null when it was called off. */
export function chooseChart(name: string, charts: readonly string[]): Promise<string | null> {
  return ask((answer) => <ChooseChart name={name} charts={charts} onAnswer={answer} />)
}

function ChooseChart({ name, charts, onAnswer }: { name: string; charts: readonly string[]; onAnswer: (chart: string | null) => void }) {
  const t = useT()
  const [chosen, setChosen] = useState(charts[0])
  return (
    <Dialog
      title={t('ChooseChartTitle')}
      onClose={() => onAnswer(null)}
      onSubmit={() => onAnswer(chosen)}
      footer={
        <>
          <Button onClick={() => onAnswer(null)}>{t('Cancel')}</Button>
          <Button variant="accent" type="submit">
            {t('Open')}
          </Button>
        </>
      }
    >
      <p className="text-muted">{t('ChooseChartText', name)}</p>
      <div role="radiogroup" aria-label={t('ChooseChartTitle')} className="flex max-h-72 flex-col overflow-auto rounded-md border border-line bg-sunken py-1">
        {charts.map((chart) => (
          <label key={chart} onDoubleClick={() => onAnswer(chart)} className={cn('flex items-center gap-2 px-3 py-1.5', chart === chosen ? 'bg-active' : 'hover:bg-hover')}>
            <input type="radio" name="chart" data-autofocus={chart === chosen || undefined} checked={chart === chosen} onChange={() => setChosen(chart)} className="accent-accent-fill" />
            <span className="min-w-0 truncate">{chart}</span>
          </label>
        ))}
      </div>
    </Dialog>
  )
}
