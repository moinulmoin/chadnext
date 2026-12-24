import { fetchQuery } from "convex/nextjs";
import { connection } from "next/server";

import { api } from "../../../convex/_generated/api";
import { LoginForm, type SignInOptions } from "@/components/auth/login-form";
import { env } from "@/lib/env";

async function getSignInOptions(): Promise<SignInOptions | null> {
  const url = env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) return null;
  try {
    return await fetchQuery(api.auth.getSignInOptions, {}, { url });
  } catch (error) {
    console.error("Could not load sign-in options", error);
    return null;
  }
}

export default async function LoginPage() {
  await connection();
  return <LoginForm options={await getSignInOptions()} />;
}
