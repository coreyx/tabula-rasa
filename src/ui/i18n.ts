/**
 * i18n: every user-visible string goes through t(key, english, subs). `npm run i18n` extracts all calls into
 * public/_locales/en/messages.json, so translations only need new _locales/<lang>/messages.json files.
 */
export function t(key: string, english: string, subs?: (string | number)[]): string {
  let msg = '';
  try {
    msg = chrome.i18n.getMessage(key, subs?.map(String));
  } catch {
    msg = '';
  }
  if (!msg) {
    msg = english;
    subs?.forEach((s, i) => (msg = msg.split('$' + (i + 1)).join(String(s))));
  }
  return msg;
}

/** "1 tab" / "5 tabs" style plurals (English rules; locales can override both keys). */
export function plural(n: number, keyOne: string, one: string, keyMany: string, many: string, subs: (string | number)[] = []): string {
  return n === 1 ? t(keyOne, one, [n, ...subs]) : t(keyMany, many, [n.toLocaleString(), ...subs]);
}
