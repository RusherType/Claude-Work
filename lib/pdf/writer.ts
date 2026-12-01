/**
 * A small text layout on top of pdf-lib, shared by quote and document PDFs. Standard fonts only
 * encode WinAnsi, so other characters become "?" (embedding a Unicode font is a follow-up for
 * non-Latin product titles). Every string is cut before it is measured, so the work per line is
 * bounded whatever the data holds.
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

export type Cell = {
  text: string;
  /** Left edge, from the left margin. */
  x: number;
  width: number;
  align?: "left" | "right";
};

export class Writer {
  page: PDFPage;
  y: number;
  readonly width: number;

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
    }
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

  /** One table row: each cell cut to its column, then move down. */
  cells(
    cells: Cell[],
    opts: { size?: number; bold?: boolean; grey?: boolean } = {},
  ) {
    const size = opts.size ?? 9;
    const font = opts.bold ? this.bold : this.font;
    this.room(size + 4);
    for (const c of cells) {
      const t = this.fit(c.text, size, !!opts.bold, c.width);
      const x =
        MARGIN +
        c.x +
        (c.align === "right" ? c.width - font.widthOfTextAtSize(t, size) : 0);
      this.page.drawText(t, {
        x,
        y: this.y - size,
        size,
        font,
        color: opts.grey ? GREY : INK,
      });
    }
    this.down(size + 4);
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
