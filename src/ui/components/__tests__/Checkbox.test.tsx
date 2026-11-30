import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Checkbox } from '../Checkbox';

function Controlled({ start = false, indeterminate = false }: { start?: boolean; indeterminate?: boolean }) {
  const [on, setOn] = useState(start);
  return <Checkbox aria-label="Pick" checked={on} indeterminate={indeterminate} onCheckedChange={setOn} />;
}

describe('Checkbox', () => {
  it('is a real checkbox that toggles with a click and with Space', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const box = screen.getByRole('checkbox', { name: 'Pick' });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(box).toBeChecked();
    box.focus();
    await user.keyboard(' ');
    expect(box).not.toBeChecked();
  });

  it('shows the mixed state as a DOM property and to assistive tech', () => {
    render(<Controlled indeterminate />);
    const box = screen.getByRole('checkbox', { name: 'Pick' }) as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    expect(box).toHaveAttribute('aria-checked', 'mixed');
  });

  it('clears the mixed state when it goes away', () => {
    const { rerender } = render(<Checkbox aria-label="Pick" checked={false} indeterminate />);
    rerender(<Checkbox aria-label="Pick" checked indeterminate={false} />);
    const box = screen.getByRole('checkbox', { name: 'Pick' }) as HTMLInputElement;
    expect(box.indeterminate).toBe(false);
    expect(box).toHaveAttribute('aria-checked', 'true');
  });

  it('passes click events through, so callers can read Shift for range selection', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn((e: { shiftKey: boolean }) => e.shiftKey);
    render(<Checkbox aria-label="Pick" checked={false} onClick={onClick} />);
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('checkbox', { name: 'Pick' }));
    expect(onClick).toHaveLastReturnedWith(true);
  });

  it('keeps extra classes alongside its own', () => {
    render(<Checkbox aria-label="Pick" checked={false} className="row-check" />);
    expect(screen.getByRole('checkbox', { name: 'Pick' })).toHaveClass('cb', 'row-check');
  });
});
