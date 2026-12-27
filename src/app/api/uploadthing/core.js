import { createUploadthing, UploadThingError } from "uploadthing/server";

import { MEDIA_PURPOSES } from "@/constants/media";

const f = createUploadthing();

export const uploadRouter = {
  userAvatar: f({
    image: {
      maxFileSize: "5MB",
      maxFileCount: 1,
    },
  })
    .middleware(async () => {
      // Resolve the current user using Loghmeh's custom session system.
      // Reject unauthenticated or inactive accounts.

      const user = await getCurrentUploadUser();

      if (!user) {
        throw new UploadThingError("Unauthorized");
      }

      return {
        ownerId: user._id.toString(),
        purpose: MEDIA_PURPOSES.USER_AVATAR,
      };
    })
    .onUploadComplete(async ({ metadata, file }) => {
      await registerUploadedMedia({
        fileKey: file.key,
        ownerId: metadata.ownerId,
        purpose: metadata.purpose,
        mimeType: file.type,
        size: file.size,
      });

      return {
        fileKey: file.key,
      };
    }),

  // Define recipeImage and categoryIcon using the same pattern.
};
