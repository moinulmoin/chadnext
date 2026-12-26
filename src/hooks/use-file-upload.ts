"use client";

import { useState } from "react";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../convex/_generated/api";
import { subscriptionPlans } from "@/config/subscription";
import { authClient } from "@/lib/auth-client";
import { errorMessage } from "@/lib/utils";

export const ACCEPTED_FILES = ".pdf,.txt,.md,.markdown";

export type Upload = {
  key: string;
  name: string;
  /** 0 to 100. */
  progress: number;
  /** Why it was refused. */
  error?: string;
  /** Set once the server has it. */
  fileId?: string;
};

/** Sends files to the server, which decides whether they are kept. */
export function useFileUpload() {
  const { data } = useQuery(convexQuery(api.files.list, {}));
  const [uploads, setUploads] = useState<Upload[]>([]);

  const update = (key: string, change: Partial<Upload>) =>
    setUploads((current) =>
      current.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );

  const uploadOne = async (key: string, file: File) => {
    if (!data) return;
    try {
      // The server checks this too, but only after the whole file was sent.
      const plan = subscriptionPlans[data.plan];
      if (file.size > plan.files.mbPerFile * 1024 * 1024) {
        throw new Error(
          `This file is too large. The ${plan.name} plan allows ${plan.files.mbPerFile} MB per file.`,
        );
      }
      const { data: auth } = await authClient.convex.token();
      if (!auth?.token) throw new Error("Sign in again to upload files.");
      const fileId = await send(data.uploadUrl, auth.token, file, (progress) =>
        update(key, { progress }),
      );
      update(key, { progress: 100, fileId });
    } catch (error) {
      update(key, { error: errorMessage(error, "The upload failed.") });
    }
  };

  return {
    canUpload: data !== undefined,
    uploads,
    upload: async (files: Iterable<File>) => {
      const added = Array.from(files, (file) => ({
        key: crypto.randomUUID(),
        file,
      }));
      setUploads((current) => [
        ...current.filter(({ error }) => !error),
        ...added.map(({ key, file }) => ({ key, name: file.name, progress: 0 })),
      ]);
      for (const { key, file } of added) await uploadOne(key, file);
    },
    dismiss: (key: string) =>
      setUploads((current) => current.filter((item) => item.key !== key)),
  };
}

/** `fetch` cannot report progress. */
function send(
  url: string,
  token: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `${url}?name=${encodeURIComponent(file.name)}`);
    request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.responseType = "json";
    request.upload.onprogress = ({ loaded, total }) =>
      onProgress(total ? Math.round((loaded / total) * 100) : 0);
    request.onerror = () =>
      reject(new Error("The upload was interrupted. Try again."));
    request.onload = () => {
      const body = request.response as { fileId?: string; message?: string } | null;
      if (request.status === 200 && body?.fileId) resolve(body.fileId);
      else reject(new Error(body?.message ?? "The upload failed."));
    };
    request.send(file);
  });
}
