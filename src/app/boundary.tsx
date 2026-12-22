import { Component, type ReactNode } from 'react'
import { t } from '@/i18n'
import { Button, Dialog } from '@/ui'

type Props = {
  name: string
  children: ReactNode
  /** Stands in for the part when it fails; below the word about it. */
  rescue?: () => ReactNode
  /** Of a part that lies over the others: when it fails it can be closed. */
  onClose?: () => void
}

/** Around each part, so that one failing takes neither the others nor the text away. */
export class Boundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }
  override componentDidCatch(error: unknown) {
    console.error(`${this.props.name} failed`, error)
  }
  override render() {
    const { error } = this.state
    const { name, children, rescue, onClose } = this.props
    if (!error) return children
    const retry = (
      <Button small={!onClose} onClick={() => this.setState({ error: null })}>
        {t('TryAgain')}
      </Button>
    )
    const cause = <p className="font-mono text-xs break-words text-faint">{error.message}</p>
    if (onClose)
      return (
        <Dialog title={t('PartFailed', name)} width={420} onClose={onClose} footer={retry}>
          {cause}
        </Dialog>
      )
    return (
      <div role="alert" className="flex h-full min-h-0 flex-col gap-3 overflow-auto bg-sunken p-4 select-text">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-error">{t('PartFailed', name)}</p>
          {retry}
        </div>
        {cause}
        {rescue?.()}
      </div>
    )
  }
}
