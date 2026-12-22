/**
 * Listeners inside the book's own documents. A pointer or wheel event in a section iframe never
 * reaches the app's document, so what the shell needs to know about it has to be read there.
 * `attach` runs once per loaded section document; its cleanup runs when watching stops (a section
 * that is unmounted takes its document and the listeners with it).
 */
export function watchFrames(
  host: HTMLElement,
  attach: (doc: Document, frame: HTMLIFrameElement) => () => void,
): () => void {
  const attached = new Map<HTMLIFrameElement, { doc: Document; stop: () => void }>();
  const watch = (frame: HTMLIFrameElement): void => {
    const doc = frame.contentDocument;
    if (!doc || attached.get(frame)?.doc === doc) return;
    for (const old of attached.keys()) if (!old.isConnected) attached.delete(old);
    attached.set(frame, { doc, stop: attach(doc, frame) });
  };
  const onLoad = (e: Event): void => {
    if (e.target instanceof HTMLIFrameElement) watch(e.target);
  };
  host.addEventListener('load', onLoad, true);
  host.querySelectorAll('iframe').forEach(watch);
  return () => {
    host.removeEventListener('load', onLoad, true);
    attached.forEach(({ stop }) => stop());
    attached.clear();
  };
}
