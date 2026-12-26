"use client";

import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../convex/_generated/api";

const CHATS_LISTED = 30;

/** The newest chats, or undefined while they load. */
export function useChats() {
  const { data } = useQuery(
    convexQuery(api.sigma.listThreads, {
      paginationOpts: { numItems: CHATS_LISTED, cursor: null },
    }),
  );
  return data?.page;
}
