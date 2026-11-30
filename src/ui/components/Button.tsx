import { forwardRef, type ButtonHTMLAttributes } from 'react';

export type ButtonVariant = 'default' | 'primary' | 'danger' | 'danger-quiet' | 'ghost' | 'ghost-inverse';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `danger` is a filled red button for the destructive choice in a dialog; `danger-quiet` only colours the text. */
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
}

/** Builds the class list for a text button, so a `<label>` styled as a button can share it. */
export function buttonClass(variant: ButtonVariant = 'default', size: 'md' | 'sm' = 'md', extra?: string): string {
  return ['btn', size === 'sm' && 'btn-sm', variant !== 'default' && 'btn-' + variant, extra].filter(Boolean).join(' ');
}

/** A text button. Defaults to `type="button"` so it never submits a form by accident. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant, size, className, type = 'button', ...rest }, ref) {
  return <button {...rest} ref={ref} type={type} className={buttonClass(variant, size, className)} />;
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Icon-only buttons have no visible text, so a name for screen readers is required. */
  'aria-label': string;
  /** Turns red on hover: for delete and remove. */
  danger?: boolean;
  /** Pressed look, e.g. a filled star. */
  on?: boolean;
}

/** A square button holding only an icon. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ danger, on, className, type = 'button', ...rest }, ref) {
  const cls = ['icon-btn', danger && 'danger', on && 'on', className].filter(Boolean).join(' ');
  return <button {...rest} ref={ref} type={type} className={cls} />;
});
