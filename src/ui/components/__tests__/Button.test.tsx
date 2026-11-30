import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button, IconButton, buttonClass } from '../Button';

describe('Button', () => {
  it('defaults to type="button" so it never submits a form', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    render(
      <form onSubmit={(e) => onSubmit(e.nativeEvent)}>
        <Button>Go</Button>
      </form>,
    );
    expect(screen.getByRole('button', { name: 'Go' })).toHaveAttribute('type', 'button');
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('maps variant and size to one set of class names', () => {
    render(
      <Button variant="primary" size="sm" className="extra">
        Save
      </Button>,
    );
    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('btn', 'btn-sm', 'btn-primary', 'extra');
  });

  it('builds the same classes for links and labels styled as buttons', () => {
    expect(buttonClass()).toBe('btn');
    expect(buttonClass('danger-quiet', 'sm')).toBe('btn btn-sm btn-danger-quiet');
  });

  it('forwards clicks and the disabled state', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Run</Button>);
    await user.click(screen.getByRole('button', { name: 'Run' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} disabled>
        Run
      </Button>,
    );
    await user.click(screen.getByRole('button', { name: 'Run' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('IconButton', () => {
  it('is named by its aria-label and shows the on and danger states', () => {
    render(
      <IconButton aria-label="Star" on danger aria-pressed>
        *
      </IconButton>,
    );
    const b = screen.getByRole('button', { name: 'Star' });
    expect(b).toHaveClass('icon-btn', 'on', 'danger');
    expect(b).toHaveAttribute('type', 'button');
    expect(b).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves out the state classes when they are off', () => {
    render(<IconButton aria-label="Close">x</IconButton>);
    expect(screen.getByRole('button', { name: 'Close' }).className).toBe('icon-btn');
  });
});
