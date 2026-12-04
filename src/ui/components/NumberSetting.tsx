/** A whole-number setting with its allowed range: saved when the field loses focus or Enter is pressed, if valid. */
import { useEffect, useId, useState } from 'react';
import { t } from '../i18n';

export function NumberSetting({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const n = Number(draft);
  const valid = draft.trim() !== '' && Number.isFinite(n) && n >= min && n <= max;
  const commit = () => {
    if (valid && Math.round(n) !== value) onChange(Math.round(n));
    else if (!valid) setDraft(String(value));
  };
  return (
    <div className="v-setting v-setting-col">
      <label htmlFor={id} className="v-setting-label">
        {label}
      </label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        value={draft}
        aria-invalid={!valid}
        aria-describedby={id + '-h'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <p id={id + '-h'} className="v-sub">
        {hint ? hint + ' ' : ''}
        {t('seRange', 'From $1 to $2.', [min, max])}
      </p>
    </div>
  );
}
