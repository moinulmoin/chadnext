import { fetchAuthQuery } from "@/lib/auth-server";
import { api } from "../../../../../../convex/_generated/api";

const CONTENT_TYPES = {
  pdf: "application/pdf",
  text: "text/plain; charset=utf-8",
  markdown: "text/plain; charset=utf-8",
};

/**
 * Opens an uploaded file. It is passed on from storage instead of redirecting,
 * because the storage address works for anyone who gets hold of it.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ fileId: string }> },
) {
  const { fileId } = await params;
  const file = await fetchAuthQuery(api.files.getDownload, { fileId }).catch(
    () => null,
  );
  const stored = file && (await fetch(file.url, { cache: "no-store" }));
  if (!stored?.ok) {
    return new Response("This file does not exist, or you cannot see it.", {
      status: 404,
    });
  }
  return new Response(stored.body, {
    headers: {
      "Content-Type": CONTENT_TYPES[file!.kind],
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file!.name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
