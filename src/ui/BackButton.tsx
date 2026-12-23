import { back, useBackLabel } from '../state/navigation';
import { IconButton } from './IconButton';
import { ArrowLeftIcon } from './icons';

/** The arrow of every screen: one step back. */
export function BackButton() {
  return (
    <IconButton label={useBackLabel()} action="dismiss" onClick={back}>
      <ArrowLeftIcon />
    </IconButton>
  );
}
