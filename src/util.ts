// Small helpers. Async only where the platform forces it: on Node every step
// stays synchronous, so a render never waits on the event loop for nothing.

export type P<T> = T | Promise<T>;

export const isP = (x: unknown): x is Promise<unknown> =>
  !!x && typeof (x as { then?: unknown }).then === 'function';

export const then = <T, R>(x: P<T>, f: (v: T) => P<R>): P<R> =>
  isP(x) ? (x as Promise<T>).then(f) : f(x as T);

export const all = <T>(xs: P<T>[]): P<T[]> =>
  xs.some(isP) ? Promise.all(xs) : (xs as T[]);

/** Shortest PDF number: integers as is, otherwise 2 decimals, no leading zero. */
export const num = (x: number): string => {
  if (Number.isInteger(x)) return '' + x;
  const r = Math.round(x * 100) / 100;
  const s = '' + r;
  if (r === 0) return '0';
  if (r > 0 && r < 1) return s.slice(1);
  if (r < 0 && r > -1) return '-' + s.slice(2);
  return s;
};

const NB = (globalThis as any).Buffer;
export const latin1 = (s: string): Uint8Array => {
  if (NB) return NB.from(s, 'latin1'); // Node: native copy
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};

export const concat = (parts: Uint8Array[]): Uint8Array => {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  n = 0;
  for (const p of parts) out.set(p, n), (n += p.length);
  return out;
};

/** A PDF text string: plain literal when ASCII, UTF-16BE hex otherwise. */
export const pdfText = (s: string): string => {
  if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, '\\$&') + ')';
  let h = '<FEFF';
  for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0');
  return h + '>';
};

/** FNV-1a over every byte: images are keyed by content, so a collision would swap pictures. */
export const fnv = (b: Uint8Array): number => {
  let h = 2166136261;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619);
  return h >>> 0;
};

export const fail = (msg: string): never => {
  throw new Error('featherpdf: ' + msg);
};
