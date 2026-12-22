import { useEffect, useRef, useState } from 'react'
import { MusicNote, Image as Picture, X } from '@phosphor-icons/react'
import { useT } from '@/i18n'
import type { ImportedChart } from '@/importers'
import { platform, type PickedFile } from '@/platform'
import { Button, Dialog, Field, Select, TextInput, Tip } from '@/ui'
import { reason, say } from './ask'
import { AUDIO, CHART_TYPES, createProject, projectsParent, type Project, safeName } from './projects'

type Start = 'empty' | 'image'

/** A file to choose: its name with a way to drop it again, or the button. */
export function FileField({ file, onChange, accept, label, icon }: { file: PickedFile | null; onChange: (file: PickedFile | null) => void; accept: string; label: string; icon: React.ReactNode }) {
  const t = useT()
  const pick = async () => {
    const picked = await platform().pickFiles({ accept })
    if (picked?.[0]) onChange(picked[0])
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Button onClick={() => void pick()} aria-label={file ? `${label}: ${file.name}` : label} className="min-w-0 !shrink grow !justify-start">
        {icon}
        <span className={file ? 'truncate' : 'truncate text-muted'}>{file ? file.name : label}</span>
      </Button>
      {file ? (
        <Tip text={t('RemoveFile')}>
          <Button variant="ghost" icon onClick={() => onChange(null)}>
            <X size={13} />
          </Button>
        </Tip>
      ) : null}
    </div>
  )
}

const stem = (name: string) => name.replace(/\.[^.]*$/, '')

/**
 * A new project: its name and place, what its chart starts from (the chart type's template, or a
 * picture of a chart), and the song. A picture is read when Create is pressed, so that one that
 * cannot be read is said while it can still be changed.
 */
export function NewProjectDialog({ audio: firstAudio, picture: firstPicture, onDone }: { audio?: PickedFile | null; picture?: PickedFile | null; onDone: (project: Project | null) => void }) {
  const t = useT()
  const [name, setName] = useState(stem((firstAudio ?? firstPicture)?.name ?? ''))
  const [type, setType] = useState<string>(CHART_TYPES[0].id)
  const [start, setStart] = useState<Start>(firstPicture ? 'image' : 'empty')
  const [picture, setPicture] = useState<PickedFile | null>(firstPicture ?? null)
  const [audio, setAudio] = useState<PickedFile | null>(firstAudio ?? null)
  const [parent, setParent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nameBox = useRef<HTMLInputElement>(null)
  const { canChooseParent } = platform().folders

  useEffect(() => {
    void projectsParent().then(setParent)
  }, [])

  // A file's name is the song's as often as not: it names a project that has no name yet.
  const named = (file: PickedFile | null) => {
    if (file && name.trim() === '') setName(stem(file.name))
    setError(null)
  }

  const create = async () => {
    const title = name.trim()
    if (title === '') {
      setError(t('NeedName'))
      nameBox.current?.focus()
      return
    }
    if (canChooseParent && !parent?.trim()) return setError(t('NeedLocation'))
    if (start === 'image' && !picture) return setError(t('NeedSource'))
    setBusy(true)
    setError(null)
    try {
      let imported: ImportedChart | null = null
      if (start === 'image' && picture) imported = await (await import('@/importers')).importChartImage(await picture.bytes())
      const [{ createTja }, { tjaOf }] = await Promise.all([import('@/tja'), import('@/importers/tja')])
      const project = await createProject({
        name: title,
        parent: parent?.trim() || null,
        chartType: type,
        audio,
        chartText: (song) => (imported ? tjaOf(imported.block, title, song, imported.block.body) : createTja().createTemplate(title, song)),
      })
      onDone(project)
      if (imported) await say(t('ImportedTitle'), imported.report)
    } catch (failed) {
      console.error(failed)
      setError(reason(failed))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={t('NewProject')}
      onClose={busy ? undefined : () => onDone(null)}
      onSubmit={() => void (busy || create())}
      width={520}
      footer={
        <>
          <Button disabled={busy} onClick={() => onDone(null)}>
            {t('Cancel')}
          </Button>
          <Button variant="accent" type="submit" disabled={busy}>
            {t(busy ? 'Creating' : 'Create')}
          </Button>
        </>
      }
    >
      <Field label={t('Name')}>
        <TextInput
          ref={nameBox}
          aria-label={t('Name')}
          value={name}
          placeholder={t('SongName')}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
        />
      </Field>
      <Field label={t('ChartType')}>
        <Select label={t('ChartType')} value={type} onChange={setType} options={CHART_TYPES.map((one) => ({ value: one.id as string, label: one.name }))} />
      </Field>
      <Field label={t('AudioOptional')}>
        <FileField
          file={audio}
          onChange={(file) => {
            setAudio(file)
            named(file)
          }}
          accept={`${AUDIO},audio/*`}
          label={t('ChooseAudio')}
          icon={<MusicNote size={15} />}
        />
      </Field>
      <Field label={t('StartFrom')} hint={start === 'image' ? t('ImageHint') : undefined}>
        <Select<Start>
          label={t('StartFrom')}
          value={start}
          onChange={(next) => {
            setStart(next)
            setError(null)
          }}
          options={[
            { value: 'empty', label: t('EmptyChart') },
            { value: 'image', label: t('ChartImageSource') },
          ]}
        />
        {start === 'image' ? (
          <FileField
            file={picture}
            onChange={(file) => {
              setPicture(file)
              named(file)
            }}
            accept=".png,image/png"
            label={t('ChooseSource')}
            icon={<Picture size={15} />}
          />
        ) : null}
      </Field>
      {canChooseParent ? (
        <Field label={t('Location')} hint={name.trim() && parent ? t('Creates', `${parent}/${safeName(name)}`) : undefined}>
          <div className="flex gap-2">
            <TextInput aria-label={t('Location')} value={parent ?? ''} onChange={(event) => setParent(event.target.value)} />
            <Button
              onClick={() =>
                void platform()
                  .folders.chooseParent()
                  .then((chosen) => chosen && setParent(chosen))
              }
            >
              {t('Browse')}
            </Button>
          </div>
        </Field>
      ) : null}
      {error ? (
        <p role="alert" className="whitespace-pre-wrap text-error">
          {error}
        </p>
      ) : null}
    </Dialog>
  )
}
