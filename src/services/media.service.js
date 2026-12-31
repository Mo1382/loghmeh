import "server-only";

import {
  attachUploadedMediaAsset,
  createMediaAsset,
  findAttachedRecipeImageMediaAssets,
  findAttachedUserAvatarMediaAssets,
  findMediaAssetByFileKey,
  findMediaAssetById,
  findExpiredUploadedMediaAssets,
  findMediaAssetsPendingDeletion,
  markExpiredUploadedMediaAssetDeletePending,
  markMediaAssetDeletePending as markMediaAssetDeletePendingRepository,
  markMediaAssetDeleted,
} from "@/repositories/media.repository";

import { findActiveUserById } from "@/repositories/user.repository";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_LIMITS,
  MEDIA_MIME_TYPES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

import AppError from "@/lib/errors/AppError";

import { ERROR_CODES } from "@/constants/error-codes";

import { requireActiveAuthenticatedUser } from "@/lib/auth/guards";

import { assertEnum } from "@/lib/validation/enum";

import { assertValidObjectId } from "@/lib/validation/object-id";

import { utapi } from "@/lib/uploadthing/utapi";

/**
 * ============================================================================
 * Constants
 * ============================================================================
 */

/**
 * Map each media purpose to its expected attachment entity type.
 */
const EXPECTED_ENTITY_TYPES = Object.freeze({
  [MEDIA_PURPOSES.USER_AVATAR]: MEDIA_ENTITY_TYPES.USER,
  [MEDIA_PURPOSES.RECIPE_IMAGE]: MEDIA_ENTITY_TYPES.RECIPE,
  [MEDIA_PURPOSES.CATEGORY_ICON]: MEDIA_ENTITY_TYPES.CATEGORY,
});

/**
 * Lifecycle states in which a previously registered upload
 * may be accepted as a repeated UploadThing completion callback.
 */
const REUSABLE_UPLOAD_STATUSES = Object.freeze([
  MEDIA_STATUSES.UPLOADED,
  MEDIA_STATUSES.ATTACHED,
]);

/**
 * ============================================================================
 * Validation Helpers
 * ============================================================================
 */

/**
 * Validate and normalize a UploadThing file key.
 */
function normalizeFileKey(fileKey) {
  if (typeof fileKey !== "string" || !fileKey.trim()) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "شناسه فایل آپلودشده نامعتبر است.",
      { statusCode: 400 }
    );
  }

  const normalizedFileKey = fileKey.trim();

  if (normalizedFileKey.length > MEDIA_LIMITS.MAX_FILE_KEY_LENGTH) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "طول شناسه فایل آپلودشده بیش از حد مجاز است.",
      { statusCode: 400 }
    );
  }

  return normalizedFileKey;
}

/**
 * Validate and normalize metadata received from UploadThing.
 *
 * ownerId must originate from trusted server-side UploadThing middleware
 * metadata. It must never be accepted directly from browser-submitted data.
 */
function normalizeUploadedMediaMetadata(uploadMetadata) {
  if (
    !uploadMetadata ||
    typeof uploadMetadata !== "object" ||
    Array.isArray(uploadMetadata)
  ) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "اطلاعات فایل آپلودشده نامعتبر است.",
      { statusCode: 400 }
    );
  }

  const { ownerId, fileKey, ufsUrl, purpose, mimeType, size } = uploadMetadata;

  assertValidObjectId(ownerId, "media owner ID");

  const normalizedFileKey = normalizeFileKey(fileKey);

  if (typeof ufsUrl !== "string" || !ufsUrl.trim()) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "آدرس فایل آپلودشده نامعتبر است.",
      { statusCode: 400 }
    );
  }

  assertEnum(purpose, Object.values(MEDIA_PURPOSES), {
    errorCode: ERROR_CODES.INVALID_REQUEST,
    message: "کاربری رسانه نامعتبر است.",
    statusCode: 400,
  });

  const normalizedMimeType =
    typeof mimeType === "string" ? mimeType.trim().toLowerCase() : mimeType;

  assertEnum(normalizedMimeType, MEDIA_MIME_TYPES, {
    errorCode: ERROR_CODES.INVALID_REQUEST,
    message: "نوع فایل پشتیبانی نمی‌شود.",
    statusCode: 400,
  });

  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MEDIA_LIMITS.MAX_FILE_SIZE_BYTES
  ) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "حجم فایل معتبر نیست یا از محدودیت مجاز بیشتر است.",
      { statusCode: 400 }
    );
  }

  return {
    ownerId,
    fileKey: normalizedFileKey,
    ufsUrl: ufsUrl.trim(),
    purpose,
    mimeType: normalizedMimeType,
    size,
  };
}

/**
 * Check whether a MediaAsset is the valid attached avatar of a User.
 *
 * The asset must match the User's file key, ownership, purpose,
 * lifecycle status and attachment target.
 */
function isAttachedUserAvatarMediaAsset(mediaAsset, userId, avatarKey) {
  if (!mediaAsset || userId == null || typeof avatarKey !== "string") {
    return false;
  }

  const normalizedUserId = userId.toString();

  return (
    mediaAsset.fileKey === avatarKey &&
    mediaAsset.ownerId?.toString() === normalizedUserId &&
    mediaAsset.purpose === MEDIA_PURPOSES.USER_AVATAR &&
    mediaAsset.status === MEDIA_STATUSES.ATTACHED &&
    mediaAsset.attachedToType === MEDIA_ENTITY_TYPES.USER &&
    mediaAsset.attachedToId?.toString() === normalizedUserId
  );
}

/**
 * Check whether a MediaAsset is the valid attached image of a Recipe.
 *
 * The asset must match the Recipe's image key, purpose,
 * lifecycle status and attachment target.
 *
 * The original uploader is intentionally not restricted
 * to the Recipe author because administrators may upload
 * images for Recipes created by other Users.
 */
function isAttachedRecipeImageMediaAsset(mediaAsset, recipeId, imageKey) {
  if (!mediaAsset || recipeId == null || typeof imageKey !== "string") {
    return false;
  }

  const normalizedRecipeId = recipeId.toString();

  return (
    mediaAsset.fileKey === imageKey &&
    mediaAsset.purpose === MEDIA_PURPOSES.RECIPE_IMAGE &&
    mediaAsset.status === MEDIA_STATUSES.ATTACHED &&
    mediaAsset.attachedToType === MEDIA_ENTITY_TYPES.RECIPE &&
    mediaAsset.attachedToId?.toString() === normalizedRecipeId
  );
}

/**
 * ============================================================================
 * Existing Upload Resolution
 * ============================================================================
 */

/**
 * Resolve a previously registered MediaAsset when UploadThing
 * sends a repeated upload-completion callback.
 *
 * The existing asset must:
 *
 * - Belong to the same owner.
 * - Have identical upload metadata.
 * - Be in UPLOADED or ATTACHED status.
 *
 * Assets waiting for deletion or already deleted cannot be reused.
 */
function resolveExistingMediaAsset(existingAsset, uploadMetadata) {
  const sameOwner =
    existingAsset.ownerId.toString() === uploadMetadata.ownerId.toString();

  const sameMetadata =
    existingAsset.ufsUrl === uploadMetadata.ufsUrl &&
    existingAsset.purpose === uploadMetadata.purpose &&
    existingAsset.mimeType === uploadMetadata.mimeType &&
    existingAsset.size === uploadMetadata.size;

  if (!sameOwner || !sameMetadata) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "این فایل قبلاً با اطلاعات دیگری ثبت شده است.",
      { statusCode: 409 }
    );
  }

  if (!REUSABLE_UPLOAD_STATUSES.includes(existingAsset.status)) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "این فایل دیگر قابل استفاده نیست.",
      { statusCode: 409 }
    );
  }

  return existingAsset;
}

/**
 * ============================================================================
 * Upload Registration
 * ============================================================================
 */

/**
 * Register a successfully uploaded file in MongoDB.
 *
 * Intended to be called from UploadThing's onUploadComplete callback.
 *
 * The ownerId must come from metadata generated by authenticated,
 * server-side UploadThing middleware.
 *
 * Repeated completion callbacks for the same file are handled idempotently
 * when the existing record belongs to the same owner, has identical
 * upload metadata, and remains reusable.
 */

export async function registerUploadedMediaAsset(uploadMetadata) {
  const normalizedData = normalizeUploadedMediaMetadata(uploadMetadata);

  const { ownerId, fileKey, ufsUrl, purpose, mimeType, size } = normalizedData;

  // Resolve an existing registration before checking the owner's status.
  // Repeated callbacks must never delete an already registered file.
  const existingAsset = await findMediaAssetByFileKey(fileKey);

  if (existingAsset) {
    return resolveExistingMediaAsset(existingAsset, normalizedData);
  }

  // Verify that the upload owner is still an active User.
  const owner = await findActiveUserById(ownerId);

  if (!owner) {
    // Recheck registration in case another callback registered
    // the same file concurrently.
    const concurrentlyRegisteredAsset = await findMediaAssetByFileKey(fileKey);

    if (concurrentlyRegisteredAsset) {
      return resolveExistingMediaAsset(
        concurrentlyRegisteredAsset,
        normalizedData
      );
    }

    // Do not delete the physical file here.
    // Its registration state may still be affected by another callback.
    throw new AppError(ERROR_CODES.FORBIDDEN, "حساب کاربری فعال نیست.", {
      statusCode: 403,
    });
  }

  try {
    return await createMediaAsset({
      fileKey,
      ufsUrl,
      ownerId: owner._id,
      purpose,
      mimeType,
      size,
    });
  } catch (error) {
    // A database operation may have succeeded even if its response
    // did not reach the application.
    let registeredAsset;

    try {
      registeredAsset = await findMediaAssetByFileKey(fileKey);
    } catch (lookupError) {
      // The database state is still unknown.
      // Never delete the physical file in this situation.
      console.error(
        "Could not determine MediaAsset registration status after failure.",
        {
          fileKey,
          registrationError: error,
          lookupError,
        }
      );

      throw error;
    }

    if (registeredAsset) {
      return resolveExistingMediaAsset(registeredAsset, normalizedData);
    }

    // No registration was found, but another concurrent operation
    // may still be in progress. Preserve the physical file.
    throw error;
  }
}

/**
 * ============================================================================
 * Attachment
 * ============================================================================
 */

/**
 * Attach an uploaded MediaAsset to an application entity.
 *
 * The Service derives ownerId exclusively from the authenticated User.
 *
 * The parent User, Recipe, or Category service must verify authorization
 * for the target entity before calling this function.
 *
 * The Repository performs the actual attachment atomically.
 *
 * Supports MongoDB transactions.
 */
export async function attachUploadedMediaAssetToEntity(
  currentUser,
  { fileKey, purpose, attachedToType, attachedToId },
  session
) {
  const user = await requireActiveAuthenticatedUser(currentUser, session);

  const normalizedFileKey = normalizeFileKey(fileKey);

  assertEnum(purpose, Object.values(MEDIA_PURPOSES), {
    errorCode: ERROR_CODES.INVALID_REQUEST,
    message: "کاربری رسانه نامعتبر است.",
    statusCode: 400,
  });

  assertEnum(attachedToType, Object.values(MEDIA_ENTITY_TYPES), {
    errorCode: ERROR_CODES.INVALID_REQUEST,
    message: "نوع موجودیت مقصد نامعتبر است.",
    statusCode: 400,
  });

  assertValidObjectId(attachedToId, "attachment target ID");

  const expectedEntityType = EXPECTED_ENTITY_TYPES[purpose];

  if (expectedEntityType !== attachedToType) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "نوع موجودیت مقصد با کاربری رسانه مطابقت ندارد.",
      { statusCode: 400 }
    );
  }

  try {
    const attachedAsset = await attachUploadedMediaAsset(
      {
        fileKey: normalizedFileKey,
        ownerId: user._id,
        purpose,
        attachedToType,
        attachedToId,
      },
      session
    );

    if (!attachedAsset) {
      throw new AppError(
        ERROR_CODES.INVALID_REQUEST,
        "فایل برای اتصال معتبر نیست یا دیگر در دسترس نیست.",
        { statusCode: 409 }
      );
    }

    return attachedAsset;
  } catch (error) {
    // The partial unique index prevents multiple active
    // attachments with the same entity and purpose.
    if (error?.code === 11000) {
      throw new AppError(
        ERROR_CODES.INVALID_REQUEST,
        "برای این موجودیت، رسانه‌ای با همین کاربری قبلاً متصل شده است.",
        { statusCode: 409 }
      );
    }

    throw error;
  }
}

/**
 * ============================================================================
 * User Avatar Resolution
 * ============================================================================
 */

/**
 * Resolve the currently attached avatar MediaAsset for a User.
 *
 * The asset must:
 *
 * - Match the User's avatarKey.
 * - Belong to the same User.
 * - Have USER_AVATAR purpose.
 * - Be in ATTACHED status.
 * - Be attached to the specified User.
 *
 * Returns the matching MediaAsset or null when no valid avatar exists.
 *
 * Supports MongoDB transactions.
 */
export async function getAttachedUserAvatarMediaAsset(
  userId,
  avatarKey,
  session
) {
  assertValidObjectId(userId, "user ID");

  // A User without an avatar does not require a database lookup.
  if (avatarKey == null) {
    return null;
  }

  const normalizedFileKey = normalizeFileKey(avatarKey);

  const mediaAsset = await findMediaAssetByFileKey(normalizedFileKey, session);

  if (!isAttachedUserAvatarMediaAsset(mediaAsset, userId, normalizedFileKey)) {
    return null;
  }

  return mediaAsset;
}

/**
 * Resolve attached avatar MediaAssets for multiple Users.
 *
 * Only valid avatar references are queried.
 *
 * Returns a Map:
 *
 *   Map<User ID string, MediaAsset>
 *
 * Users without an avatar or without a matching attached MediaAsset
 * are omitted from the result.
 *
 * Uses a single repository query instead of one query per User.
 *
 * Supports MongoDB transactions.
 */
export async function getAttachedUserAvatarMediaAssets(users, session) {
  if (!Array.isArray(users)) {
    throw new TypeError("users must be an array.");
  }

  if (users.length === 0) {
    return new Map();
  }

  const referencesByUserId = new Map();

  for (const user of users) {
    if (!user || typeof user !== "object" || user._id == null) {
      throw new TypeError("Every User must have a valid ID.");
    }

    assertValidObjectId(user._id, "user ID");

    // Users without an avatar do not need a MediaAsset lookup.
    if (user.avatarKey == null) {
      continue;
    }

    const userId = user._id.toString();
    const avatarKey = normalizeFileKey(user.avatarKey);

    referencesByUserId.set(userId, {
      userId: user._id,
      avatarKey,
    });
  }

  const avatarReferences = [...referencesByUserId.values()];

  if (avatarReferences.length === 0) {
    return new Map();
  }

  const mediaAssets = await findAttachedUserAvatarMediaAssets(
    avatarReferences,
    session
  );

  const avatarMediaByUserId = new Map();

  for (const mediaAsset of mediaAssets) {
    const userId = mediaAsset.attachedToId?.toString();
    const reference = referencesByUserId.get(userId);

    if (
      !reference ||
      !isAttachedUserAvatarMediaAsset(
        mediaAsset,
        reference.userId,
        reference.avatarKey
      )
    ) {
      continue;
    }

    avatarMediaByUserId.set(userId, mediaAsset);
  }

  return avatarMediaByUserId;
}

/**
 * ============================================================================
 * Recipe Image Resolution
 * ============================================================================
 */

/**
 * Resolve the currently attached image MediaAsset for a Recipe.
 *
 * The asset must:
 *
 * - Match the Recipe's imageKey.
 * - Have RECIPE_IMAGE purpose.
 * - Be in ATTACHED status.
 * - Be attached to the specified Recipe.
 *
 * The original uploader is intentionally not restricted
 * to the Recipe author.
 *
 * Returns the matching MediaAsset or null when no valid image exists.
 *
 * Supports MongoDB transactions.
 */
export async function getAttachedRecipeImageMediaAsset(
  recipeId,
  imageKey,
  session
) {
  assertValidObjectId(recipeId, "recipe ID");

  // A Recipe without an image key does not require a database lookup.
  if (imageKey == null) {
    return null;
  }

  const normalizedFileKey = normalizeFileKey(imageKey);

  const mediaAsset = await findMediaAssetByFileKey(normalizedFileKey, session);

  if (
    !isAttachedRecipeImageMediaAsset(mediaAsset, recipeId, normalizedFileKey)
  ) {
    return null;
  }

  return mediaAsset;
}

/**
 * Resolve attached image MediaAssets for multiple Recipes.
 *
 * Only valid image references are queried.
 *
 * Returns a Map:
 *
 *   Map<Recipe ID string, MediaAsset>
 *
 * Recipes without an image key or without a matching attached
 * MediaAsset are omitted from the result.
 *
 * Uses a single repository query instead of one query per Recipe.
 *
 * Supports MongoDB transactions.
 */
export async function getAttachedRecipeImageMediaAssets(recipes, session) {
  if (!Array.isArray(recipes)) {
    throw new TypeError("recipes must be an array.");
  }

  if (recipes.length === 0) {
    return new Map();
  }

  const referencesByRecipeId = new Map();

  for (const recipe of recipes) {
    if (
      !recipe ||
      typeof recipe !== "object" ||
      Array.isArray(recipe) ||
      recipe._id == null
    ) {
      throw new TypeError("Every Recipe must have a valid ID.");
    }

    assertValidObjectId(recipe._id, "recipe ID");

    // Recipes without an image key do not need a MediaAsset lookup.
    if (recipe.imageKey == null) {
      continue;
    }

    const recipeId = recipe._id.toString();
    const imageKey = normalizeFileKey(recipe.imageKey);

    referencesByRecipeId.set(recipeId, {
      recipeId: recipe._id,
      imageKey,
    });
  }

  const recipeReferences = [...referencesByRecipeId.values()];

  if (recipeReferences.length === 0) {
    return new Map();
  }

  const mediaAssets = await findAttachedRecipeImageMediaAssets(
    recipeReferences,
    session
  );

  const imageMediaByRecipeId = new Map();

  for (const mediaAsset of mediaAssets) {
    const recipeId = mediaAsset.attachedToId?.toString();
    const reference = referencesByRecipeId.get(recipeId);

    if (
      !reference ||
      !isAttachedRecipeImageMediaAsset(
        mediaAsset,
        reference.recipeId,
        reference.imageKey
      )
    ) {
      continue;
    }

    imageMediaByRecipeId.set(recipeId, mediaAsset);
  }

  return imageMediaByRecipeId;
}

/**
 * ============================================================================
 * Deletion Scheduling
 * ============================================================================
 */

/**
 * Mark a MediaAsset as DELETE_PENDING.
 *
 * This operation only changes the database state.
 *
 * It must be called by an authorized parent Service, preferably
 * inside the same MongoDB transaction that updates or removes
 * the corresponding entity's media reference.
 *
 * Physical deletion must happen after that transaction commits.
 *
 * Returns the updated MediaAsset, or null when the transition
 * is not allowed or the asset does not exist.
 */
export async function scheduleMediaAssetDeletion(mediaAssetId, session) {
  assertValidObjectId(mediaAssetId, "media asset ID");

  return markMediaAssetDeletePendingRepository(mediaAssetId, session);
}

/**
 * ============================================================================
 * Physical Deletion
 * ============================================================================
 */

/**
 * Finalize the database status after successful physical deletion.
 *
 * If the status update returns null, re-read the asset because
 * another worker may have completed the same operation concurrently.
 *
 * Database failures are logged and leave the asset eligible
 * for a future retry.
 */
async function finalizeMediaAssetDeletion(mediaAsset) {
  try {
    const updatedAsset = await markMediaAssetDeleted(mediaAsset._id);

    if (updatedAsset) {
      return updatedAsset.status === MEDIA_STATUSES.DELETED;
    }

    const currentAsset = await findMediaAssetById(mediaAsset._id);

    return currentAsset?.status === MEDIA_STATUSES.DELETED;
  } catch (error) {
    console.error(
      "Could not finalize MediaAsset deletion after UploadThing removal.",
      {
        mediaAssetId: mediaAsset._id.toString(),
        error,
      }
    );

    // Check whether the database update actually succeeded
    // before the error was received.
    try {
      const currentAsset = await findMediaAssetById(mediaAsset._id);

      return currentAsset?.status === MEDIA_STATUSES.DELETED;
    } catch (lookupError) {
      console.error("Could not verify MediaAsset deletion status.", {
        mediaAssetId: mediaAsset._id.toString(),
        error: lookupError,
      });

      return false;
    }
  }
}

/**
 * Physically delete a batch of MediaAssets already in DELETE_PENDING.
 *
 * UploadThing deletion is intentionally performed outside MongoDB
 * transactions.
 *
 * Assets are marked DELETED only after UploadThing confirms success.
 * Failed deletions remain DELETE_PENDING and can be retried later.
 */
async function deletePendingMediaAssets(mediaAssets) {
  if (mediaAssets.length === 0) {
    return {
      attempted: 0,
      deleted: 0,
      pending: 0,
    };
  }

  const fileKeys = mediaAssets.map((asset) => asset.fileKey);

  try {
    const result = await utapi.deleteFiles(fileKeys);

    if (result?.success !== true) {
      console.error(
        "UploadThing did not confirm deletion. MediaAssets remain pending.",
        {
          mediaAssetIds: mediaAssets.map((asset) => asset._id.toString()),
        }
      );

      return {
        attempted: mediaAssets.length,
        deleted: 0,
        pending: mediaAssets.length,
      };
    }

    // Do not finalize any asset when the deletion count is unexpected.
    if (result.deletedCount !== fileKeys.length) {
      console.warn(
        "UploadThing reported a different deletion count than requested. MediaAssets remain pending.",
        {
          requestedCount: fileKeys.length,
          deletedCount: result.deletedCount,
          mediaAssetIds: mediaAssets.map((asset) => asset._id.toString()),
        }
      );

      return {
        attempted: mediaAssets.length,
        deleted: 0,
        pending: mediaAssets.length,
      };
    }
  } catch (error) {
    console.error(
      "UploadThing media deletion failed. MediaAssets remain pending.",
      error
    );

    return {
      attempted: mediaAssets.length,
      deleted: 0,
      pending: mediaAssets.length,
    };
  }

  // Finalize each database record independently.
  // One failed update must not prevent other assets from being finalized.
  const finalizationResults = await Promise.all(
    mediaAssets.map((asset) => finalizeMediaAssetDeletion(asset))
  );

  const deletedCount = finalizationResults.filter(Boolean).length;

  return {
    attempted: mediaAssets.length,
    deleted: deletedCount,
    pending: mediaAssets.length - deletedCount,
  };
}

/**
 * Process the physical deletion of a single pending MediaAsset.
 *
 * This function is suitable for immediate cleanup after a
 * parent entity transaction has successfully committed.
 */
export async function processPendingMediaAssetDeletion(mediaAssetId) {
  assertValidObjectId(mediaAssetId, "media asset ID");

  const mediaAsset = await findMediaAssetById(mediaAssetId);

  if (!mediaAsset || mediaAsset.status !== MEDIA_STATUSES.DELETE_PENDING) {
    return {
      attempted: 0,
      deleted: 0,
      pending: 0,
      skipped: true,
    };
  }

  return deletePendingMediaAssets([mediaAsset]);
}

/**
 * ============================================================================
 * Expired Upload Cleanup
 * ============================================================================
 */

/**
 * Find and clean up abandoned uploads that were never attached.
 *
 * Each candidate is atomically transitioned to DELETE_PENDING
 * before its physical deletion is attempted.
 *
 * This prevents a file that becomes attached after the initial
 * cleanup query from being deleted accidentally.
 *
 * Intended for scheduled background cleanup jobs.
 */
export async function cleanupExpiredUploadedMediaAssets({
  createdBefore,
  limit,
} = {}) {
  const expiredAssets = await findExpiredUploadedMediaAssets({
    createdBefore,
    limit,
  });

  if (expiredAssets.length === 0) {
    return {
      scanned: 0,
      scheduled: 0,
      attempted: 0,
      deleted: 0,
      pending: 0,
    };
  }

  // The repository rechecks status, attachment references,
  // and createdAt in one atomic update.
  const transitionResults = await Promise.all(
    expiredAssets.map((asset) =>
      markExpiredUploadedMediaAssetDeletePending(asset._id, createdBefore)
    )
  );

  const pendingAssets = transitionResults.filter(Boolean);

  // Only successfully transitioned assets are sent to UploadThing.
  const deletionResult = await deletePendingMediaAssets(pendingAssets);

  return {
    scanned: expiredAssets.length,
    scheduled: pendingAssets.length,
    ...deletionResult,
  };
}

/**
 * ============================================================================
 * Pending Deletion Retry
 * ============================================================================
 */

/**
 * Retry physical deletion for MediaAssets that remain DELETE_PENDING.
 *
 * Intended for scheduled background jobs.
 */
export async function retryPendingMediaAssetDeletions({ limit } = {}) {
  const pendingAssets = await findMediaAssetsPendingDeletion({
    limit,
  });

  const deletionResult = await deletePendingMediaAssets(pendingAssets);

  return {
    scanned: pendingAssets.length,
    ...deletionResult,
  };
}
