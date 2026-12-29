/**
 * Publish a calendar as a read-only ICS link (Stalwart 1.4 `x:CalendarLink`).
 *
 * Shown only after {@link CalendarLinkClient.supported} has answered true, so a 0.16 or 1.3
 * session never draws a control that can only fail. The URL is a secret: anyone who has it
 * can read the calendar, which the dialog says in so many words.
 */

import type { Id } from '@waxwing/jmap'
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Dialog, Select, Spinner, TextInput } from '../ui'
import styles from './calendar.module.css'
import type { CalendarLink, CalendarLinkClient, CalendarLinkDetail } from './calendar-link-client'

export interface CalendarLinkDialogProps {
  readonly calendarId: Id
  readonly name: string
  readonly client: CalendarLinkClient
  onClose: () => void
}

export default function CalendarLinkDialog({
  calendarId,
  name,
  client,
  onClose,
}: CalendarLinkDialogProps) {
  const { t } = useTranslation()
  const labelId = useId()
  const detailId = useId()
  const [links, setLinks] = useState<readonly CalendarLink[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [label, setLabel] = useState('')
  const [detail, setDetail] = useState<CalendarLinkDetail>('busy')
  const [copied, setCopied] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      setLinks(await client.list(calendarId))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [client, calendarId])

  useEffect(() => {
    void reload()
  }, [reload])

  const create = async (): Promise<void> => {
    setBusy(true)
    try {
      await client.create({ calendarId, label: label.trim(), detail })
      setLabel('')
      setDetail('busy')
      await reload()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (id: Id): Promise<void> => {
    setBusy(true)
    try {
      await client.destroy(id)
      await reload()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const copy = (url: string): void => {
    void navigator.clipboard?.writeText(url).then(
      () => setCopied(url),
      () => setCopied(null),
    )
  }

  return (
    <Dialog
      open
      size="md"
      title={t('calendar.links.title', { name })}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('calendar.links.done')}
        </Button>
      }
    >
      <p className={styles.linkWarning}>{t('calendar.links.warning')}</p>
      {failed && <p role="alert">{t('calendar.links.failed')}</p>}
      {links === null ? (
        <Spinner label={t('calendar.links.loading')} />
      ) : links.length === 0 ? (
        <p>{t('calendar.links.empty')}</p>
      ) : (
        <ul className={styles.linkList}>
          {links.map((link) => (
            <li key={link.id} className={styles.linkRow}>
              <div>
                <strong>
                  {link.label === null || link.label === ''
                    ? t('calendar.links.unnamed')
                    : link.label}
                </strong>
                <p>
                  {link.detail === 'full'
                    ? t('calendar.links.detailFull')
                    : t('calendar.links.detailBusy')}
                </p>
                {link.url !== null && (
                  <p className={styles.linkUrl}>
                    <a href={link.url}>{link.url}</a>
                  </p>
                )}
              </div>
              <div className={styles.linkActions}>
                {link.url !== null && (
                  <Button variant="secondary" size="sm" onClick={() => copy(link.url as string)}>
                    {copied === link.url ? t('calendar.links.copied') : t('calendar.links.copy')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void revoke(link.id)}
                >
                  {t('calendar.links.revoke')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <form
        className={styles.linkForm}
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) void create()
        }}
      >
        <label htmlFor={labelId}>{t('calendar.links.label')}</label>
        <TextInput
          id={labelId}
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder={t('calendar.links.labelPlaceholder')}
        />
        <label htmlFor={detailId}>{t('calendar.links.detail')}</label>
        <Select
          id={detailId}
          value={detail}
          onChange={(event) => setDetail(event.target.value === 'full' ? 'full' : 'busy')}
        >
          <option value="busy">{t('calendar.links.detailBusy')}</option>
          <option value="full">{t('calendar.links.detailFull')}</option>
        </Select>
        <Button variant="primary" type="submit" disabled={busy}>
          {t('calendar.links.create')}
        </Button>
      </form>
    </Dialog>
  )
}
