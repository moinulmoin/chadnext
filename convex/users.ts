import { type GenericId, v } from "convex/values";

import { mutation, query } from "./_generated/server";
import { requireViewer } from "./access";

export const getProfile = query({
  args: {},
  returns: v.union(
    v.object({
      _id: v.id("users"),
      name: v.string(),
      email: v.string(),
      picture: v.union(v.string(), v.null()),
    }),
    v.null()
  ),
  handler: async (ctx) => {
    const user = await requireViewer(ctx);

    let pictureUrl: string | null = null;
    if (user.picture?.startsWith("https://")) {
      pictureUrl = user.picture; // OAuth avatar, not an upload.
    } else if (user.picture) {
      pictureUrl = await ctx.storage.getUrl(user.picture as GenericId<"_storage">);
    }

    return {
      _id: user._id,
      name: user.name,
      email: user.email,
      picture: pictureUrl,
    };
  },
});

export const updateProfile = mutation({
  args: {
    name: v.optional(v.string()),
    // null = remove the current picture (the settings page sends exactly this).
    picture: v.optional(v.union(v.id("_storage"), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { _id: userId } = await requireViewer(ctx);

    const updates: {
      name?: string;
      picture?: GenericId<"_storage">;
      updatedAt: number;
    } = {
      updatedAt: Date.now(),
    };

    if (args.name !== undefined && args.name.trim()) {
      updates.name = args.name.trim();
    }

    if (args.picture !== undefined) {
      const user = await ctx.db.get(userId);
      if (user?.picture) {
        try {
          await ctx.storage.delete(user.picture as GenericId<"_storage">);
        } catch {
          // Storage might not exist, continue with update
        }
      }
      if (args.picture === null) {
        // Clear the field (patching undefined removes it).
        updates.picture = undefined;
      } else {
        updates.picture = args.picture;
      }
    }

    await ctx.db.patch(userId, updates);
    return null;
  },
});

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    // Uploads are a free resource — gate them behind auth.
    await requireViewer(ctx);
    // NOTE: `maxSizeBytes` needs a newer convex runtime than installed
    // (1.31.7 takes no options); size limiting lands with the upgrade.
    return await ctx.storage.generateUploadUrl();
  },
});
