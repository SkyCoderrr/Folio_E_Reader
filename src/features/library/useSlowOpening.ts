import { useLibrary, type Opening } from '../../state/libraryStore';
import { useSlow } from '../reader/useSlow';

/** The book that is being opened, once that takes a while: what was clicked shows the mark. */
export function useSlowOpening(): Opening | null {
  const opening = useLibrary((s) => s.opening);
  return useSlow(!!opening) ? opening : null;
}
