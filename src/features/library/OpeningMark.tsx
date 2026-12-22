import { LoaderCircle } from 'lucide-react';
import styles from './OpeningMark.module.css';

/** In place of the progress of a book that takes a while to open. */
export const OpeningMark = () => (
  <span className={styles.opening}>
    <LoaderCircle className={styles.spinner} size={14} strokeWidth={1.5} aria-hidden />
    Opening…
  </span>
);
