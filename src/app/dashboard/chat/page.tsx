import { redirect } from "next/navigation";

/** Sigma is next to every page now. Keeps old links to the chat working. */
export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { q } = await searchParams;
  const params = new URLSearchParams({ chat: "new" });
  if (typeof q === "string") params.set("q", q);
  redirect(`/dashboard?${params}`);
}
