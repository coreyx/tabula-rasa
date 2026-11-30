/**
 * Hand-off for a file dropped anywhere on the dashboard (REQ-15.0.3): the drop overlay parks the file here and opens
 * Import and export, whose import panel takes it on mount. A module slot keeps the File object out of the URL.
 */
let pending: File | null = null;

/** Parks a dropped file for the import panel to pick up. */
export function setPendingImport(file: File): void {
  pending = file;
}

/** Returns the parked file, if any, and clears the slot so it is only imported once. */
export function takePendingImport(): File | null {
  const f = pending;
  pending = null;
  return f;
}
