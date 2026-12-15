import {Box, Button, Card, Flex, Text} from '@sanity/ui'
import {useState} from 'react'
import {
  type DocumentActionDescription,
  type DocumentActionProps,
  type SanityClient,
  useClient,
  useCurrentUser,
} from 'sanity'

// Website address; set SANITY_STUDIO_SITE_URL when building the Studio (same variable as the invite link).
const SITE_URL = (process.env.SANITY_STUDIO_SITE_URL || '').replace(/\/$/, '')
const API_VERSION = '2026-10-02'

// Limits must match web/src/features/reports/files.ts. The server checks them again.
const MAX_EXTRA_FILES = 10
const MAX_EXTRA_BYTES = 10 * 1024 * 1024
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'application/pdf']

/**
 * "Create report" on the Event document. Only Studio users with the Administrator role see it.
 * The website checks the role again on the server (web/src/app/api/reports), so hiding the button is not the protection.
 */
export function CreateReportAction(props: DocumentActionProps): DocumentActionDescription | null {
  const {type, draft, published} = props
  const user = useCurrentUser()
  const client = useClient({apiVersion: API_VERSION})
  const [open, setOpen] = useState(false)

  const isAdmin = Boolean(user?.roles?.some((role) => role.name === 'administrator'))
  if (type !== 'event' || !isAdmin) return null

  return {
    label: draft ? 'Create report (uses published version)' : 'Create report',
    disabled: !published,
    title: published
      ? 'Makes a PDF of the published event page, with any extra images or PDFs you add.'
      : 'Publish the event first. The report is made from the published version.',
    onHandle: () => setOpen(true),
    dialog: open
      ? {
          type: 'dialog' as const,
          header: 'Create report',
          onClose: () => setOpen(false),
          content: (
            <ReportDialog
              eventId={props.id}
              hasUnpublishedChanges={Boolean(draft)}
              client={client}
            />
          ),
        }
      : null,
  }
}

function ReportDialog({
  eventId,
  hasUnpublishedChanges,
  client,
}: {
  eventId: string
  hasUnpublishedChanges: boolean
  client: SanityClient
}) {
  const [files, setFiles] = useState<File[]>([])
  const [status, setStatus] = useState<'idle' | 'working' | 'done' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)

  const problem =
    files.length > MAX_EXTRA_FILES
      ? `Choose at most ${MAX_EXTRA_FILES} extra files.`
      : files.find((f) => !ACCEPTED_TYPES.includes(f.type))
        ? 'Extra files must be JPEG, PNG or PDF.'
        : files.find((f) => f.size > MAX_EXTRA_BYTES)
          ? 'Each extra file must be 10 MB or smaller.'
          : null

  async function makeReport() {
    setStatus('working')
    setMessage('Making the report. This can take up to a minute.')
    setPdfUrl(null)
    try {
      if (!SITE_URL)
        throw new Error('The website address is not set in this Studio (SANITY_STUDIO_SITE_URL).')
      // The Studio sends the session token so the website can check the Administrator role.
      const auth = (await client.getAuth()) as {token?: string} | undefined
      const token = auth?.token
      if (!token) {
        throw new Error(
          'This Studio session does not give a token the website can check, so the report cannot be made here.',
        )
      }

      // Extra files go straight to Sanity assets (the website only takes a list of asset ids).
      const extraAssetIds: string[] = []
      for (const file of files) {
        const asset = await client.assets.upload(
          file.type === 'application/pdf' ? 'file' : 'image',
          file,
          {
            filename: file.name,
            contentType: file.type,
          },
        )
        extraAssetIds.push(asset._id)
      }

      const res = await fetch(`${SITE_URL}/api/reports`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
        body: JSON.stringify({eventId, extraAssetIds}),
      })
      const body = (await res.json().catch(() => ({}))) as {error?: string; url?: string}
      if (!res.ok)
        throw new Error(body.error || `The report could not be made (status ${res.status}).`)

      setPdfUrl(body.url ?? null)
      setStatus('done')
      setMessage('Report made. It is attached to the event as “Report PDF”.')
    } catch (error) {
      setStatus('error')
      setMessage((error as Error).message)
    }
  }

  return (
    <Box padding={4}>
      <Flex direction="column" gap={4}>
        {hasUnpublishedChanges ? (
          <Card tone="caution" padding={3} radius={2}>
            <Text size={1}>
              This event has unpublished changes. The report uses the published version, so publish
              first if the changes should appear in it.
            </Text>
          </Card>
        ) : null}
        <Text size={1}>
          Optional: add images (JPEG or PNG) or PDFs to add after the event page, in the order
          chosen. Up to {MAX_EXTRA_FILES} files, 10 MB each.
        </Text>
        <input
          type="file"
          multiple
          accept={ACCEPTED_TYPES.join(',')}
          disabled={status === 'working'}
          onChange={(event) => setFiles(Array.from(event.currentTarget.files ?? []))}
        />
        {files.length > 0 ? (
          <Text size={1} muted>
            {files.map((f) => f.name).join(', ')}
          </Text>
        ) : null}
        {problem ? (
          <Text size={1} style={{color: 'var(--card-critical-fg-color, #c00)'}}>
            {problem}
          </Text>
        ) : null}
        <Button
          text={status === 'working' ? 'Making report…' : 'Make report'}
          tone="primary"
          disabled={status === 'working' || Boolean(problem)}
          onClick={makeReport}
        />
        {message ? <Text size={1}>{message}</Text> : null}
        {pdfUrl ? (
          <Text size={1}>
            <a href={pdfUrl} target="_blank" rel="noreferrer">
              Open the PDF
            </a>
          </Text>
        ) : null}
      </Flex>
    </Box>
  )
}
