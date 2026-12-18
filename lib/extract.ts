import * as cheerio from "cheerio";
import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";

const CONTENT_SELECTORS = ["main", "article", '[role="main"]'];
const STRIP_SELECTORS = [
  "script",
  "style",
  "noscript",
  "nav",
  "header",
  "footer",
  "aside",
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
];

export const PDF_MIME = "application/pdf";
export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const TEXT_MIME = "text/plain";
export const MARKDOWN_MIME = "text/markdown";

export const SUPPORTED_MIME_TYPES = new Set([
  PDF_MIME,
  DOCX_MIME,
  TEXT_MIME,
  MARKDOWN_MIME,
]);

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: PDF_MIME,
  docx: DOCX_MIME,
  txt: TEXT_MIME,
  md: MARKDOWN_MIME,
  markdown: MARKDOWN_MIME,
};

// Browsers report markdown inconsistently ("", "text/markdown",
// "text/x-markdown", or "text/plain"), so the extension decides when it is one
// we know, and the reported type is only a fallback. Returns null if neither
// identifies a supported type.
export function resolveMimeType(
  reportedType: string,
  filename: string
): string | null {
  const extension = filename.includes(".")
    ? filename.split(".").pop()!.toLowerCase()
    : "";
  const byExtension = MIME_BY_EXTENSION[extension];
  if (byExtension) return byExtension;
  if (reportedType === "text/x-markdown") return MARKDOWN_MIME;
  return SUPPORTED_MIME_TYPES.has(reportedType) ? reportedType : null;
}

function decodeText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  // fatal: a file that isn't valid text fails here instead of being ingested
  // as replacement characters.
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

export async function extractText(
  buffer: ArrayBuffer,
  mimeType: string
): Promise<string> {
  if (mimeType === PDF_MIME) {
    const { text } = await extractPdfText(new Uint8Array(buffer), {
      mergePages: true,
    });
    return text;
  }

  if (mimeType === DOCX_MIME) {
    const result = await mammoth.extractRawText({
      buffer: Buffer.from(buffer),
    });
    return result.value;
  }

  // Markdown is kept as written: the syntax carries structure the model reads.
  if (mimeType === TEXT_MIME || mimeType === MARKDOWN_MIME) {
    return decodeText(buffer);
  }

  throw new Error(`Unsupported MIME type: "${mimeType}"`);
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export async function extractFromUrl(
  url: string
): Promise<{ text: string; title: string }> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; OYSABot/1.0)" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const html = await res.text();
  const $ = cheerio.load(html);

  const title = $("title").first().text().trim() || url;

  $(STRIP_SELECTORS.join(",")).remove();

  for (const selector of CONTENT_SELECTORS) {
    const text = normalizeWhitespace($(selector).text());
    if (text.length >= 100) {
      return { text, title };
    }
  }

  const bodyText = normalizeWhitespace($("body").text());
  if (!bodyText) {
    throw new Error("Could not extract readable content from the page.");
  }
  return { text: bodyText, title };
}
