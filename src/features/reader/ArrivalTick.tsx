import type { CSSProperties } from 'react';
import type { Cue } from './session/arrivalCue';
import styles from './ArrivalTick.module.css';

/** The tick beside the line a jump led to. `shift`: the style of the reading surface it lies over. */
export function ArrivalTick({ cue, shift }: { cue: Cue; shift: CSSProperties | undefined }) {
  return (
    <div className={styles.layer} style={shift} aria-hidden="true">
      <span
        key={cue.id}
        className={styles.tick}
        data-arrival=""
        style={{ left: cue.left, top: cue.top, height: cue.height }}
      />
    </div>
  );
}
