/**
 * A small text layout on top of pdf-lib, shared by quote and document PDFs. Standard fonts only
 * encode WinAnsi, so other characters become "?" (embedding a Unicode font is a follow-up for
 * non-Latin product titles). Every string is cut to a bounded length before it is measured, so
 * the work per line is bounded whatever the data holds.
 *
 * `line`/`row`/`text` print one line, cut with "…" to fit (quotes). `cells` prints a table row
 * whose cells wrap onto as many lines as they need, so documents print every character the record
 * holds; amounts are never wrapped or cut, but set smaller until they fit.
 */
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";

const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** Text the standard fonts can draw: anything outside WinAnsi becomes "?". */
export function pdfText(s: string): string {
  let out = "";
  for (const ch of s.replace(/[\r\n\t]+/g, " ")) {
    const cp = ch.codePointAt(0)!;
    const ok =
      (cp >= 0x20 && cp <= 0x7e) ||
      (cp >= 0xa0 && cp <= 0xff) ||
      WIN_ANSI_EXTRA.has(ch);
    out += ok ? ch : "?";
  }
  return out;
}

export const MARGIN = 48;
export const PORTRAIT: [number, number] = [612, 792]; // US Letter
export const LANDSCAPE: [number, number] = [792, 612];
const GREY = rgb(0.36, 0.38, 0.42);
const INK = rgb(0.08, 0.09, 0.11);

/** No line shows more than this many characters. */
const MAX_LINE_CHARS = 300;

type LineOptions = {
  size?: number;
  bold?: boolean;
  x?: number;
  grey?: boolean;
  width?: number;
};

type RowOptions = { size?: number; bold?: boolean; grey?: boolean };

export type Cell = {
  text: string;
  /** Left edge, from the left margin. */
  x: number;
  width: number;
  align?: "left" | "right";
  /** An amount: kept on one line and set smaller until it fits, never cut. */
  shrink?: boolean;
};

/** Wrapping considers at most this many characters of a cell (stored fields are shorter). */
export const MAX_CELL_CHARS = 2000;
/** An amount longer than this is not a stored amount; it is cut before it is measured. */
const MAX_AMOUNT_CHARS = 60;
/** The smallest size an amount is set at. */
const MIN_AMOUNT_SIZE = 4;

export class Writer {
  page: PDFPage;
  y: number;
  readonly width: number;
  /** Drawn at the top of every page added from now on (a table's column headings). */
  private header: (() => void) | null = null;
  private drawingHeader = false;

  private constructor(
    private doc: PDFDocument,
    private font: PDFFont,
    private bold: PDFFont,
    private size: [number, number],
  ) {
    this.page = doc.addPage(size);
    this.y = size[1] - MARGIN;
    this.width = size[0] - 2 * MARGIN;
  }

  static async create(
    title: string,
    size: [number, number] = PORTRAIT,
  ): Promise<{ doc: PDFDocument; w: Writer }> {
    const doc = await PDFDocument.create();
    doc.setTitle(pdfText(title));
    doc.setProducer("ClearDuty");
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    return { doc, w: new Writer(doc, font, bold, size) };
  }

  /** A new page when `height` more points would cross the bottom margin. */
  room(height: number) {
    if (this.y - height < MARGIN) {
      this.page = this.doc.addPage(this.size);
      this.y = this.size[1] - MARGIN;
      if (this.header && !this.drawingHeader) {
        this.drawingHeader = true;
        try {
          this.header();
        } finally {
          this.drawingHeader = false;
        }
      }
    }
  }

  /** Repeat `draw` (column headings) at the top of each new page; null stops it. */
  repeatOnNewPage(draw: (() => void) | null) {
    this.header = draw;
  }

  /** The height a page has for content, between the margins. */
  get pageHeight() {
    return this.size[1] - 2 * MARGIN;
  }

  /** `text` cut (with "…") to fit `width`: bisection on a bounded prefix. */
  fit(text: string, size: number, bold: boolean, width: number): string {
    const font = bold ? this.bold : this.font;
    const t = pdfText(text.slice(0, MAX_LINE_CHARS));
    if (font.widthOfTextAtSize(t, size) <= width) return t;
    let lo = 0;
    let hi = t.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (font.widthOfTextAtSize(`${t.slice(0, mid)}…`, size) <= width)
        lo = mid;
      else hi = mid - 1;
    }
    return `${t.slice(0, lo)}…`;
  }

  /** One line of text at the current position, cut to the width it has. */
  line(text: string, opts: LineOptions = {}) {
    const size = opts.size ?? 10;
    const x = opts.x ?? MARGIN;
    const width = opts.width ?? this.size[0] - MARGIN - x;
    const t = this.fit(text, size, !!opts.bold, width);
    this.room(size + 4);
    this.page.drawText(t, {
      x,
      y: this.y - size,
      size,
      font: opts.bold ? this.bold : this.font,
      color: opts.grey ? GREY : INK,
    });
  }

  /** Label on the left, amount on the right, then move down. */
  row(
    label: string,
    amount: string,
    opts: { bold?: boolean; size?: number } = {},
  ) {
    const size = opts.size ?? 10;
    const font = opts.bold ? this.bold : this.font;
    const a = pdfText(amount);
    const aw = font.widthOfTextAtSize(a, size);
    this.line(label, { ...opts, width: this.width - aw - 12 });
    this.page.drawText(a, {
      x: this.size[0] - MARGIN - aw,
      y: this.y - size,
      size,
      font,
      color: INK,
    });
    this.down(size + 5);
  }

  /**
   * `text` as lines that fit `width`: line breaks kept, words wrapped at spaces, a word longer
   * than the line broken. One pass over the characters, adding up each glyph's width (kerning in
   * the standard fonts only tightens text, so a line is never wider than measured here).
   */
  wrap(text: string, size: number, bold: boolean, width: number): string[] {
    const font = bold ? this.bold : this.font;
    const advances = new Map<string, number>();
    const advance = (ch: string) => {
      let a = advances.get(ch);
      if (a === undefined) {
        a = font.widthOfTextAtSize(ch, size);
        advances.set(ch, a);
      }
      return a;
    };
    const lines: string[] = [];
    for (const paragraph of text.slice(0, MAX_CELL_CHARS).split(/\r\n|\r|\n/)) {
      // pdfText leaves only single-unit WinAnsi characters, so indexes are characters.
      const chars = pdfText(paragraph).trimEnd();
      let start = 0;
      if (chars === "") lines.push("");
      while (start < chars.length) {
        let used = 0;
        let i = start;
        let space = -1;
        // Take characters while they fit (always at least one, so every line advances).
        while (i < chars.length) {
          const a = advance(chars[i]);
          if (used + a > width && i > start) break;
          if (chars[i] === " ") space = i;
          used += a;
          i++;
        }
        // Break at the space that overflowed, else after the last space taken, else mid-word.
        const end =
          i >= chars.length || chars[i] === " " || space <= start ? i : space;
        lines.push(chars.slice(start, end).trimEnd());
        start = end;
        while (chars[start] === " ") start++;
      }
    }
    return lines;
  }

  /** The size at which `text` fits `width` on one line: `size`, or smaller. */
  private amountSize(text: string, size: number, bold: boolean, width: number) {
    const w = (bold ? this.bold : this.font).widthOfTextAtSize(text, size);
    if (w <= width) return size;
    return Math.max(MIN_AMOUNT_SIZE, Math.floor((size * width * 10) / w) / 10);
  }

  /** A row laid out: each cell's lines and size, and the row's height. */
  private layout(cells: Cell[], opts: RowOptions) {
    const size = opts.size ?? 9;
    const leading = size + 3;
    const laid = cells.map((c) => {
      if (c.shrink) {
        const t = pdfText(c.text.slice(0, MAX_AMOUNT_CHARS));
        return {
          c,
          lines: [t],
          size: this.amountSize(t, size, !!opts.bold, c.width),
        };
      }
      return { c, lines: this.wrap(c.text, size, !!opts.bold, c.width), size };
    });
    // A row never needs more than a page (the fields stored are far shorter); cut only if so.
    const maxLines = Math.floor((this.pageHeight - 4 * leading) / leading);
    for (const l of laid)
      if (l.lines.length > maxLines) {
        l.lines = l.lines.slice(0, maxLines);
        l.lines[maxLines - 1] = this.fit(
          `${l.lines[maxLines - 1]}…`,
          size,
          !!opts.bold,
          l.c.width,
        );
      }
    const height =
      Math.max(1, ...laid.map((l) => l.lines.length)) * leading + 1;
    return { laid, opts, size, leading, height };
  }

  /**
   * One table row: each cell wrapped to its column (amounts set smaller instead), the row as tall
   * as its tallest cell, on a new page when it does not fit. Then move down.
   */
  cells(cells: Cell[], opts: RowOptions = {}) {
    this.rows([{ cells, opts }]);
  }

  /**
   * Rows that start on the same page (a product and its description), unless together they are
   * taller than a page. Then move down.
   */
  rows(rows: { cells: Cell[]; opts?: RowOptions }[]) {
    const laid = rows.map((r) => this.layout(r.cells, r.opts ?? {}));
    const total = laid.reduce((h, l) => h + l.height, 0);
    if (total <= this.pageHeight / 2) this.room(total);
    for (const row of laid) {
      this.room(row.height);
      const font = row.opts.bold ? this.bold : this.font;
      const color = row.opts.grey ? GREY : INK;
      for (const { c, lines, size: s } of row.laid) {
        if (c.align === "right") {
          lines.forEach((t, i) =>
            this.page.drawText(t, {
              x: MARGIN + c.x + c.width - font.widthOfTextAtSize(t, s),
              y: this.y - row.size - i * row.leading,
              size: s,
              font,
              color,
            }),
          );
        } else if (lines.some((t) => t !== "")) {
          // One call for the whole cell: the lines hold no line breaks of their own (pdfText).
          this.page.drawText(lines.join("\n"), {
            x: MARGIN + c.x,
            y: this.y - row.size,
            lineHeight: row.leading,
            size: s,
            font,
            color,
          });
        }
      }
      this.down(row.height);
    }
  }

  text(
    s: string,
    opts: { size?: number; bold?: boolean; grey?: boolean } = {},
  ) {
    this.line(s, opts);
    this.down((opts.size ?? 10) + 5);
  }

  down(h: number) {
    this.y -= h;
  }
}
