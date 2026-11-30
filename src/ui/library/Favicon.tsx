import { memo, useState } from 'react';
import { Icon } from '../components/Icon';

/** Chrome's favicon cache (needs the "favicon" permission). Falls back to a globe. */
export function faviconUrl(pageUrl: string, size = 32): string {
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', String(size));
  return u.toString();
}

export const Favicon = memo(function Favicon({ url, show }: { url: string; show: boolean }) {
  const [broken, setBroken] = useState(false);
  if (!show || broken || !/^https?:|^file:/.test(url)) return <span className="favicon"><Icon name="globe" size={14} /></span>;
  return <img className="favicon" src={faviconUrl(url)} alt="" width={16} height={16} loading="lazy" decoding="async" onError={() => setBroken(true)} />;
});
