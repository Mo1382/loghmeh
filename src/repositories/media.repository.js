import MediaAsset from "@/models/MediaAsset";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

import { applySession } from "@/lib/helpers/apply-session";

/**
 * ==========================================================================
 * Constants
 * ==========================================================================
 */

/**
 * Map each media purpose to its expected attachment entity type.
 *
 * This mapping is also enforced here because Mongoose document middleware
 * does not run for findOneAndUpdate() operations.
 */
const EXPECTED_ENTITY_TYPES = Object.freeze({
  [MEDIA_PURPOSES.USER_AVATAR]: MEDIA_ENTITY_TYPES.USER,
  [MEDIA_PURPOSES.RECIPE_IMAGE]: MEDIA_ENTITY_TYPES.RECIPE,
  [MEDIA_PURPOSES.CATEGORY_ICON]: MEDIA_ENTITY_TYPES.CATEGORY,
});

/**
 * Default batch size for media cleanup operations.
 */
const DEFAULT_CLEANUP_LIMIT = 100;

/**
 * ==========================================================================
 * Internal Helpers
 * ==========================================================================
 */

/**
 * Ensure that the attachment entity type matches the media purpose.
 */
function assertMatchingEntityType(purpose, attachedToType) {
  const expectedEntityType = EXPECTED_ENTITY_TYPES[purpose];

  if (!expectedEntityType || expectedEntityType !== attachedToType) {
    throw new TypeError(
      "Attachment entity type does not match the media purpose."
    );
  }
}

/**
 * Validate a cleanup date.
 */
function assertValidDate(value, fieldName) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError(`${fieldName} must be a valid Date.`);
  }
}

/**
 * Validate a cleanup batch limit.
 */
function assertValidLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new TypeError("Cleanup limit must be a positive safe integer.");
  }
}

function assertValidAttachmentTarget(attachedToId) {
  if (attachedToId == null) {
    throw new TypeError("Attachment target ID is required.");
  }
}

/**
 * The lifecycle status, attachment references, and creation date
 * are checked atomically to prevent deleting an asset that has
 * been attached after the cleanup query.
 */
export function markExpiredUploadedMediaAssetDeletePending(
  mediaAssetId,
  createdBefore,
  session
) {
  assertValidDate(createdBefore, "createdBefore");

  const query = MediaAsset.findOneAndUpdate(
    {
      _id: mediaAssetId,
      status: MEDIA_STATUSES.UPLOADED,
      attachedToType: null,
      attachedToId: null,
      createdAt: {
        $lte: createdBefore,
      },
    },

    {
      $set: {
        status: MEDIA_STATUSES.DELETE_PENDING,
      },
    },

    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}

/**
 * ==========================================================================
 * Find
 * ==========================================================================
 */

/**
 * Find a MediaAsset by its MongoDB ID.
 *
 * Returns assets in every lifecycle status.
 */
export function findMediaAssetById(mediaAssetId, session) {
  const query = MediaAsset.findById(mediaAssetId);

  return applySession(query, session);
}

/**
 * Find a MediaAsset by its unique UploadThing file key.
 *
 * Returns assets in every lifecycle status.
 */
export function findMediaAssetByFileKey(fileKey, session) {
  const query = MediaAsset.findOne({
    fileKey,
  });

  return applySession(query, session);
}

/**
 * Find an uploaded MediaAsset owned by a specific User.
 *
 * The asset must:
 *
 * - Belong to the specified owner.
 * - Have the expected media purpose.
 * - Still be in the UPLOADED state.
 *
 * This is the persistence-level lookup used before attaching
 * an uploaded file to an application entity.
 */
export function findOwnedUploadedMediaAsset(
  { fileKey, ownerId, purpose },
  session
) {
  const query = MediaAsset.findOne({
    fileKey,
    ownerId,
    purpose,
    status: MEDIA_STATUSES.UPLOADED,
  });

  return applySession(query, session);
}

/**
 * Find the currently attached MediaAsset for an entity and purpose.
 *
 * Only assets in the ATTACHED state are returned.
 */
export function findAttachedMediaAsset(
  { attachedToType, attachedToId, purpose },
  session
) {
  const query = MediaAsset.findOne({
    attachedToType,
    attachedToId,
    purpose,
    status: MEDIA_STATUSES.ATTACHED,
  });

  return applySession(query, session);
}

/**
 * Find attached User avatar MediaAssets in a single database query.
 *
 * Each reference contains:
 *
 * {
 *   userId: ObjectId,
 *   avatarKey: String
 * }
 *
 * An asset is returned only when its file key, owner, purpose,
 * status and attachment target match the corresponding User.
 *
 * Supports MongoDB transactions.
 */
export function findAttachedUserAvatarMediaAssets(avatarReferences, session) {
  if (!Array.isArray(avatarReferences)) {
    throw new TypeError("avatarReferences must be an array.");
  }

  if (avatarReferences.length === 0) {
    return Promise.resolve([]);
  }

  const filters = avatarReferences.map(({ userId, avatarKey }) => {
    if (userId == null || typeof avatarKey !== "string" || !avatarKey.trim()) {
      throw new TypeError("Invalid User avatar reference.");
    }

    return {
      fileKey: avatarKey,
      ownerId: userId,
      purpose: MEDIA_PURPOSES.USER_AVATAR,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.USER,
      attachedToId: userId,
    };
  });

  const query = MediaAsset.find({
    $or: filters,
  });

  return applySession(query, session);
}

/**
 * Find attached Recipe image MediaAssets in a single database query.
 *
 * Each reference contains:
 *
 * {
 *   recipeId: ObjectId,
 *   imageKey: String
 * }
 *
 * An asset is returned only when its file key, purpose,
 * status and attachment target match the corresponding Recipe.
 *
 * The original uploader is intentionally not restricted to
 * the Recipe author because administrators may upload images
 * for Recipes created by other Users.
 *
 * Supports MongoDB transactions.
 */
export function findAttachedRecipeImageMediaAssets(recipeReferences, session) {
  if (!Array.isArray(recipeReferences)) {
    throw new TypeError("recipeReferences must be an array.");
  }

  if (recipeReferences.length === 0) {
    return Promise.resolve([]);
  }

  const filters = recipeReferences.map(({ recipeId, imageKey }) => {
    if (recipeId == null || typeof imageKey !== "string" || !imageKey.trim()) {
      throw new TypeError("Invalid Recipe image reference.");
    }

    return {
      fileKey: imageKey,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    };
  });

  const query = MediaAsset.find({
    $or: filters,
  });

  return applySession(query, session);
}

/**
 * ==========================================================================
 * Create
 * ==========================================================================
 */

/**
 * Register a successfully uploaded file in the database.
 *
 * The file metadata is supplied by the Service layer using
 * the UploadThing upload completion callback.
 *
 * Supports MongoDB transactions.
 */
export function createMediaAsset(mediaAssetData, session) {
  if (session) {
    return MediaAsset.create(
      [
        {
          ...mediaAssetData,
        },
      ],
      {
        session,
      }
    ).then(([mediaAsset]) => mediaAsset);
  }

  return MediaAsset.create(mediaAssetData);
}

/**
 * ==========================================================================
 * Attach
 * ==========================================================================
 */

/**
 * Attach an uploaded MediaAsset to an application entity.
 *
 * The update succeeds only when:
 *
 * - The file exists.
 * - The file belongs to the specified owner.
 * - Its purpose matches the requested purpose.
 * - Its current status is UPLOADED.
 * - It is not already attached to another entity.
 *
 * The status and attachment references are updated atomically.
 *
 * Returns the updated MediaAsset, or null when the conditions
 * are not satisfied.
 *
 * The partial unique index on attachedToType, attachedToId and purpose
 * prevents multiple active assets of the same purpose from being
 * attached to one entity.
 */
export function attachUploadedMediaAsset(
  { fileKey, ownerId, purpose, attachedToType, attachedToId },
  session
) {
  // Prevent attaching a media purpose to an incompatible entity type.
  assertMatchingEntityType(purpose, attachedToType);
  assertValidAttachmentTarget(attachedToId);

  const query = MediaAsset.findOneAndUpdate(
    {
      fileKey,
      ownerId,
      purpose,
      status: MEDIA_STATUSES.UPLOADED,

      // Only unattached assets can be attached.
      attachedToType: null,
      attachedToId: null,
    },

    {
      $set: {
        status: MEDIA_STATUSES.ATTACHED,
        attachedToType,
        attachedToId,
      },
    },

    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}

/**
 * ==========================================================================
 * Delete Lifecycle
 * ==========================================================================
 */

/**
 * Mark a MediaAsset as pending deletion.
 *
 * Allowed current states:
 *
 * - UPLOADED
 * - ATTACHED
 * - DELETE_PENDING
 *
 * DELETE_PENDING is included to make this operation idempotent.
 *
 * The previous attachment references are intentionally preserved.
 *
 * DELETED assets cannot be transitioned back to DELETE_PENDING.
 *
 * This method only changes the database state. Actual file deletion
 * through UploadThing must be performed by the Service layer,
 * outside any MongoDB transaction.
 *
 * Returns the updated MediaAsset, or null when the asset does not
 * exist or its current state does not permit this operation.
 */
export function markMediaAssetDeletePending(mediaAssetId, session) {
  const query = MediaAsset.findOneAndUpdate(
    {
      _id: mediaAssetId,
      status: {
        $in: [
          MEDIA_STATUSES.UPLOADED,
          MEDIA_STATUSES.ATTACHED,
          MEDIA_STATUSES.DELETE_PENDING,
        ],
      },
    },

    {
      $set: {
        status: MEDIA_STATUSES.DELETE_PENDING,
      },
    },

    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}

/**
 * Mark a MediaAsset as deleted after successful removal from UploadThing.
 *
 * Only assets in DELETE_PENDING state can be marked as DELETED.
 *
 * The previous attachment references are preserved for tracking.
 *
 * Returns the updated MediaAsset, or null when the asset does not
 * exist or is not pending deletion.
 */
export function markMediaAssetDeleted(mediaAssetId, session) {
  const query = MediaAsset.findOneAndUpdate(
    {
      _id: mediaAssetId,
      status: MEDIA_STATUSES.DELETE_PENDING,
    },

    {
      $set: {
        status: MEDIA_STATUSES.DELETED,
      },
    },

    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}

/**
 * ==========================================================================
 * Cleanup
 * ==========================================================================
 */

/**
 * Find uploaded MediaAssets that have exceeded the allowed retention period.
 *
 * These assets have not yet been attached to any application entity.
 *
 * Intended for cleanup jobs that remove abandoned uploads.
 *
 * Results are ordered from oldest to newest.
 */
export function findExpiredUploadedMediaAssets(
  { createdBefore, limit = DEFAULT_CLEANUP_LIMIT },
  session
) {
  assertValidDate(createdBefore, "createdBefore");
  assertValidLimit(limit);

  const query = MediaAsset.find({
    status: MEDIA_STATUSES.UPLOADED,
    createdAt: {
      $lte: createdBefore,
    },
    attachedToType: null,
    attachedToId: null,
  })
    .sort({
      createdAt: 1,
    })
    .limit(limit);

  return applySession(query, session);
}

/**
 * Find MediaAssets waiting for physical deletion from UploadThing.
 *
 * Intended for cleanup jobs that retry previously failed deletions.
 *
 * Results are ordered from oldest to newest.
 */
export function findMediaAssetsPendingDeletion(
  { limit = DEFAULT_CLEANUP_LIMIT } = {},
  session
) {
  assertValidLimit(limit);

  const query = MediaAsset.find({
    status: MEDIA_STATUSES.DELETE_PENDING,
  })
    .sort({
      createdAt: 1,
    })
    .limit(limit);

  return applySession(query, session);
}
