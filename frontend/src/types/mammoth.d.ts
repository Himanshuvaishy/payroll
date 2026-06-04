// Minimal ambient declaration for the mammoth browser entry — we
// only use `extractRawText({arrayBuffer})` which returns a Promise
// with a `value` string (and a `messages` array we don't read).
// Added 2026-06-04 for the DOCX → PDF client-side conversion path
// on /admin/templates/[id]/page.tsx.
declare module "mammoth/mammoth.browser" {
  export function extractRawText(input: {
    arrayBuffer: ArrayBuffer;
  }): Promise<{ value: string; messages?: unknown[] }>;
  export function convertToHtml(input: {
    arrayBuffer: ArrayBuffer;
  }): Promise<{ value: string; messages?: unknown[] }>;
}
