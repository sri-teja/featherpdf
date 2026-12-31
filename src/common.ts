// Shared by the browser and Node entries.

import { setHookRunner } from './build.ts';
import { fail } from './util.ts';

// Host element names. React accepts strings as element types, so these work
// with React's JSX and with featherpdf's own jsx-runtime alike.
export const Document = 'DOCUMENT';
export const Page = 'PAGE';
export const View = 'VIEW';
export const Text = 'TEXT';
export const Image = 'IMAGE';
export const Link = 'LINK';

export const StyleSheet = { create: <T>(s: T): T => s };

export { Font } from './font.ts';
export { clearImageCache } from './image.ts';
import { loadShaper, setShaperLoader } from './shape.ts';

/**
 * Turn on shaping for Indic, Arabic, Hebrew, Thai and other joined scripts,
 * e.g. `enableShaping(() => import('harfbuzzjs'))` in a bundled web app.
 * Node and native ES modules find harfbuzzjs on their own when it is installed.
 * HarfBuzz is only loaded when a document has such text; this also preloads it.
 */
export const enableShaping = (load?: () => Promise<unknown>): Promise<boolean> => {
  if (load) setShaperLoader(load);
  return Promise.resolve(loadShaper());
};

type Zlib = { zlibSync(d: Uint8Array): Uint8Array; unzlibSync(d: Uint8Array): Uint8Array };
let zlib: (() => Promise<unknown>) | undefined;

/**
 * A stand-in for browsers without CompressionStream (Safari before 16.4),
 * e.g. `enableCompression(() => import('fflate'))`. Loaded only in those browsers.
 */
export const enableCompression = (load: () => Promise<unknown>): void => void (zlib = load);

/** @internal */
export const _zlib = () => zlib?.() as Promise<Zlib> | undefined;

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A filename that is safe on every OS and always ends in .pdf. */
export const safeFilename = (name?: string | null, fallback = 'document'): string => {
  let n = String(name ?? '')
    .normalize('NFC')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (/\.pdf$/i.test(n)) n = n.slice(0, -4).trim();
  if (!n) n = fallback;
  if (RESERVED.test(n)) n = '_' + n;
  if (n.length > 196) n = n.slice(0, 196).trim();
  return n + '.pdf';
};

/** Content-Disposition header value with a plain ASCII fallback and the exact UTF-8 name. */
export const contentDisposition = (filename?: string | null, inline = false): string => {
  const f = safeFilename(filename);
  const ascii = f.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_');
  const utf = encodeURIComponent(f).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${utf}`;
};

/**
 * Let PDF components use hooks (useMemo, useContext, useState's initial value,
 * useId...). Documents render once, so state setters and effects are no-ops.
 */
export const enableHooks = (React: any): void => {
  const i19 = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const i18 = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?.ReactCurrentDispatcher;
  if (!i19 && !i18) fail('enableHooks: pass the React module (React 18 or 19)');
  const get = () => (i19 ? i19.H : i18.current);
  const set = (d: unknown) => (i19 ? (i19.H = d) : (i18.current = d));
  let id = 0;
  const noop = () => {};
  const ctx = (c: any) => c._currentValue;
  const D = {
    readContext: ctx,
    useContext: ctx,
    use: (x: any) => (x && x.$$typeof ? ctx(x) : fail('use(promise) is not supported; load data before rendering')),
    useMemo: (f: () => unknown) => f(),
    useCallback: (f: unknown) => f,
    useState: (i: unknown) => [typeof i === 'function' ? i() : i, noop],
    useReducer: (_r: unknown, a: unknown, init?: (a: unknown) => unknown) => [init ? init(a) : a, noop],
    useRef: (current: unknown) => ({ current }),
    useEffect: noop,
    useLayoutEffect: noop,
    useInsertionEffect: noop,
    useImperativeHandle: noop,
    useDebugValue: noop,
    useId: () => ':p' + (id++).toString(36) + ':',
    useTransition: () => [false, (f: () => void) => f()],
    useDeferredValue: (v: unknown) => v,
    useSyncExternalStore: (_s: unknown, g: () => unknown, gs?: () => unknown) => (gs || g)(),
    useOptimistic: (v: unknown) => [v, noop],
    useActionState: (_a: unknown, s: unknown) => [s, noop, false],
  };
  setHookRunner((f) => {
    const prev = get();
    set(D);
    try {
      return f();
    } finally {
      set(prev);
    }
  });
};
