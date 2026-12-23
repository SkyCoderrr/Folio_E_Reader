import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Maximize, Minimize, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useOverlay } from '../../state/overlayStore';
import { focusHomeOnClose } from '../../ui/closeFocus';
import { IconButton } from '../../ui/IconButton';
import {
  clampView,
  fitScale,
  maxScale,
  zoomAt,
  type Size,
  type Stage as Room,
  type View,
} from './zoomMath';
import { useLast } from './useLast';
import styles from './ImageViewer.module.css';

export interface ViewerImage {
  /** Same-origin blob: or data: URL. */
  src: string;
  alt: string;
  /** A drawing (SVG): fits the window whatever its nominal size. */
  vector?: boolean;
}
export interface ImageViewerProps {
  /** null = closed. */
  image: ViewerImage | null;
  onClose: () => void;
  /** Where focus goes on close: the reading surface. */
  focusHome?: () => HTMLElement | null;
}

const STEP = 1.5;
const PAN_PX = 80;
/** Toolbar height with its margins (ImageViewer.module.css). */
const TOOLBAR_PX = 68;

/**
 * Full-window picture under the title bar (which stays usable). Wheel or +/- zooms, dragging or the
 * arrow keys move, double-click switches between whole picture and close-up, Escape or a click
 * beside the picture closes.
 */
export function ImageViewer({
  image: current,
  onClose,
  focusHome,
}: ImageViewerProps) {
  const open = current !== null;
  const image = useLast(current);
  useOverlay(useId(), 'modal', open, onClose); // what is opened from the title bar takes its place
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => !next && onClose()}
      modal="trap-focus"
      disablePointerDismissal
    >
      <Dialog.Portal>
        {image && (
          <Viewer
            key={image.src}
            image={image}
            onClose={onClose}
            focusHome={focusHome}
          />
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Viewer({
  image,
  onClose,
  focusHome,
}: Pick<ImageViewerProps, 'onClose' | 'focusHome'> & { image: ViewerImage }) {
  /** Has the focus from the start and hears every key, also those of the toolbar buttons. */
  const popup = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [room, setRoom] = useState<Room>({ width: 1, height: 1 });
  /** null = fitted: follows the window size. */
  const [zoomed, setZoomed] = useState<View | null>(null);
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () =>
      setRoom({ width: el.clientWidth, height: el.clientHeight, bottom: TOOLBAR_PX });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = natural ? fitScale(natural, room, image.vector) : 1;
  const view: View = natural
    ? clampView(zoomed ?? { scale: fit, x: 0, y: 0 }, natural, room)
    : { scale: 1, x: 0, y: 0 };
  const isFit = !zoomed || Math.abs(view.scale - fit) < 1e-3;
  // Event handlers outside React's render (native wheel) read the latest geometry here.
  const latest = useRef({ view, natural, room, fit });
  useEffect(() => {
    latest.current = { view, natural, room, fit };
  });

  const zoomTo = useCallback((scale: number | ((v: View) => number), px = 0, py = 0) => {
    const { natural: size, room: r, fit: f } = latest.current;
    if (!size) return;
    setZoomed((current) => {
      const v = clampView(current ?? { scale: f, x: 0, y: 0 }, size, r);
      const next = zoomAt(v, typeof scale === 'function' ? scale(v) : scale, px, py, size, r, f);
      return next.scale <= f * 1.001 ? null : next;
    });
  }, []);
  const pan = useCallback((dx: number, dy: number) => {
    const { natural: size, room: r } = latest.current;
    if (size) setZoomed((v) => v && clampView({ ...v, x: v.x + dx, y: v.y + dy }, size, r));
  }, []);
  const fromCentre = (clientX: number, clientY: number): [number, number] => {
    const box = stage.current!.getBoundingClientRect();
    return [clientX - box.left - box.width / 2, clientY - box.top - box.height / 2];
  };
  /** Real pixels, or a clear close-up when those are no larger than the fitted picture. */
  const closeUp = Math.max(1, fit * 2.5);
  const toggle = (px = 0, py = 0) => (isFit ? zoomTo(closeUp, px, py) : setZoomed(null));

  useEffect(() => {
    const el = stage.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); // not passive: the page behind must not scroll or zoom
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      // A trackpad pinch arrives as Ctrl+wheel with small deltas.
      const rate = e.ctrlKey && Math.abs(px) < 50 ? 0.01 : 0.0018;
      zoomTo((v) => v.scale * Math.exp(-px * rate), ...fromCentre(e.clientX, e.clientY));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomTo]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    if (!pointers.current.size) moved.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    stage.current?.setPointerCapture?.(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => {
    const last = pointers.current.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    if (!moved.current && Math.hypot(dx, dy) < 4) return; // a click, not a drag
    moved.current = true;
    setDragging(true);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const was = Math.hypot(last.x - other.x, last.y - other.y);
      const is = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (was > 0)
        zoomTo(
          (v) => (v.scale * is) / was,
          ...fromCentre((e.clientX + other.x) / 2, (e.clientY + other.y) / 2),
        );
      pan(dx / 2, dy / 2);
    } else pan(dx, dy);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const up = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (!pointers.current.size) setDragging(false);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.metaKey) return;
    const act: Record<string, () => void> = {
      '+': () => zoomTo((v) => v.scale * STEP),
      '=': () => zoomTo((v) => v.scale * STEP),
      '-': () => zoomTo((v) => v.scale / STEP),
      '0': () => setZoomed(null),
      '1': () => zoomTo(1),
      ArrowLeft: () => pan(PAN_PX, 0),
      ArrowRight: () => pan(-PAN_PX, 0),
      ArrowUp: () => pan(0, PAN_PX),
      ArrowDown: () => pan(0, -PAN_PX),
    };
    const run = act[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };

  // The second click of a double-click on the page lands here, on whatever is now under the pointer.
  const opening = useRef(true);
  const endOpening = (e: ReactMouseEvent) => {
    if (opening.current && e.detail > 1) {
      e.preventDefault();
      e.stopPropagation();
    } else opening.current = false;
  };

  // Not `disabled`: a button that turns itself off would drop the focus, and the keys with it.
  const off = (when: boolean) => (when ? true : undefined);
  const percent = Math.round((image.vector ? view.scale / fit : view.scale) * 100);
  return (
    <Dialog.Popup
      ref={popup}
      className={styles.viewer}
      aria-label={image.alt ? `Picture: ${image.alt}` : 'Picture'}
      initialFocus={popup}
      finalFocus={() => focusHomeOnClose(popup.current, focusHome)}
      onKeyDown={onKey}
      onClickCapture={endOpening}
      onDoubleClickCapture={endOpening}
    >
      <div
        ref={stage}
        className={styles.stage}
        data-zoomed={!isFit}
        data-dragging={dragging}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={(e) => {
          if (moved.current) return;
          // Pointer capture retargets the click to the stage: ask the geometry.
          const [x, y] = fromCentre(e.clientX, e.clientY);
          const inside =
            natural &&
            Math.abs(x - view.x) <= (natural.width * view.scale) / 2 &&
            Math.abs(y - view.y) <= (natural.height * view.scale) / 2;
          if (!inside) onClose();
        }}
        onDoubleClick={(e) => toggle(...fromCentre(e.clientX, e.clientY))}
      >
        {failed ? (
          <p className={styles.message} role="alert">
            This picture could not be shown.
          </p>
        ) : (
          <img
            className={styles.image}
            src={image.src}
            alt={image.alt}
            draggable={false}
            data-ready={natural !== null}
            style={
              natural
                ? {
                    width: natural.width,
                    height: natural.height,
                    transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
                  }
                : undefined
            }
            onLoad={(e) => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              // A drawing without a size of its own reports 0: any 3:2 box shows it whole.
              setNatural({ width: naturalWidth || 600, height: naturalHeight || 400 });
            }}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <div className={styles.toolbar} role="toolbar" aria-label="Picture">
        <IconButton
          label="Zoom out"
          shortcut="-"
          aria-disabled={off(!natural || isFit)}
          onClick={() => zoomTo((v) => v.scale / STEP)}
        >
          <ZoomOut size={20} strokeWidth={1.5} aria-hidden />
        </IconButton>
        {natural && !image.vector ? (
          <IconButton
            className={styles.percentButton}
            label={`Actual size, ${natural.width} × ${natural.height}`}
            shortcut="1"
            aria-disabled={off(percent === 100)}
            onClick={() => zoomTo(1)}
          >
            <output className={styles.percent} aria-label="Zoom">
              {percent}%
            </output>
          </IconButton>
        ) : (
          <output className={styles.percent} aria-label="Zoom">
            {natural ? `${percent}%` : ''}
          </output>
        )}
        <IconButton
          label="Zoom in"
          shortcut="+"
          aria-disabled={off(!natural || view.scale >= maxScale(fit) * 0.999)}
          onClick={() => zoomTo((v) => v.scale * STEP)}
        >
          <ZoomIn size={20} strokeWidth={1.5} aria-hidden />
        </IconButton>
        <IconButton
          label={isFit ? 'Enlarge' : 'Whole picture'}
          shortcut={isFit ? undefined : '0'}
          aria-disabled={off(!natural)}
          onClick={() => toggle()}
        >
          {isFit ? (
            <Maximize size={18} strokeWidth={1.5} aria-hidden />
          ) : (
            <Minimize size={18} strokeWidth={1.5} aria-hidden />
          )}
        </IconButton>
        <span className={styles.divider} aria-hidden />
        <IconButton label="Close" shortcut="Esc" align="end" onClick={onClose}>
          <X size={20} strokeWidth={1.5} aria-hidden />
        </IconButton>
      </div>
    </Dialog.Popup>
  );
}
