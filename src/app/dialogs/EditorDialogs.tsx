// The dialogs a chart's store asks for (EditorState.dialog).

import { useState } from 'react'
import { Image as Picture } from '@phosphor-icons/react'
import { useT } from '@/i18n'
import type { BranchConditionText, NewBlock } from '@/model/types'
import type { PickedFile } from '@/platform'
import { useEditor, useEditorStore } from '@/store/editor'
import type { DialogRequest } from '@/store/types'
import { Button, Checkbox, Dialog, Field, NumberInput, Select, TextInput } from '@/ui'
import { Confirm, Notice, reason } from '../ask'
import { FileField } from '../new-project'
import { EVENT_COMMANDS, prompts, valueProblem } from './values'

type Of<K extends DialogRequest['kind']> = Extract<DialogRequest, { kind: K }>

export function EditorDialogs() {
  const store = useEditorStore()
  const request = useEditor((s) => s.dialog)
  if (!request) return null
  /** The answer first: closing one that has none may call it off. */
  const answered = <V,>(resolve: (value: V) => void) => (value: V) => {
    resolve(value)
    store.do.closeDialog()
  }
  switch (request.kind) {
    case 'event':
      return <ValueDialog title={EVENT_COMMANDS[request.event]} command={EVENT_COMMANDS[request.event]} initial={request.initial} onAnswer={answered(request.resolve)} />
    case 'command':
      return <ValueDialog title={request.command.name} command={request.command.name} initial={request.command.value} onAnswer={answered(request.resolve)} />
    case 'branch':
      return <BranchDialog request={request} onAnswer={answered(request.resolve)} />
    case 'newBlock':
      return <NewBlockDialog onAnswer={answered(request.resolve)} />
    case 'confirmLeave':
      return <LeaveDialog onAnswer={answered(request.resolve)} />
    case 'notice':
      return <Notice title={request.title} text={request.text} onAnswer={answered(request.resolve)} />
    case 'confirm':
      return <Confirm title={request.title} text={request.text} yes={request.yes} onAnswer={answered(request.resolve)} />
    default:
      return unanswered(request)
  }
}

/** A kind of request without a dialog would be waited for for ever: it does not compile. */
function unanswered(request: never): never {
  throw new Error(`No dialog for ${JSON.stringify(request)}`)
}

function Footer({ onCancel, yes }: { onCancel: () => void; yes: string }) {
  const t = useT()
  return (
    <>
      <Button onClick={onCancel}>{t('Cancel')}</Button>
      <Button variant="accent" type="submit">
        {yes}
      </Button>
    </>
  )
}

const Wrong = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="whitespace-pre-wrap text-error">
      {text}
    </p>
  ) : null

function ValueDialog({ title, command, initial, onAnswer }: { title: string; command: string; initial: string; onAnswer: (value: string | null) => void }) {
  const t = useT()
  const [value, setValue] = useState(initial)
  const [wrong, setWrong] = useState<string | null>(null)
  const submit = () => {
    const problem = valueProblem(command, value)
    if (problem) setWrong(problem)
    else onAnswer(value.trim())
  }
  return (
    <Dialog title={title} width={400} onClose={() => onAnswer(null)} onSubmit={submit} footer={<Footer onCancel={() => onAnswer(null)} yes={t('Ok')} />}>
      <label className="flex flex-col gap-2">
        <span className="text-muted">{t(prompts[command.toUpperCase()] ?? 'NewValue')}</span>
        <TextInput
          value={value}
          aria-invalid={wrong !== null}
          className="font-mono"
          onFocus={(event) => event.target.select()}
          onChange={(event) => {
            setValue(event.target.value)
            setWrong(null)
          }}
        />
      </label>
      <Wrong text={wrong && t(wrong)} />
    </Dialog>
  )
}

/** What a branch is decided by, with what each kind counts, and its two thresholds. */
function BranchDialog({ request, onAnswer }: { request: Of<'branch'>; onAnswer: (value: string | null) => void }) {
  const t = useT()
  const { language } = useEditorStore()
  const kinds = language.branchConditions
  const [condition, setCondition] = useState<BranchConditionText>(request.initial ?? { kind: kinds[0].key, expert: '', master: '', bigOnly: false, less: false })
  const [wrong, setWrong] = useState(false)
  const kind = kinds.find((one) => one.key === condition.kind) ?? kinds[0]
  const written = language.writeBranchCondition({ ...condition, expert: condition.expert.trim(), master: condition.master.trim(), bigOnly: kind.bigOnly !== null && condition.bigOnly })
  const change = (part: Partial<BranchConditionText>) => {
    setCondition({ ...condition, ...part })
    setWrong(false)
  }
  const submit = () => {
    // Readable by the language as it would be written: the thresholds are numbers.
    if (language.readBranchCondition(written) === null) setWrong(true)
    else onAnswer(written)
  }
  return (
    <Dialog
      title={t(request.initial ? 'EditBranchTitle' : 'NewBranchTitle')}
      width={520}
      onClose={() => onAnswer(null)}
      onSubmit={submit}
      footer={<Footer onCancel={() => onAnswer(null)} yes={t('Ok')} />}
    >
      <Field label={t('BranchCondition')} hint={kind.description}>
        <Select label={t('BranchCondition')} value={kind.key} options={kinds.map((one) => ({ value: one.key, label: `${one.key} — ${one.name}` }))} onChange={(key) => change({ kind: key })} />
        {kind.bigOnly === null ? null : (
          <Checkbox checked={condition.bigOnly} onChange={(bigOnly) => change({ bigOnly })}>
            {kind.bigOnly}
          </Checkbox>
        )}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        {(['expert', 'master'] as const).map((route) => (
          <label key={route} className="flex flex-col gap-1">
            <span className="text-muted">{t(route === 'expert' ? 'BranchExpert' : 'BranchMaster')}</span>
            <TextInput
              inputMode="decimal"
              data-autofocus={route === 'expert' || undefined}
              value={condition[route]}
              onFocus={(event) => event.target.select()}
              onChange={(event) => change({ [route]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-faint">{t('BranchRule')}</p>
      <Checkbox checked={condition.less} onChange={(less) => change({ less })}>
        {t('BranchLess')}
      </Checkbox>
      <output className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-muted">{t('BranchWritten', written)}</output>
      <Wrong text={wrong ? t('BranchNumberNeeded') : null} />
    </Dialog>
  )
}

const NOTHING = -1
const PICTURE = -2

/** A difficulty that starts empty, with the shape of another, or from a picture of a chart. */
function NewBlockDialog({ onAnswer }: { onAnswer: (value: NewBlock | null) => void }) {
  const t = useT()
  const { language } = useEditorStore()
  const analysis = useEditor((s) => s.analysis)
  const current = useEditor((s) => s.block)
  const [courses] = useState(() => language.newBlockCourses(analysis))
  const [course, setCourse] = useState(courses[0]?.id ?? '')
  // The difficulty's usual level until it is changed by hand.
  const [level, setLevel] = useState<number | null>(null)
  const [from, setFrom] = useState(analysis.blocks[current] ? current : NOTHING)
  const [tempo, setTempo] = useState(true)
  const [branches, setBranches] = useState(true)
  const [gogo, setGogo] = useState(true)
  const [picture, setPicture] = useState<PickedFile | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const source = from >= 0 ? analysis.blocks[from] : undefined
  const chosenLevel = level ?? courses.find((one) => one.id === course)?.level ?? 1

  const submit = async () => {
    const block: NewBlock = {
      course,
      level: chosenLevel,
      from: source ? source.index : -1,
      tempo: source !== undefined && tempo,
      branches: source?.isBranching === true && branches,
      gogo: source !== undefined && gogo,
      imported: null,
    }
    if (from !== PICTURE) return onAnswer(block)
    if (!picture) return setWrong(t('NeedSource'))
    setBusy(true)
    try {
      const { importChartImage } = await import('@/importers')
      onAnswer({ ...block, imported: (await importChartImage(await picture.bytes())).block })
    } catch (error) {
      console.error(error)
      setWrong(reason(error))
      setBusy(false)
    }
  }

  if (courses.length === 0)
    return (
      <Dialog title={t('NewBlockTitle')} width={400} onClose={() => onAnswer(null)} onSubmit={() => onAnswer(null)} footer={<Button type="submit">{t('Ok')}</Button>}>
        <p className="text-muted">{t('NoCourseLeft')}</p>
      </Dialog>
    )
  return (
    <Dialog
      title={t('NewBlockTitle')}
      width={520}
      onClose={() => onAnswer(null)}
      onSubmit={() => void (busy || submit())}
      footer={
        <>
          <Button onClick={() => onAnswer(null)}>{t('Cancel')}</Button>
          <Button variant="accent" type="submit" disabled={busy}>
            {t('Create')}
          </Button>
        </>
      }
    >
      <Field label={t('NewBlockCourse')}>
        <Select label={t('NewBlockCourse')} value={course} options={courses.map((one) => ({ value: one.id, label: one.name }))} onChange={setCourse} />
      </Field>
      <Field label={t('NewBlockLevel')}>
        <NumberInput label={t('NewBlockLevel')} value={chosenLevel} min={1} max={10} onChange={setLevel} className="!w-20" />
      </Field>
      <Field label={t('NewBlockSource')} hint={from === PICTURE ? t('ImageHint') : source ? t('InheritHint', source.name) : t('InheritNothingHint')}>
        <Select
          label={t('NewBlockSource')}
          value={from}
          options={[
            { value: NOTHING, label: t('InheritNothing') },
            ...analysis.blocks.map((block, i) => ({ value: i, label: block.name })),
            { value: PICTURE, label: t('ChartImageSource') },
          ]}
          onChange={(next) => {
            setFrom(next)
            setWrong(null)
          }}
        />
        {from === PICTURE ? (
          <FileField
            file={picture}
            accept=".png,image/png"
            label={t('ChooseSource')}
            icon={<Picture size={15} />}
            onChange={(file) => {
              setPicture(file)
              setWrong(null)
            }}
          />
        ) : (
          <div className="flex flex-col gap-1.5 py-1">
            <Checkbox disabled={!source} checked={tempo} onChange={setTempo}>
              {t('InheritTempo')}
            </Checkbox>
            {/* Branches can only come from a difficulty that has them. */}
            <Checkbox disabled={!source?.isBranching} checked={branches} onChange={setBranches}>
              {t('InheritBranches')}
            </Checkbox>
            <Checkbox disabled={!source} checked={gogo} onChange={setGogo}>
              {t('InheritGogo')}
            </Checkbox>
          </div>
        )}
      </Field>
      <Wrong text={wrong} />
    </Dialog>
  )
}

function LeaveDialog({ onAnswer }: { onAnswer: (value: 'save' | 'discard' | 'cancel') => void }) {
  const t = useT()
  const file = useEditor((s) => s.filePath).split(/[\\/]/).at(-1) ?? ''
  const readOnly = useEditor((s) => s.readOnly)
  return (
    <Dialog
      title={readOnly ? t('LeaveQuestion', file) : t('SaveQuestion', file)}
      width={440}
      onClose={() => onAnswer('cancel')}
      onSubmit={() => onAnswer(readOnly ? 'cancel' : 'save')}
      footer={
        <>
          <Button className="mr-auto" onClick={() => onAnswer('discard')}>
            {t('DontSave')}
          </Button>
          <Button data-autofocus={readOnly || undefined} onClick={() => onAnswer('cancel')}>
            {t('Cancel')}
          </Button>
          {readOnly ? null : (
            <Button variant="accent" type="submit">
              {t('Save')}
            </Button>
          )}
        </>
      }
    >
      <p className="text-muted">{t(readOnly ? 'LeaveReadOnly' : 'SaveLost')}</p>
    </Dialog>
  )
}
