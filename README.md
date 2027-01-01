# featherpdf

The lightest PDF generator for JavaScript. Write documents in JSX with the
components you know from react-pdf, and get small files back, fast, in the
browser and on Node.

- **23 KB gzipped** in the browser (20 KB if you only use the built-in fonts).
  react-pdf is 464 KB.
- **4-23x faster** than react-pdf, pdfmake and jsPDF on the same document,
  and about 1-5 ms when you render the same layout again.
- **Small files.** Images are sized to how big they print, JPEG metadata is
  removed, fonts are cut down to the letters you use, and the file structure
  itself is compressed.
- **No dependencies.** Compression comes from the platform (`CompressionStream`
  in browsers, `zlib` on Node), so nothing is bundled for it.
- **Filenames that work.** Downloads, new tabs, uploads and Express responses
  all carry the name you choose, never `blob` or a random id.

```bash
npm install featherpdf
```

## Example

```jsx
import { Document, Page, View, Text, Image, StyleSheet } from 'featherpdf';

const s = StyleSheet.create({
  page: { padding: 40, fontSize: 10 },
  row: { flexDirection: 'row', borderBottom: '1 solid #e6e4de', paddingVertical: 5 },
});

const Report = ({ items }) => (
  <Document title="Monthly report">
    <Page size="A4" style={s.page}>
      <Image src="/logo.png" style={{ width: 120 }} />
      {items.map((it) => (
        <View key={it.id} style={s.row} wrap={false}>
          <Text style={{ flex: 1 }}>{it.name}</Text>
          <Text style={{ width: 70, textAlign: 'right' }}>{it.total}</Text>
        </View>
      ))}
      <Text fixed style={{ position: 'absolute', bottom: 20, left: 0, right: 0, textAlign: 'center' }}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </Page>
  </Document>
);
```

### In the browser

```js
import { download, open, toFile, toBlob } from 'featherpdf';

await download(<Report items={items} />, 'Report – March 2026'); // saves "Report – March 2026.pdf"
open(<Report items={items} />, 'Report – March 2026');            // new tab titled with the name
const file = await toFile(<Report items={items} />, 'report');    // File named "report.pdf"
form.append('file', file);                                        // the server sees "report.pdf", not "blob"
```

Call `open` inside the click handler: the tab opens straight away, so popup
blockers allow it, and fills in when the PDF is ready.

### On Node and Express

```js
import { renderToBuffer, sendPdf } from 'featherpdf';

app.get('/reports/:id.pdf', async (req, res) => {
  const items = await loadItems(req.params.id);
  await sendPdf(res, <Report items={items} />, `Report ${req.params.id}`, { inline: true });
});

const buffer = await renderToBuffer(<Report items={items} />);
```

`sendPdf` sets `Content-Type`, `Content-Length` and a `Content-Disposition`
header that keeps non-English names intact (`filename*=UTF-8''…`) with a
plain fallback for old clients. Use `contentDisposition(name)` to build the
header yourself.

No React on your server? Use featherpdf's own JSX runtime by setting
`"jsxImportSource": "featherpdf"` in `tsconfig.json`, or the
`/** @jsxImportSource featherpdf */` comment. Same markup, no React.

## Moving from react-pdf

Change the import. `Document`, `Page`, `View`, `Text`, `Image`, `Link`,
`StyleSheet`, `Font.register`, `pdf()`, `renderToBuffer`, `renderToStream`
and `renderToFile` keep their react-pdf names and behaviour, and so does the
default export: `ReactPDF.render(<Doc />, filePath)` writes a file on Node.
`PDFViewer`, `PDFDownloadLink`, `BlobProvider` and `usePDF` come from
`featherpdf/react` (1 KB).

Style objects are read once and the result is reused on every render, so a
500-row table costs little more than one row. Create a new style object
instead of changing an existing one between renders.

Components are called as plain functions, without the React reconciler (that
alone is 255 KB of react-pdf). Context works. If your PDF components use hooks,
turn them on once:

```js
import React from 'react';
import { enableHooks } from 'featherpdf';
enableHooks(React); // useMemo, useContext, useId… work; setState and effects do nothing in a PDF
```

## PDF passwords and permissions

Set `ownerPassword` on the document to encrypt the saved PDF with AES-256
(Standard security handler revision 6). To require a password when opening
the file, also supply a distinct `userPassword`. Without a user password
anyone can read the document.

```jsx
<Document ownerPassword={ownerPassword}
  permissions={{ printing: 'highResolution', copying: true, contentAccessibility: true }}>
  <Page><Text>Invoice</Text></Page>
</Document>
```

With protection enabled, omitted permissions default to denied. Printing
accepts `'lowResolution'` or `'highResolution'`. The other flags are
`modifying`, `copying`, `annotating`, `fillingForms`, `contentAccessibility`
and `documentAssembly`. A permissions object requires an owner password.
Passwords are normalized with NFKC and limited to 127 UTF-8 bytes.

PDF readers decide whether to enforce permissions. The canvas preview uses
the original document and these flags apply only to the PDF file. For a
private owner password generate the PDF on the server. Browser encryption
requires Web Crypto on HTTPS or localhost.

## Fonts

The built-in fonts (Helvetica, Times, Courier) cost nothing: every viewer has
them. Custom `.ttf` fonts are cut down to the glyphs each document uses, so a
400 KB font file adds a few KB to the PDF.

**Fallback lists.** Give `fontFamily` a list, and each character uses the
first font that has it. A name in another script, or a currency sign the main
font lacks, no longer prints as empty boxes, and only the glyphs used are
embedded.

```js
style={{ fontFamily: ['Inter', 'Noto Sans Devanagari', 'Noto Sans Arabic'] }}
style={{ fontFamily: 'Helvetica, Rupee' }} // CSS-style strings work too
```

To do this for a whole document without touching its styles, and load a font
only when some text needs it, return the families to try from a callback:

```js
Font.registerFallback((text, family) => (/[\u0b80-\u0bff]/.test(text) ? ['Noto Sans Tamil'] : undefined));
```

A letter that no font has prints as a dot.

**₹ with the built-in fonts.** They have no ₹, so featherpdf ships a
one-glyph font drawn to match Helvetica digits, regular and bold, about 0.9 KB
each:

```js
import { rupee } from 'featherpdf/rupee';
Font.register(rupee);
style={{ fontFamily: ['Helvetica', 'Rupee'] }} // "Total ₹1,234.50" embeds ~1 KB of font
```

**Scripts that join or reorder letters** (Devanagari, Bengali, Gujarati,
Tamil, Telugu, Kannada, Malayalam, Odia, Arabic, Hebrew, Thai and others) are
shaped with HarfBuzz, the engine in Chrome and Android. Install it alongside:

```bash
npm install harfbuzzjs
```

It is loaded only when a document contains such text, so other documents
never pay for its ~175 KB. Node finds it on its own. In a bundled web app,
point to it once so your bundler can split it into its own chunk:

```js
import { enableShaping } from 'featherpdf';
enableShaping(() => import('harfbuzzjs'));
```

Shaped words are cached, and right-to-left lines are ordered with numbers and
Latin words kept left-to-right. Text stays selectable and searchable. Call
`await enableShaping()` before `renderSync` if a document needs shaping.

**Safari before 16.4** has no `CompressionStream`. To support it, install
[fflate](https://github.com/101arrowz/fflate) and point to it. Other browsers
never load it:

```js
import { enableCompression } from 'featherpdf';
enableCompression(() => import('fflate'));
```

**Trim font files once.** Many font files carry scripts you never print. Cut
them down ahead of time with [fontTools](https://github.com/fonttools/fonttools)
and load the smaller file; it parses faster and downloads faster:

```bash
pyftsubset Inter.ttf --unicodes="U+0020-007E,U+00A0-00FF,U+2013-2026,U+20AC,U+20B9" \
  --layout-features='*' --no-hinting --output-file=Inter-latin.ttf
```

Add the ranges you need (for example `U+0900-097F,U+200C-200D,U+25CC` for
Devanagari) and keep `--layout-features='*'` so shaping still works. A 452 KB
multi-script Latin font becomes 74 KB this way.

In browsers, fetch fonts when a document needs them rather than bundling
them, and serve `.ttf` files with brotli compression: they download about as
small as `.woff2`, and featherpdf needs no decoder.

## Previews that work on phones

Browsers on phones don't show PDFs inline: Android Chrome offers a download,
and iPhone Safari shows only the first page. So `PDFViewer` picks how to show
the document:

- **Desktop browsers:** the browser's own PDF viewer, with zoom, print and
  search.
- **Phones and tablets:** featherpdf draws the pages itself on `<canvas>`.
  It uses the same layout and the same font files as the PDF, so lines break
  in the same places and every word sits where the PDF puts it. No PDF is
  built, so it's quick: two pages draw in about 1-2 ms.

```jsx
import { PDFViewer } from 'featherpdf/react';

<PDFViewer style={{ width: '100%', height: 600 }}>
  <Invoice />
</PDFViewer>

<PDFViewer mode="canvas" filename="order.pdf">…</PDFViewer> // always draw it ourselves ('native': always the browser's)
```

If the document can't be drawn, printed or downloaded, `onError` gets the
error, so you can show something else. Without it the error goes to the console.

```jsx
<PDFViewer onError={(error) => setFailed(true)}>…</PDFViewer>
```

Print uses the page's `window.print()`. Where that can't print the page, such as
a desktop shell that replaces it, `onPrint` gets the finished PDF instead:

```jsx
<PDFViewer mode="canvas" onPrint={(pdf, filename) => printInShell(pdf, filename)}>…</PDFViewer>
```

The canvas view has its own toolbar, like a browser's PDF viewer:

- thumbnails sidebar and the file name
- page number: type one and press Enter to jump there
- zoom in and out, and one button that switches between fit to width and
  fit to page
- rotate, download and print
- a ⋮ menu with rotate both ways, two-page view and document properties
  (including the file size, worked out only when the dialog is opened)

Ctrl/⌘ + scroll, trackpad pinch and Ctrl/⌘ `+` `-` `0` zoom too; Ctrl/⌘ `\`
switches the fit. It opens at fit to width; `zoom={1}` opens it at 100%, or smaller
if the page would not fit the width. Print works on phones as well: the pages are drawn at print
resolution and only they are printed. `showToolbar={false}` hides the toolbar.

Over each page sits an invisible text layer, placed word by word where the
canvas drew it. Text can be selected and copied, the browser's find works,
screen readers can read it, and links are clickable.

Long documents stay quick: only pages near the view are drawn (and pages far
away free their memory), and zooming redraws just those pages. A 46-page
document opens in about 45 ms and zooms in about 15 ms.

The preview code (8 KB gzipped) loads only when it's used. Without React,
`featherpdf/preview` has:

- `mountViewer(el, doc, { filename, onPrint })`: the whole viewer with its toolbar
  inside `el`; returns `{ update, zoomIn, zoomOut, fit, goTo, rotate, twoPage,
  print, download, destroy }`.
- `printDoc(doc)`: print without showing anything.
- `toPages(doc, { width })`: a `<div>` per page with the text layer.
- `toCanvases(doc, { width })`: bare canvases.

## What makes the files small

| | |
|---|---|
| Images sized to print | Each image is downsampled to 300 DPI of the size it's drawn at (`dpi` option). A 4000 px phone photo shown 6 cm wide becomes about 700 px. Browsers do this with their own image engine. On Node it uses `sharp` if your app has it installed, and otherwise leaves the image as is. |
| JPEG copied, not re-encoded | JPEGs that are already small enough go in byte for byte, minus EXIF, XMP, colour profiles, embedded thumbnails and comments. Photos a phone stored sideways are turned upright. |
| PNG copied when opaque | PDF reads PNG's own compressed rows, so opaque PNGs aren't decoded at all. Transparent PNGs are split into colour and alpha once. A fully opaque alpha channel is dropped, and grey-only images are stored as one channel. |
| Each image stored once | The same picture used on every page is stored once. Prepared images are cached between renders, so a logo on 10,000 documents is processed once. |
| Fonts subset | Only the letters a document uses are embedded, without hinting. A custom font typically adds 3-15 KB. The built-in fonts (Helvetica, Times, Courier) add nothing. |
| Compact structure | PDF 1.5 object and cross-reference streams, one shared resource dictionary, and the shortest drawing operators. A one-page text document is about 1 KB. |

Output is deterministic: the same input gives the same bytes, so files can be
cached and compared.

## Benchmarks

The same two-page document in each library: a logo with transparency, a
1200x800 photo, a custom TrueType font in regular and bold, a table and page
numbers. Node 22 on an Apple Silicon Mac. Run `npm run bench` and
`npm run bundles` to reproduce. The PDFs are written to `bench/out/` so you
can compare them.

**Browser bundle** (esbuild, minified; React not counted)

| library | minified | gzip |
|---|---|---|
| @react-pdf/renderer 4.9 | 1268 KB | 464 KB |
| pdfmake 0.3 (without its usual 800 KB font file) | 869 KB | 321 KB |
| jsPDF 4.2 + jspdf-autotable 5.0 | 834 KB | 256 KB |
| **featherpdf** | **53 KB** | **23 KB** |

**Render time** (median)

| rows | pages | react-pdf | pdfmake | jsPDF + autotable | featherpdf | featherpdf, same layout again |
|---|---|---|---|---|---|---|
| 10 | 1 | 19 ms | 35 ms | 44 ms | **4.8 ms** | **1.1 ms** |
| 40 | 2 | 41 ms | 36 ms | 46 ms | **4.8 ms** | **1.3 ms** |
| 200 | 7 | 251 ms | 61 ms | 65 ms | **11 ms** | **5.1 ms** |

featherpdf's first render of a new photo also spends about 50 ms
downsampling it. That happens once per image and size, and is cached. Pass
`dpi: false` to skip it.

**File size**

| rows | react-pdf | pdfmake | jsPDF + autotable | featherpdf (images as given) | featherpdf |
|---|---|---|---|---|---|
| 10 | 402 KB | 402 KB | 447 KB | 370 KB | **89 KB** |
| 40 | 406 KB | 407 KB | 450 KB | 372 KB | **90 KB** |
| 200 | 424 KB | 431 KB | 467 KB | 380 KB | **98 KB** |

A text-only page with the built-in font: react-pdf 4.8 KB, featherpdf 1.7 KB.
With a custom font: 19.7 KB and 5.1 KB (`node bench/sizes.ts`).

## API

| | Browser | Node |
|---|---|---|
| `render(doc, opts?)` | `Promise<Uint8Array>` | `Promise<Uint8Array>` |
| `toBlob(doc, opts?)` | `Promise<Blob>` | |
| `toFile(doc, filename)` | named `File` for uploads | |
| `download(doc, filename)` | saves the file | |
| `open(doc, filename)` | new tab titled `filename` | |
| `renderToBuffer(doc, opts?)` | | `Promise<Buffer>` |
| `renderSync(doc, opts?)` | | `Buffer`, without awaiting (local fonts and images only) |
| `renderToStream`, `renderToFile` | | react-pdf compatible |
| `sendPdf(res, doc, filename, { inline })` | | Express / Node http |
| `safeFilename(name)`, `contentDisposition(name, inline)` | both | both |

`download`, `open` and `toFile` also accept bytes or a Blob you already have.

Options: `filename` (becomes the document title when it has none, so viewers
show it instead of an id), `dpi` (default 300, `false` to keep images
untouched), `quality` (JPEG quality for downsampled photos, default 0.85).

Image sources: URL, data URL, file path (Node), `Uint8Array`, `ArrayBuffer`,
`Blob`, `{ uri, method, headers, body }`, or a function returning one. JPEG
and PNG. An image that fails to load is skipped with a warning, so the rest
of the document still renders.

## What's supported

- **Layout:** flexbox (`flexDirection`, `flexWrap`, `flexGrow`, `flexShrink`, `flexBasis`,
  `justifyContent`, `alignItems`, `alignSelf`, `gap`, min/max sizes),
  absolute and relative positioning, percentages, `pt` / `in` / `mm` / `cm`.
- **Box styles:** margin, padding, borders (per side, solid, dashed or
  dotted, rounded), background, opacity, `overflow: hidden`.
- **Text:** font family, size, weight and style; colour; alignment including
  justify; line height; letter spacing; underline and line-through; text
  transform; nested styled text; inline links; `maxLines` with
  `textOverflow: 'ellipsis'`; `whiteSpace`; font fallback lists; shaping for
  complex scripts and right-to-left text. For long words, return the permitted
  parts with `Font.registerHyphenationCallback(word => Array.from(word))`.
  Call it with no argument to restore ordinary wrapping.
- **Pages:** sizes A3-A6, Letter, Legal, Tabloid, Executive or custom;
  landscape; automatic page breaks; `break`; `wrap={false}`; `fixed`
  headers and footers; `render` props with page numbers; orphans and widows.
- **Document:** title, author, subject, keywords, creator, language.

Not yet: `Svg`, `Canvas` and `Note`; emoji images; internal
links; `.otf`/`.woff` fonts (use `.ttf`); interlaced PNGs; full Unicode bidi
(right-to-left lines use a simpler word-level ordering). Open an issue if you need one of these.

## Development

```bash
npm test          # node --test, no build needed
npm run build     # dist/ + size report
npm run bench     # featherpdf vs react-pdf, pdfmake and jsPDF
```

## Licence and name

MIT. See [LICENSE](LICENSE).

"featherpdf" and its logo are not covered by the licence. Forks and
redistributions should use a different name.
