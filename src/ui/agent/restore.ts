/**
 * Restoring the library from a snapshot on behalf of the user, as the Backups page does: the current library is kept
 * in a manual snapshot first, then the snapshot replaces the library through this page's store, so Undo reverses it.
 * Used by "Restore to before this" in Agent access settings and by the recovery notice (REQ-7.0.3, REQ-7.0.4).
 */
import { getSnapshot, pruneSnapshots, snapshotToState, takeSnapshot } from '../../core/snapshots';
import type { Store } from '../../core/store';

/**
 * Replaces the library with the snapshot stored at `ts`, recorded as one undoable change named `label`.
 * Resolves false, changing nothing, when that snapshot is no longer kept or can't be read; rejects when the
 * restore itself fails.
 */
export async function restoreSnapshot(
  store: Store,
  ts: number,
  label: string,
  snapshotLimit: number,
): Promise<boolean> {
  const snap = await getSnapshot(ts);
  const next = snap && snapshotToState(snap);
  if (!next) return false;
  // Keep the library as it is now too, so it can be got back after the undo history moves on.
  await takeSnapshot('manual');
  await pruneSnapshots(snapshotLimit);
  await store.replaceAll(label, next);
  return true;
}
