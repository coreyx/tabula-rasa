import { useEffect, useRef, type InputHTMLAttributes, type MouseEvent, type ChangeEvent } from 'react';
import './checkbox.css';

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  checked: boolean;
  /** Shown as a dash: some, not all, of what this box stands for is selected. */
  indeterminate?: boolean;
  onCheckedChange?: (checked: boolean, event: ChangeEvent<HTMLInputElement>) => void;
  onClick?: (event: MouseEvent<HTMLInputElement>) => void;
}

/**
 * The one checkbox used across every page. It stays a real `<input type="checkbox">` so keyboard,
 * screen readers and labels work as usual; only its look is drawn in the bold square style.
 */
export function Checkbox({ checked, indeterminate = false, onCheckedChange, className, ...rest }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  // `indeterminate` exists only as a DOM property, never as an attribute, so it has to be set by hand.
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      {...rest}
      ref={ref}
      type="checkbox"
      className={'cb' + (className ? ' ' + className : '')}
      checked={checked}
      aria-checked={indeterminate ? 'mixed' : checked}
      onChange={(e) => onCheckedChange?.(e.target.checked, e)}
    />
  );
}
