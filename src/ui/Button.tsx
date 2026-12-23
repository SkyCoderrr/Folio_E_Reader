import type { ButtonHTMLAttributes, Ref } from 'react';
import clsx from 'clsx';
import styles from './kit.module.css';

/** No `title`: a hint is a Tooltip. */
export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  ref?: Ref<HTMLButtonElement>;
}

/** 32 px button; `:active` scales to 0.97 (PRD 6.6). */
export function Button({
  variant = 'secondary',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return <button type={type} className={clsx(styles.btn, styles[variant], className)} {...rest} />;
}
