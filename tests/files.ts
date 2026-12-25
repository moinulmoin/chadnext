import type { Id } from "../convex/_generated/dataModel";
import type { Scope } from "../convex/membership";
import type { setup } from "./convex";

type Test = ReturnType<typeof setup>;

/** A file that has been read, without uploading it. */
export async function storeFile(
  t: Test,
  { workspaceId, userId }: Scope,
  name: string,
  text: string,
  { page }: { page?: number } = {},
): Promise<{ fileId: Id<"files"> }> {
  return await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([text]));
    const fileId = await ctx.db.insert("files", {
      workspaceId,
      userId,
      name,
      kind: name.endsWith(".pdf") ? "pdf" : "text",
      size: text.length,
      storageId,
      status: "ready",
    });
    await ctx.db.insert("filePassages", {
      workspaceId,
      fileId,
      position: 0,
      text,
      page,
    });
    return { fileId };
  });
}

/** A small, valid PDF with one line of text on each page. "" makes a blank one. */
export function makePdf(pages: string[]): string {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((text, i) => {
      const content = text ? `BT /F1 12 Tf 72 720 Td (${text}) Tj ET` : "";
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

/** One page that says "Hidden", encrypted with the password "secret". */
export const lockedPdf = () =>
  Uint8Array.from(
    atob(
      [
        "JVBERi0xLjMKJZOMi54gUmVwb3J0TGFiIEdlbmVyYXRlZCBQREYgZG9jdW1lbnQgKG9wZW5zb3VyY2UpCjEgMCBvYmoKPDwKL0Yx",
        "IDIgMCBSCj4+CmVuZG9iagoyIDAgb2JqCjw8Ci9CYXNlRm9udCAvSGVsdmV0aWNhIC9FbmNvZGluZyAvV2luQW5zaUVuY29kaW5n",
        "IC9OYW1lIC9GMSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQKPj4KZW5kb2JqCjMgMCBvYmoKPDwKL0NvbnRlbnRzIDggMCBS",
        "IC9NZWRpYUJveCBbIDAgMCAyMDAgMTAwIF0gL1BhcmVudCA3IDAgUiAvUmVzb3VyY2VzIDw8Ci9Gb250IDEgMCBSIC9Qcm9jU2V0",
        "IFsgL1BERiAvVGV4dCAvSW1hZ2VCIC9JbWFnZUMgL0ltYWdlSSBdCj4+IC9Sb3RhdGUgMCAvVHJhbnMgPDwKCj4+IAogIC9UeXBl",
        "IC9QYWdlCj4+CmVuZG9iago0IDAgb2JqCjw8Ci9QYWdlTW9kZSAvVXNlTm9uZSAvUGFnZXMgNyAwIFIgL1R5cGUgL0NhdGFsb2cK",
        "Pj4KZW5kb2JqCjUgMCBvYmoKPDwKL0F1dGhvciAoOD9xXDAxMlwyMTdcMjMxXDIyMVwzNzdcMDMxKSAvQ3JlYXRpb25EYXRlIChc",
        "MDM1ayxUXDMwNFwzMDJcMzE3XDI3MFhcMzYzXDMxNVwyMjZcMzAwXDMyM1wyNjZtYFwzNTNCXDI3Nj9cMjcxXDAyMikgL0NyZWF0",
        "b3IgKDg/cVwwMTJcMjE3XDIzMVwyMjFcMzc3XDAzMSkgL0tleXdvcmRzICgpIC9Nb2REYXRlIChcMDM1ayxUXDMwNFwzMDJcMzE3",
        "XDI3MFhcMzYzXDMxNVwyMjZcMzAwXDMyM1wyNjZtYFwzNTNCXDI3Nj9cMjcxXDAyMikgL1Byb2R1Y2VyIChcMDEzNG5cMDEzXDIw",
        "NFwyMDBcMjYyXDM1M1wwMTBcMzQ2XDI1NFwzNDFcMjY1XDMwNVwzMTA1XClcMjUxXDAyM1wzNTN2XDI1MVwwMzBcMDE3XDM0NVJc",
        "MzE1UjlcMjUzXDIzNFwzMDJcMjIzXDAwN2ZcMzMyKSAKICAvU3ViamVjdCAoLD9tXDAyNFwyMjNcMjI3XDIyN1wzNTRcMDAzXDI0",
        "M1wyMzApIC9UaXRsZSAoLD9qXDAxNVwyMDJcMjMwXDIzM1wzNTYpIC9UcmFwcGVkIC9GYWxzZQo+PgplbmRvYmoKNiAwIG9iago8",
        "PAovRmlsdGVyIC9TdGFuZGFyZCAvTyA8OTJGRTBGNDQ1NEFENEM5NjQ0NjkzRjMzQzA3Q0I1NEY1ODdEQ0UxRTI2ODJGRTlFQ0VB",
        "NjEwN0ExRUY2MzBERD4gL1AgLTQgL1IgMiAvVSA8QjkxN0QzQThDQjgyMTY5M0JFNTY3NkU0MjJGQkMwOThFOEY3RDY2Q0M5MThB",
        "QkVFQTk2ODdBNUE4MkE0NkU1RD4gL1YgMQo+PgplbmRvYmoKNyAwIG9iago8PAovQ291bnQgMSAvS2lkcyBbIDMgMCBSIF0gL1R5",
        "cGUgL1BhZ2VzCj4+CmVuZG9iago4IDAgb2JqCjw8Ci9GaWx0ZXIgWyAvQVNDSUk4NURlY29kZSAvRmxhdGVEZWNvZGUgXSAvTGVu",
        "Z3RoIDk2Cj4+CnN0cmVhbQomog1vHYLL9lbcQrDG/7Ah2wfSOAlVnX4ATlgauD7wnGikE8+f1KMqktsT1qlOUk8vzlOq3XqyrK0/",
        "aeOD5L3CfRVXNYJoxV2/DDa2nbI7FnPUAOm1oDnaNghsN5hUg1xlbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA5CjAwMDAwMDAwMDAg",
        "NjU1MzUgZiAKMDAwMDAwMDA2MSAwMDAwMCBuIAowMDAwMDAwMDkyIDAwMDAwIG4gCjAwMDAwMDAxOTkgMDAwMDAgbiAKMDAwMDAw",
        "MDM5MiAwMDAwMCBuIAowMDAwMDAwNDYwIDAwMDAwIG4gCjAwMDAwMDA5NjYgMDAwMDAgbiAKMDAwMDAwMTE2MSAwMDAwMCBuIAow",
        "MDAwMDAxMjIwIDAwMDAwIG4gCnRyYWlsZXIKPDwKL0VuY3J5cHQgNiAwIFIKL0lEIApbPDhlN2U1MzU4ZjVhMzVhNTgyYWNjMzgx",
        "ZjgwODEwN2Y2Pjw4ZTdlNTM1OGY1YTM1YTU4MmFjYzM4MWY4MDgxMDdmNj5dCiUgUmVwb3J0TGFiIGdlbmVyYXRlZCBQREYgZG9j",
        "dW1lbnQgLS0gZGlnZXN0IChvcGVuc291cmNlKQoKL0luZm8gNSAwIFIKL1Jvb3QgNCAwIFIKL1NpemUgOQo+PgpzdGFydHhyZWYK",
        "MTQwNQolJUVPRgo=",
      ].join(""),
    ),
    (char) => char.charCodeAt(0),
  );
