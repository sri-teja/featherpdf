// Shared types. Components are typed as functions so they work in any JSX,
// but at runtime they are plain element names (no component code is shipped).

export type Len = number | `${number}${'' | '%' | 'pt' | 'px' | 'in' | 'mm' | 'cm'}`;
type Align = 'flex-start' | 'center' | 'flex-end' | 'stretch';

export interface Style {
  display?: 'flex' | 'none';
  position?: 'relative' | 'absolute';
  top?: Len; right?: Len; bottom?: Len; left?: Len;
  width?: Len; height?: Len; minWidth?: Len; maxWidth?: Len; minHeight?: Len; maxHeight?: Len;
  margin?: Len | string; marginTop?: Len; marginRight?: Len; marginBottom?: Len; marginLeft?: Len; marginHorizontal?: Len; marginVertical?: Len;
  padding?: Len | string; paddingTop?: Len; paddingRight?: Len; paddingBottom?: Len; paddingLeft?: Len; paddingHorizontal?: Len; paddingVertical?: Len;
  flex?: number | string; flexDirection?: 'row' | 'column' | 'row-reverse' | 'column-reverse'; flexWrap?: 'nowrap' | 'wrap';
  flexGrow?: number; flexShrink?: number; flexBasis?: Len;
  justifyContent?: 'flex-start' | 'center' | 'flex-end' | 'space-between' | 'space-around' | 'space-evenly';
  alignItems?: Align; alignSelf?: Align | 'auto';
  gap?: Len; rowGap?: Len; columnGap?: Len;
  border?: string | number; borderTop?: string | number; borderRight?: string | number; borderBottom?: string | number; borderLeft?: string | number;
  borderWidth?: Len; borderColor?: string; borderStyle?: 'solid' | 'dashed' | 'dotted';
  borderTopWidth?: Len; borderRightWidth?: Len; borderBottomWidth?: Len; borderLeftWidth?: Len;
  borderTopColor?: string; borderRightColor?: string; borderBottomColor?: string; borderLeftColor?: string;
  borderTopStyle?: string; borderRightStyle?: string; borderBottomStyle?: string; borderLeftStyle?: string;
  borderRadius?: Len; borderTopLeftRadius?: Len; borderTopRightRadius?: Len; borderBottomRightRadius?: Len; borderBottomLeftRadius?: Len;
  backgroundColor?: string; opacity?: number; overflow?: 'visible' | 'hidden';
  color?: string; fontFamily?: string | string[]; fontSize?: Len; fontWeight?: number | 'thin' | 'light' | 'normal' | 'medium' | 'semibold' | 'bold' | 'heavy';
  fontStyle?: 'normal' | 'italic' | 'oblique'; lineHeight?: number | string; letterSpacing?: Len;
  textAlign?: 'left' | 'right' | 'center' | 'justify'; textOverflow?: 'ellipsis' | string; whiteSpace?: 'normal' | 'pre' | 'pre-wrap' | 'nowrap'; textDecoration?: 'none' | 'underline' | 'line-through' | 'underline line-through';
  textDecorationColor?: string; textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  objectFit?: 'fill' | 'contain' | 'cover' | 'none' | 'scale-down';
}

export type StyleProp = Style | null | undefined | false | StyleProp[];

export interface PageInfo { pageNumber: number; totalPages: number; subPageNumber: number; subPageTotalPages: number }

interface Base {
  style?: StyleProp;
  /** repeat on every page */
  fixed?: boolean;
  /** start a new page before this element */
  break?: boolean;
  /** false keeps the element on one page */
  wrap?: boolean;
  children?: any;
  key?: string | number | null;
}

export interface Permissions {
  printing?: boolean | 'lowResolution' | 'highResolution';
  modifying?: boolean;
  copying?: boolean;
  annotating?: boolean;
  fillingForms?: boolean;
  contentAccessibility?: boolean;
  documentAssembly?: boolean;
}

export interface SecurityOptions {
  ownerPassword?: string;
  userPassword?: string;
  permissions?: Permissions;
}

export interface DocumentProps extends SecurityOptions {
  title?: string; author?: string; subject?: string; keywords?: string; creator?: string; producer?: string; language?: string;
  children?: any;
}
export type PageSize = 'A3' | 'A4' | 'A5' | 'A6' | 'LETTER' | 'LEGAL' | 'TABLOID' | 'EXECUTIVE' | [number, number] | { width: number; height: number };
export interface PageProps extends Base { size?: PageSize; orientation?: 'portrait' | 'landscape' }
export interface ViewProps extends Base { render?: (p: PageInfo) => any }
export interface TextProps extends Base { render?: (p: PageInfo) => any; maxLines?: number; orphans?: number; widows?: number }
export type ImageSource = string | Uint8Array | ArrayBuffer | Blob | { uri: string; method?: string; headers?: Record<string, string>; body?: any } | (() => any);
export interface ImageProps extends Base { src?: ImageSource; source?: ImageSource }
export interface LinkProps extends Base { src?: string; href?: string }

export declare const Document: (p: DocumentProps) => any;
export declare const Page: (p: PageProps) => any;
export declare const View: (p: ViewProps) => any;
export declare const Text: (p: TextProps) => any;
export declare const Image: (p: ImageProps) => any;
export declare const Link: (p: LinkProps) => any;

export declare const StyleSheet: { create<T extends Record<string, Style>>(s: T): T };

export type FontSrc = string | Uint8Array | ArrayBuffer | (() => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>);
export interface FontSource { src: FontSrc; fontWeight?: number | string; fontStyle?: 'normal' | 'italic' | 'oblique' }
export declare const Font: {
  /** Register a TrueType (.ttf) font. Only the glyphs a document uses are embedded. */
  register(r: { family: string; fonts?: FontSource[] } & Partial<FontSource>): void;
  registerHyphenationCallback(cb?: (word: string) => string[]): void;
  registerEmojiSource(src?: unknown): void;
  clear(): void;
};

export interface RenderOptions {
  /** Becomes the document title when the Document has none, so viewers show it instead of a blob id. */
  filename?: string;
}

/** A filename that is safe on every OS and always ends in .pdf. */
export declare const safeFilename: (name?: string | null, fallback?: string) => string;
/** Content-Disposition value with an ASCII fallback and the exact UTF-8 filename. */
export declare const contentDisposition: (filename?: string | null, inline?: boolean) => string;
/** Let PDF components use hooks. Pass the React module. */
export declare const enableHooks: (React: unknown) => void;
/** Drop prepared images kept between renders. */
export declare const clearImageCache: () => void;

/**
 * Turn on shaping for Indic, Arabic, Hebrew, Thai and other joined scripts,
 * e.g. `enableShaping(() => import('harfbuzzjs'))` in a bundled web app.
 * Node finds harfbuzzjs on its own when installed. Also preloads it.
 */
export declare function enableShaping(load?: () => Promise<unknown>): Promise<boolean>;

/**
 * A stand-in for browsers without CompressionStream (Safari before 16.4),
 * e.g. `enableCompression(() => import('fflate'))`. Loaded only in those browsers.
 */
export declare function enableCompression(load: () => Promise<unknown>): void;
