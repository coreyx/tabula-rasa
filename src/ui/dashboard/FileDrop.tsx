/**
 * Whole-page file drop for the dashboard (REQ-15.0.3, AC 15.4). Dragging a file over any part of the page shows an
 * overlay; dropping it hands the file to the import panel, which previews it before anything changes. Without this,
 * Chrome would open the dropped file and navigate away from the dashboard.
 */
import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { t } from '../i18n';

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');

/** Listens on the window for file drags; calls `onFile` with the first dropped file. */
export function FileDropOverlay({ onFile }: { onFile: (file: File) => void }) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    // dragenter/dragleave fire for every child element crossed, so count them to know when the drag really left.
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const overPage = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) onFile(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', overPage);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', overPage);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [onFile]);

  return (
    <div className="file-drop" aria-live="polite">
      {over && (
        <div className="file-drop-overlay">
          <div className="file-drop-card">
            <Icon name="upload" size={28} />
            <strong>{t('dropToImport', 'Drop the file to import it')}</strong>
            <span>{t('dropToImportHelp', 'You’ll see what’s in it before anything changes.')}</span>
          </div>
        </div>
      )}
    </div>
  );
}
