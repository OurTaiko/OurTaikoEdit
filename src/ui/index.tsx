// The interface's small parts, on Base UI. Every scene and dialog is made of these; a colour or a
// size that is not here or in styles.css does not belong in a view.

import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu'
import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { Menu as BaseMenu } from '@base-ui/react/menu'
import { Select as BaseSelect } from '@base-ui/react/select'
import { Slider as BaseSlider } from '@base-ui/react/slider'
import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { CaretDown, Check, X } from '@phosphor-icons/react'
import clsx from 'clsx'
import { useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react'

export { clsx as cn }

const variants = {
  plain: 'border border-line-strong bg-raised text-text hover:bg-hover active:bg-active',
  accent: 'bg-accent-fill text-white hover:bg-accent active:bg-accent-fill',
  ghost: 'text-muted hover:bg-hover hover:text-text active:bg-active data-[pressed]:bg-active data-[pressed]:text-text',
}

export function Button({
  variant = 'plain',
  icon = false,
  small = false,
  pressed,
  className,
  ...rest
}: ComponentProps<'button'> & { variant?: keyof typeof variants; /** Square, for one icon. */ icon?: boolean; small?: boolean; /** A toggle's state. */ pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-pressed={pressed || undefined}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-40',
        small ? 'h-6 text-xs' : 'h-8',
        icon ? (small ? 'w-6' : 'w-8') : small ? 'px-2' : 'px-3',
        variants[variant],
        className,
      )}
      {...rest}
    />
  )
}

/**
 * Names an icon button and says its shortcut; the child is the button. It never takes the pointer:
 * one that opens with the focus (a scene or a dialog closed) would eat the click meant for what is
 * under it.
 */
export function Tip({ text, children }: { text: string; children: React.ReactElement<Record<string, unknown>> }) {
  return (
    <BaseTooltip.Root disableHoverablePopup>
      <BaseTooltip.Trigger render={children} aria-label={text} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner sideOffset={6} className="pointer-events-none z-50">
          <BaseTooltip.Popup className="max-w-80 rounded-md border border-line-strong bg-raised px-2 py-1 text-xs text-text shadow-lg">{text}</BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
export const TipProvider = BaseTooltip.Provider

export type Option<V> = { value: V; label: string }

export function Select<V extends string | number>({
  value,
  options,
  onChange,
  label,
  small = false,
  disabled,
  className,
}: {
  value: V
  options: readonly Option<V>[]
  onChange: (value: V) => void
  /** For a screen reader. */
  label: string
  small?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <BaseSelect.Root value={value} onValueChange={(next) => next !== null && onChange(next as V)} items={options as Option<V>[]} disabled={disabled}>
      <BaseSelect.Trigger
        aria-label={label}
        className={clsx(
          'inline-flex min-w-0 items-center justify-between gap-2 rounded-md border border-line-strong bg-raised text-text hover:bg-hover disabled:opacity-40',
          small ? 'h-6 px-2 text-xs' : 'h-8 px-2.5',
          className,
        )}
      >
        <span className="truncate">
          <BaseSelect.Value />
        </span>
        <CaretDown size={11} className="shrink-0 text-faint" />
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <BaseSelect.Popup className="max-h-[min(20rem,var(--available-height))] min-w-[var(--anchor-width)] overflow-auto rounded-md border border-line-strong bg-raised py-1 shadow-xl">
            {options.map((option) => (
              <BaseSelect.Item key={option.value} value={option.value} className="flex items-center gap-2 px-2.5 py-1 text-[13px] outline-none data-[highlighted]:bg-hover">
                <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator className="ml-auto text-ka">
                  <Check size={12} />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}

export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  onCommit,
  label,
  className,
}: {
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
  onCommit?: (value: number) => void
  label: string
  className?: string
}) {
  return (
    <BaseSlider.Root value={value} min={min} max={max} step={step} onValueChange={(next) => onChange(next as number)} onValueCommitted={(next) => onCommit?.(next as number)} className={className}>
      <BaseSlider.Control className="flex h-6 items-center">
        <BaseSlider.Track className="h-1 w-full rounded-full bg-line-strong">
          <BaseSlider.Indicator className="rounded-full bg-accent" />
          <BaseSlider.Thumb aria-label={label} className="size-3.5 rounded-full bg-text shadow" />
        </BaseSlider.Track>
      </BaseSlider.Control>
    </BaseSlider.Root>
  )
}

export function Checkbox({ checked, onChange, children, disabled }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className={clsx('flex items-start gap-2', disabled && 'opacity-40')}>
      <BaseCheckbox.Root
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border border-line-strong bg-raised data-[checked]:border-accent-fill data-[checked]:bg-accent-fill"
      >
        <BaseCheckbox.Indicator>
          <Check size={11} weight="bold" className="text-white" />
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <span>{children}</span>
    </label>
  )
}

export function TextInput({ className, ...rest }: ComponentProps<'input'>) {
  return (
    <input
      spellCheck={false}
      autoComplete="off"
      className={clsx('h-8 w-full min-w-0 rounded-md border border-line-strong bg-sunken px-2.5 text-text select-text placeholder:text-faint disabled:opacity-40', className)}
      {...rest}
    />
  )
}

/** Whole numbers. What is typed counts at once while it is in range, and is put in range when it is left. */
export function NumberInput({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  className,
  ...rest
}: { value: number; min: number; max: number; step?: number; onChange: (value: number) => void; label: string; className?: string } & Pick<ComponentProps<'input'>, 'disabled'>) {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <TextInput
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={typed ?? value}
      onChange={(event) => {
        setTyped(event.target.value)
        const next = event.target.valueAsNumber
        if (Number.isInteger(next) && next >= min && next <= max) onChange(next)
      }}
      onBlur={(event) => {
        const next = event.target.valueAsNumber
        if (Number.isFinite(next)) onChange(Math.min(Math.max(Math.round(next), min), max))
        setTyped(null)
      }}
      className={clsx('tabular-nums', className)}
      {...rest}
    />
  )
}

/** A labelled row of a form. */
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 max-sm:grid-cols-1">
      <span className="pt-1.5 text-muted max-sm:pt-0">{label}</span>
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {hint ? <span className="text-xs text-faint">{hint}</span> : null}
      </div>
    </div>
  )
}

/**
 * Content over a footer of buttons on the right. Esc and the X call `onClose`; leave it out for one
 * that must be answered. With `onSubmit` it is a form: Enter and the footer's `type="submit"` button
 * call it. The focus starts on what has `data-autofocus`, else on the first box, else on the footer's
 * accent button.
 */
export function Dialog({
  title,
  onClose,
  onSubmit,
  children,
  footer,
  width = 480,
}: {
  title: string
  onClose?: () => void
  onSubmit?: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  const popup = useRef<HTMLDivElement>(null)
  const start = () =>
    popup.current?.querySelector<HTMLElement>('[data-autofocus]') ??
    popup.current?.querySelector<HTMLElement>('[data-dialog-body] input:not([type=checkbox]):not([type=range]):not([aria-hidden])') ??
    popup.current?.querySelector<HTMLElement>('[data-dialog-footer] [type=submit]') ??
    popup.current?.querySelector<HTMLElement>('[data-dialog-footer] button') ??
    popup.current
  const body = (
    <>
      <div data-dialog-body className="flex min-h-0 flex-col gap-3 overflow-auto p-4 select-text">
        {children}
      </div>
      {footer ? (
        <div data-dialog-footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line px-4 py-3">
          {footer}
        </div>
      ) : null}
    </>
  )
  return (
    <BaseDialog.Root open onOpenChange={(open) => !open && onClose?.()} disablePointerDismissal>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-black/55" />
        <BaseDialog.Popup
          ref={popup}
          initialFocus={start}
          style={{ width }}
          className="fixed top-1/2 left-1/2 z-40 flex max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-line-strong bg-panel shadow-2xl outline-none"
        >
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pr-2 pl-4">
            <BaseDialog.Title className="truncate text-sm font-semibold">{title}</BaseDialog.Title>
            {onClose ? (
              <BaseDialog.Close render={<Button variant="ghost" icon small aria-label="×" />}>
                <X size={13} />
              </BaseDialog.Close>
            ) : null}
          </div>
          {onSubmit ? (
            <form
              noValidate
              className="flex min-h-0 flex-col"
              onSubmit={(event: FormEvent) => {
                event.preventDefault()
                // A dialog opened from this one is inside it for React, though not on the page.
                event.stopPropagation()
                onSubmit()
              }}
            >
              {body}
            </form>
          ) : (
            body
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export type MenuEntry =
  | { label: string; shortcut?: string; disabled?: boolean; checked?: boolean; danger?: boolean; onSelect: () => void }
  | { separator: true }
  | { label: string; items: readonly MenuEntry[]; disabled?: boolean }

const popup = 'min-w-44 rounded-md border border-line-strong bg-raised py-1 shadow-xl outline-none'
const item = 'flex items-center gap-4 px-3 py-1 text-[13px] outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-hover'

function entries(items: readonly MenuEntry[]): ReactNode {
  return items.map((entry, i) => {
    if ('separator' in entry) return <BaseMenu.Separator key={i} className="my-1 h-px bg-line-strong" />
    if ('items' in entry)
      return (
        <BaseMenu.SubmenuRoot key={i}>
          <BaseMenu.SubmenuTrigger className={item} disabled={entry.disabled}>
            {entry.label}
            <CaretDown size={10} className="ml-auto -rotate-90 text-faint" />
          </BaseMenu.SubmenuTrigger>
          <BaseMenu.Portal>
            <BaseMenu.Positioner className="z-50">
              <BaseMenu.Popup className={popup}>{entries(entry.items)}</BaseMenu.Popup>
            </BaseMenu.Positioner>
          </BaseMenu.Portal>
        </BaseMenu.SubmenuRoot>
      )
    return (
      <BaseMenu.Item key={i} disabled={entry.disabled} onClick={entry.onSelect} className={clsx(item, entry.danger && 'text-error')}>
        {entry.checked ? <Check size={11} className="-ml-1 text-ka" /> : null}
        {entry.label}
        {entry.shortcut ? <span className="ml-auto pl-4 text-xs text-faint">{entry.shortcut}</span> : null}
      </BaseMenu.Item>
    )
  })
}

/** A button's menu; `trigger` is the button. */
export function Menu({ trigger, items }: { trigger: React.ReactElement<Record<string, unknown>>; items: readonly MenuEntry[] }) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner sideOffset={4} align="start" className="z-50">
          <BaseMenu.Popup className={popup}>{entries(items)}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}

/** `items` are asked for when it opens, so they can depend on where the pointer was (see the trigger's onContextMenu). */
export function ContextMenu({ items, children, className }: { items: () => readonly MenuEntry[]; children: ReactNode; className?: string }) {
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger className={className}>{children}</BaseContextMenu.Trigger>
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50">
          <BaseContextMenu.Popup className={popup}>
            <Late items={items} />
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  )
}
function Late({ items }: { items: () => readonly MenuEntry[] }) {
  return <>{entries(items())}</>
}
