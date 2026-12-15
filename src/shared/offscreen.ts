/** Messages to the offscreen document (clipboard, PDF parsing). */
export type OffscreenRequest =
  | { target: 'offscreen'; type: 'clipboard'; text: string }
  | { target: 'offscreen'; type: 'pdf'; url: string; maxPages: number; maxChars: number };

export type OffscreenResponse = { ok: true; value: unknown } | { ok: false; error: string };

export interface PdfText {
  pages: string[];
  numPages: number;
  truncated: boolean;
  title: string;
}
