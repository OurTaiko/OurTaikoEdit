import { t } from '@/i18n'

/** Why an image could not be read as a chart: a key of i18n/parts/importers.json and what fills it. */
export class DecodeError extends Error {
  readonly key: string

  constructor(key: string, ...args: (string | number)[]) {
    super(t(key, ...args))
    this.name = 'DecodeError'
    this.key = key
  }
}
