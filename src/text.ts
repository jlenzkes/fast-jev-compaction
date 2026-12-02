/**
 * String cuts that never split a surrogate pair. `slice` counts UTF-16 units,
 * so a cut inside an emoji leaves half of it behind: a lone surrogate, which
 * Jev refuses with `400 "Request contains invalid Unicode text"` and which
 * this plugin would otherwise also write into the compacted history (upstream
 * issue #128, fixes #132 and #110). The runtime is plain ES2023, which has no
 * `String.prototype.toWellFormed`, so these work by code unit.
 */

function isHigh(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** The first `n` UTF-16 units of `text`, one fewer when the cut would split a pair. */
export function headOf(text: string, n: number): string {
  if (n <= 0) return '';
  if (text.length <= n) return text;
  return text.slice(0, isHigh(text.charCodeAt(n - 1)) && isLow(text.charCodeAt(n)) ? n - 1 : n);
}

/** The last `n` UTF-16 units of `text`, one fewer when the cut would split a pair. */
export function tailOf(text: string, n: number): string {
  if (n <= 0) return '';
  if (text.length <= n) return text;
  const start = text.length - n;
  return text.slice(isLow(text.charCodeAt(start)) && isHigh(text.charCodeAt(start - 1)) ? start + 1 : start);
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** `text` with every lone surrogate replaced by U+FFFD, as `toWellFormed` would. */
export function wellFormed(text: string): string {
  return text.replace(LONE_SURROGATE, '�');
}
