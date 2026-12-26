"use client";

import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

/**
 * Transparency panel: everything Sigma remembers about the user, with
 * one-click delete. Nothing is stored that isn't shown here.
 */
export function SigmaMemories() {
  const memoriesQuery = useQuery(api.sigma.listMemories, {});
  const deleteMemory = useMutation(api.sigma.deleteMemory);

  const memories = memoriesQuery ?? [];

  const handleDelete = async (memoryId: Id<"sigmaMemories">) => {
    try {
      await deleteMemory({ memoryId });
      toast.success("Forgotten");
    } catch (error) {
      toast.error(errorMessage(error, "It could not be removed."));
    }
  };

  return (
    <Tile className="sm:p-8">
      <h2 className="text-lg font-semibold">What Sigma remembers about you</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Your name and preferences, when you mention them in a chat. Nothing is
        kept that is not listed here.
      </p>
      {memoriesQuery === undefined ? null : memories.length === 0 ? (
        <p className="mt-4 text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="mt-3 divide-y border-y">
          {memories.map((memory) => (
            <li
              key={memory._id}
              className="flex items-center justify-between gap-4 py-2"
            >
              <span className="min-w-0 wrap-anywhere">{memory.content}</span>
              <Button
                variant="ghost"
                aria-label={`Forget "${memory.content}"`}
                onClick={() => handleDelete(memory._id)}
              >
                Forget
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}
