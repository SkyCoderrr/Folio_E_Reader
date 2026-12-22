import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Dialog } from '../../ui/Dialog';
import { Button } from '../../ui/Button';
import { copyText } from './clipboard';
import { parseExternalUrl } from './externalUrl';
import { useLast } from './useLast';
import styles from './parts.module.css';

export interface ExternalLinkDialogProps {
  /** The address as written in the book; null = closed. */
  url: string | null;
  /** Opens it outside Folio, e.g. (url) => invoke('open_external_url', { url }). May reject. */
  onOpen: (url: string) => Promise<unknown> | void;
  onClose: () => void;
  /** Where focus goes on close: the reading surface. */
  focusHome?: () => HTMLElement | null;
}

/** Shows where a link in a book leads before anything leaves the app: book content is untrusted. */
export function ExternalLinkDialog({ url, ...rest }: ExternalLinkDialogProps) {
  const shown = useLast(url);
  return shown === null ? null : (
    <LinkDialog key={shown} open={url !== null} raw={shown} {...rest} />
  );
}

function LinkDialog({
  open,
  raw,
  onOpen,
  onClose,
  focusHome,
}: { open: boolean; raw: string } & Omit<ExternalLinkDialogProps, 'url'>) {
  const link = parseExternalUrl(raw);
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle');
  const [copied, setCopied] = useState<boolean | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  // The same link opened again starts fresh.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setState('idle');
      setCopied(null);
    }
  }

  const go = async () => {
    setState('opening');
    try {
      await onOpen(link.url);
      if (alive.current) onClose();
    } catch (error) {
      console.warn('[reader] open link', error);
      if (alive.current) setState('failed');
    }
  };
  const copy = async () => {
    const ok = await copyText(link.url);
    if (alive.current) setCopied(ok);
  };

  const mail = link.kind === 'mail';
  const missing = link.kind === 'missing';
  const blocked = missing || link.kind === 'blocked';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      focusHome={focusHome}
      title={
        blocked
          ? 'This link cannot be opened'
          : mail
            ? 'Write an email?'
            : 'Open this link in your browser?'
      }
      description={
        blocked
          ? missing
            ? 'It does not lead to a page of this book. You can copy its address.'
            : 'Folio opens only web and email addresses. You can copy this one instead.'
          : mail
            ? 'This book links to an email address. Your mail app will open.'
            : 'This book links to a website outside Folio.'
      }
      actions={
        <>
          {/* The safe answer has focus: the key that opened the link may still be down. */}
          <Button autoFocus onClick={onClose}>
            {blocked ? 'Close' : 'Cancel'}
          </Button>
          {!blocked && (
            <Button variant="primary" disabled={state === 'opening'} onClick={() => void go()}>
              {mail ? 'Open mail app' : 'Open in browser'}
            </Button>
          )}
        </>
      }
    >
      <div className={styles.link}>
        <div className={styles.linkText}>
          {link.destination && <p className={styles.linkHost}>{link.destination}</p>}
          <p className={styles.linkUrl}>{link.url}</p>
        </div>
        <button
          type="button"
          className={styles.linkCopy}
          aria-label={mail ? 'Copy address' : 'Copy link'}
          title={mail ? 'Copy address' : 'Copy link'}
          onClick={() => void copy()}
        >
          {copied ? (
            <Check size={16} strokeWidth={1.5} aria-hidden />
          ) : (
            <Copy size={16} strokeWidth={1.5} aria-hidden />
          )}
        </button>
      </div>
      <p className={styles.linkStatus} role="status">
        {state === 'failed'
          ? `Windows could not open this ${mail ? 'address' : 'link'}. Copy it and open it yourself.`
          : copied === false
            ? 'Could not copy. Select the address above and press Ctrl+C.'
            : copied
              ? 'Copied'
              : ''}
      </p>
    </Dialog>
  );
}
