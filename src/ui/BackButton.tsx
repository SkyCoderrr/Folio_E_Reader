import { back, useBackLabel } from '../state/navigation';
import { IconButton } from './IconButton';
import { ArrowLeftIcon } from './icons';

/** The arrow of every screen: one step back. A double click is one step too. */
export function BackButton({ onClick = back }: { onClick?: () => void }) {
  return (
    <IconButton
      label={useBackLabel()}
      action="dismiss"
      align="start"
      onClick={(e) => e.detail < 2 && onClick()}
    >
      <ArrowLeftIcon />
    </IconButton>
  );
}
