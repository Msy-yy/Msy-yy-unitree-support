import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import { reportLabels, type CaseReport, type ReportFields } from "./report";

const blue = rgb(0.06, 0.32, 0.83),
  ink = rgb(0.09, 0.15, 0.23),
  muted = rgb(0.3, 0.39, 0.49);
const width = 595,
  height = 842,
  left = 46,
  lineWidth = width - 2 * left;
const latin =
  /^[\x20-\x7e\xa0-\xff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026]*$/;
// Export uses only the reviewed in-memory draft. No network fonts, image URLs,
// hidden metadata, source documents, or original (pre-edit) state.
export async function makeReportPdf(report: CaseReport) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle("Unitree support report");
  doc.setAuthor("Unitree Support");
  let page: PDFPage,
    y = 0;
  function nextPage() {
    page = doc.addPage([width, height]);
    const n = doc.getPageCount();
    page.drawText("UNITREE", {
      x: left,
      y: height - 55,
      size: 16,
      font: bold,
      color: ink,
    });
    page.drawText("SUPPORT REPORT", {
      x: left + 90,
      y: height - 54,
      size: 11,
      font: bold,
      color: blue,
    });
    page.drawText(report.created.slice(0, 16).replace("T", " ") + " UTC", {
      x: width - left - 108,
      y: height - 54,
      size: 10,
      font: regular,
      color: muted,
    });
    page.drawLine({
      start: { x: left, y: height - 72 },
      end: { x: width - left, y: height - 72 },
      color: blue,
      thickness: 1.3,
    });
    page.drawText(
      "Customer copy    /    Review personal details before sharing",
      { x: left, y: 32, size: 9, font: regular, color: muted },
    );
    page.drawText("Page " + n, {
      x: width - left - 42,
      y: 32,
      size: 9,
      font: bold,
      color: muted,
    });
    y = height - 105;
  }
  function need(points: number) {
    if (y - points < 55) nextPage();
  }
  function heading(title: string) {
    need(47);
    page.drawText(title, { x: left, y, size: 12, font: bold, color: blue });
    y -= 18;
  }
  // Browser font fallback keeps mixed-script input visible without embedding
  // downloaded fonts. Ordinary English lines remain searchable PDF text.
  let canvas: HTMLCanvasElement | undefined;
  function localCanvas() {
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.width = lineWidth * 3;
      canvas.height = 48;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Cannot render this text in your browser.");
    ctx.font = "33px sans-serif";
    return ctx;
  }
  const measure = (s: string) =>
    latin.test(s)
      ? regular.widthOfTextAtSize(s, 11)
      : localCanvas().measureText(s).width / 3;
  async function drawLine(text: string) {
    need(16);
    if (latin.test(text))
      page.drawText(text, { x: left, y, size: 11, font: regular, color: ink });
    else {
      const c = localCanvas();
      c.fillStyle = "#ffffff";
      c.fillRect(0, 0, c.canvas.width, c.canvas.height);
      c.fillStyle = "#18263b";
      c.fillText(text, 0, 36);
      const line = await doc.embedPng(c.canvas.toDataURL("image/png"));
      page.drawImage(line, { x: left, y: y - 4, width: lineWidth, height: 16 });
    }
    y -= 16;
  }
  async function textBlock(text: string) {
    for (const source of text.replace(/\r\n?/g, "\n").split("\n")) {
      let current = "";
      if (!source.trim()) {
        y -= 7;
        continue;
      }
      for (const token of source.trim().split(/\s+/)) {
        const candidate = current ? current + " " + token : token;
        if (measure(candidate) <= lineWidth) {
          current = candidate;
          continue;
        }
        if (current) await drawLine(current);
        current = "";
        for (const glyph of token) {
          if (measure(current + glyph) > lineWidth) {
            await drawLine(current);
            current = "";
          }
          current += glyph;
        }
      }
      if (current) await drawLine(current);
    }
    y -= 12;
  }
  nextPage();
  for (const key of Object.keys(reportLabels) as (keyof ReportFields)[]) {
    const value = report.fields[key].trim();
    if (!value) continue;
    heading(reportLabels[key]);
    await textBlock(value);
  }
  for (const image of report.images) {
    const picture = image.src.startsWith("data:image/jpeg;")
      ? await doc.embedJpg(image.src)
      : await doc.embedPng(image.src);
    const size = picture.scaleToFit(lineWidth, 530);
    need(size.height + 32);
    heading("Customer image  /  Message " + image.turn);
    page!.drawImage(picture, {
      x: left,
      y: y - size.height,
      width: size.width,
      height: size.height,
    });
    y -= size.height + 24;
  }
  return doc.save();
}
