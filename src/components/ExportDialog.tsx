import { useState } from 'react'
import { toast } from 'sonner'
import { FileArchive } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { downloadFile, exportStamp, markdownEntries } from '@/lib/exportNotes'
import type { Note } from '@/lib/notes'
import { makeZip, type ZipEntry } from '@/lib/zip'
import { attachmentExportName, attachmentIds, loadAttachment } from '@/lib/attachments'
import { useI18n } from '@/i18n'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  notes: Note[]
}

/** Export every note as Markdown, with its images and files. */
export function ExportDialog({ open, onOpenChange, notes }: Props) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const live = notes.filter((n) => !n.trashedAt)

  const exportMarkdown = async () => {
    setBusy(true)
    setError(null)
    try {
      if (!live.length) return void toast(t('bk.empty'))
      // Attached images and files go into the archive next to the notes that use them.
      const images: ZipEntry[] = []
      const names = new Map<string, string>()
      let missing = 0
      for (const id of new Set(live.flatMap((n) => attachmentIds(n.body)))) {
        try {
          const image = await loadAttachment(id)
          names.set(id, attachmentExportName(id, image))
          images.push({ name: `NoteFlare/attachments/${names.get(id)}`, data: image.bytes })
        } catch {
          missing++
        }
      }
      downloadFile(`noteflare-${exportStamp()}.zip`, makeZip([...markdownEntries(live, 'NoteFlare', names), ...images]), 'application/zip')
      toast.success(t('bk.exported', { n: live.length }), { description: missing ? t('bk.imagesMissing', { n: missing }) : undefined })
    } catch {
      setError(t('bk.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setError(null)
        onOpenChange(o)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('bk.title')}</DialogTitle>
          <DialogDescription>{t('bk.body')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5">
          <section className="grid gap-2">
            <div>
              <h3 className="font-medium">{t('bk.mdTitle')}</h3>
              <p className="text-sm text-muted-foreground">{t('bk.mdBody')}</p>
            </div>
            <div>
              <Button variant="outline" onClick={() => void exportMarkdown()} disabled={busy}>
                <FileArchive /> {t('bk.mdButton')}
              </Button>
            </div>
          </section>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
