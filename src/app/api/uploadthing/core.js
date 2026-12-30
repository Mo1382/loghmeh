import { createUploadthing, UploadThingError } from "uploadthing/server";

import { MEDIA_MIME_TYPES, MEDIA_PURPOSES } from "@/constants/media";

import { assertAdmin } from "@/lib/auth/guards";

import { getCurrentUser } from "@/lib/auth/session-resolver";

import { registerUploadedMediaAsset } from "@/services/media.service";

import AppError from "@/lib/errors/AppError";
import { ERROR_CODES } from "@/constants/error-codes";

async function assertUploadAdmin(currentUser) {
  try {
    return await assertAdmin(currentUser);
  } catch (error) {
    if (error instanceof AppError && error.code === ERROR_CODES.FORBIDDEN) {
      throw new UploadThingError("شما مجوز انجام این کار را ندارید.");
    }

    throw error;
  }
}

/**
 * ============================================================================
 * UploadThing Configuration
 * ============================================================================
 */

const f = createUploadthing();

/**
 * ============================================================================
 * Image Upload Route Factory
 * ============================================================================
 */

/**
 * Create an authenticated image upload route.
 *
 * Every route:
 * - Accepts one image.
 * - Limits the file size to 5 MB.
 * - Resolves the owner through Loghmeh's custom Session system.
 * - Registers the completed upload through Media Service.
 *
 * Admin-only routes additionally verify the User's current administrator role.
 */
function createImageUploadRoute(purpose, { adminOnly = false } = {}) {
  return f({
    image: {
      maxFileSize: "5MB",
      maxFileCount: 1,
    },
  })
    .middleware(async ({ files }) => {
      const hasUnsupportedFileType = files.some(
        ({ type }) =>
          !MEDIA_MIME_TYPES.includes(
            typeof type === "string" ? type.trim().toLowerCase() : type
          )
      );

      if (hasUnsupportedFileType) {
        throw new UploadThingError("فرمت تصویر انتخاب‌شده پشتیبانی نمی‌شود.");
      }

      const currentUser = await getCurrentUser();

      if (!currentUser) {
        throw new UploadThingError(
          "برای بارگذاری تصویر ابتدا وارد حساب کاربری خود شوید."
        );
      }

      const user = adminOnly
        ? await assertUploadAdmin(currentUser)
        : currentUser;

      return {
        ownerId: user._id.toString(),
        purpose,
      };
    })
    .onUploadComplete(async ({ metadata, file }) => {
      await registerUploadedMediaAsset({
        fileKey: file.key,
        ufsUrl: file.ufsUrl,
        ownerId: metadata.ownerId,
        purpose: metadata.purpose,
        mimeType: file.type,
        size: file.size,
      });

      return {
        fileKey: file.key,
      };
    });
}

/**
 * ============================================================================
 * Upload Router
 * ============================================================================
 */

export const uploadRouter = {
  userAvatar: createImageUploadRoute(MEDIA_PURPOSES.USER_AVATAR),

  recipeImage: createImageUploadRoute(MEDIA_PURPOSES.RECIPE_IMAGE),

  categoryIcon: createImageUploadRoute(MEDIA_PURPOSES.CATEGORY_ICON, {
    adminOnly: true,
  }),
};
