/**
 * Two elements can stand for the same folder (its row in the Folders pane and its chip above the group list). Each
 * must stay a drop target on its own: when they shared one id, the one registered last replaced the other, and
 * unmounting it removed the target for both, so a sub-folder's row stopped taking dropped groups.
 */
import { useDndContext } from '@dnd-kit/core';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DndProvider, useDragItem } from '../dnd/DndProvider';

/** An element that can be dragged as, and dropped on, folder `f`, like a folder row or a sub-folder chip. */
function FolderTarget({ label }: { label: string }) {
  const dnd = useDragItem({ type: 'folder', id: 'f' }, { type: 'folder', id: 'f' });
  return <div ref={dnd.setNodeRef}>{label}</div>;
}

/** Lists the ids of the registered drop targets that stand for folder `f`, so the test can count them. */
function RegisteredTargets() {
  const { droppableContainers } = useDndContext();
  const ids = [...droppableContainers.values()]
    .filter((c) => c.data.current?.type === 'folder' && c.data.current?.id === 'f' && c.node.current)
    .map((c) => String(c.id));
  return <output data-testid="targets">{ids.join('|')}</output>;
}

/** Renders the row, and the chip only when `withChip` is set, inside one drag-and-drop context. */
function Page({ withChip }: { withChip: boolean }) {
  return (
    <DndProvider onDrop={() => undefined} renderOverlay={() => null}>
      <FolderTarget label="row" />
      {withChip && <FolderTarget label="chip" />}
      <RegisteredTargets />
    </DndProvider>
  );
}

const targets = () => (screen.getByTestId('targets').textContent ?? '').split('|').filter(Boolean);

describe('drag-and-drop ids', () => {
  it('keeps two elements for the same folder as separate drop targets', () => {
    render(<Page withChip />);
    expect(targets()).toHaveLength(2);
    expect(new Set(targets()).size).toBe(2);
  });

  it('keeps the remaining element a drop target when the other unmounts', () => {
    const { rerender } = render(<Page withChip />);
    rerender(<Page withChip={false} />);
    expect(targets()).toHaveLength(1);
  });
});
