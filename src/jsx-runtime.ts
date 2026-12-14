// JSX without React: set "jsxImportSource": "featherpdf" and write the same
// <Document>/<Page>/<View> markup on a server that has no React installed.

export const Fragment = Symbol.for('react.fragment');

export const jsx = (type: unknown, props: Record<string, unknown>, key?: unknown) => ({ type, props, key });
export const jsxs = jsx;
export const jsxDEV = jsx;
