export const supportedLanguage = value => value === 'ar' || value === 'en';

// Accept both a browser's ordered locale list and an HTTP Accept-Language header.
export function preferredLanguage(ranges) {
  let best = 'en', weight = 0;
  for (const range of ranges) {
    const match = /^\s*(ar|en)(?:-[a-z0-9]{1,8})*\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(range);
    if (!match) continue;
    const q = Number(match[2] ?? 1);
    if (q > weight) {
      best = match[1].toLowerCase();
      weight = q;
    }
  }
  return best;
}

export function languageCookie(cookies) {
  return /(?:^|;\s*)lord_language=(en|ar)(?:;|$)/.exec(cookies)?.[1];
}
