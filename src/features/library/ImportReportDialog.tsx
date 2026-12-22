import { importErrorCopy } from '../../ipc/errorCopy';
import type { ImportReport } from '../../state/importSummary';
import { importSummary } from '../../state/importSummary';
import { Button, Dialog, DialogClose } from '../../ui/kit';
import styles from './dialogs.module.css';

/** Every file that was not added, and why. */
export function ImportReportDialog({ report, onClose }: { report: ImportReport; onClose(): void }) {
  const missed = [
    ...report.failed.map((f) => ({ name: f.fileName, why: importErrorCopy(f.error) })),
    ...report.unsupported.map((name) => ({ name, why: 'Folio reads EPUB and TXT files only.' })),
  ];
  const one = missed.length === 1;
  const rest = { ...report, failed: [], unsupported: [] };
  const did = report.added + report.known + report.restored > 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={
        one ? 'One file was not added' : `${missed.length.toLocaleString()} files were not added`
      }
      description={did ? `${importSummary(rest)}.` : undefined}
      actions={
        <DialogClose>
          <Button variant="primary">Close</Button>
        </DialogClose>
      }
    >
      <ul className={styles.report} tabIndex={0} aria-label="Files not added">
        {missed.map((f, i) => (
          <li key={i}>
            <span className={styles.fileName}>{f.name}</span>
            <span className={styles.why}>{f.why}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
