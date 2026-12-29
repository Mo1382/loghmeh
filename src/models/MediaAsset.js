import mongoose from "mongoose";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_LIMITS,
  MEDIA_MIME_TYPES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

/**
 * ============================================================================
 * Validators
 * ============================================================================
 */

/**
 * Validate a public UploadThing file URL.
 *
 * Accepts HTTPS URLs from an UploadThing UFS CDN hostname.
 */
function isValidUploadThingUrl(value) {
  if (typeof value !== "string") {
    return false;
  }

  try {
    const url = new URL(value);

    const hostname = url.hostname;
    const uploadThingDomain = ".ufs.sh";

    // Require exactly one non-empty subdomain before ufs.sh.
    const hasValidHostname =
      hostname.endsWith(uploadThingDomain) &&
      hostname.slice(0, -uploadThingDomain.length).length > 0 &&
      !hostname.slice(0, -uploadThingDomain.length).includes(".");

    return (
      url.protocol === "https:" &&
      hasValidHostname &&
      url.port === "" &&
      !url.username &&
      !url.password &&
      /^\/f\/[^/]+$/.test(url.pathname) &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

/**
 * Ensure that the UploadThing URL references the expected file key.
 */
function matchesUploadThingFileKey(ufsUrl, fileKey) {
  if (typeof ufsUrl !== "string" || typeof fileKey !== "string" || !fileKey) {
    return false;
  }

  try {
    const url = new URL(ufsUrl);
    const match = /^\/f\/([^/]+)$/.exec(url.pathname);

    if (!match) {
      return false;
    }

    return decodeURIComponent(match[1]) === fileKey;
  } catch {
    return false;
  }
}

/**
 * Map each media purpose to its expected entity type.
 */
const EXPECTED_ENTITY_TYPES = Object.freeze({
  [MEDIA_PURPOSES.USER_AVATAR]: MEDIA_ENTITY_TYPES.USER,
  [MEDIA_PURPOSES.RECIPE_IMAGE]: MEDIA_ENTITY_TYPES.RECIPE,
  [MEDIA_PURPOSES.CATEGORY_ICON]: MEDIA_ENTITY_TYPES.CATEGORY,
});

/**
 * ============================================================================
 * MediaAsset Schema
 * ============================================================================
 */

const mediaAssetSchema = new mongoose.Schema(
  {
    /**
     * Unique UploadThing file identifier.
     *
     * Used for file management and deletion through UTApi.
     */
    fileKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 1,
      maxlength: MEDIA_LIMITS.MAX_FILE_KEY_LENGTH,
      immutable: true,
    },

    /**
     * Public UploadThing CDN URL.
     *
     * Used for displaying the uploaded file.
     */
    ufsUrl: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2048,
      immutable: true,
      validate: {
        validator: isValidUploadThingUrl,
        message: "File URL must be a valid UploadThing public URL.",
      },
    },

    /**
     * User who originally uploaded the file.
     */
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      immutable: true,
    },

    /**
     * Intended use of the uploaded file.
     */
    purpose: {
      type: String,
      enum: Object.values(MEDIA_PURPOSES),
      required: true,
      immutable: true,
    },

    /**
     * Current lifecycle status of the file.
     */
    status: {
      type: String,
      enum: Object.values(MEDIA_STATUSES),
      default: MEDIA_STATUSES.UPLOADED,
      required: true,
    },

    /**
     * Actual MIME type reported by UploadThing.
     */
    mimeType: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      immutable: true,
      enum: {
        values: MEDIA_MIME_TYPES,
        message: "Unsupported image MIME type.",
      },
    },

    /**
     * Uploaded file size in bytes.
     */
    size: {
      type: Number,
      required: true,
      min: 1,
      max: MEDIA_LIMITS.MAX_FILE_SIZE_BYTES,
      immutable: true,
      validate: {
        validator: Number.isSafeInteger,
        message: "File size must be a positive safe integer.",
      },
    },

    /**
     * Type of the entity currently or previously associated with the file.
     *
     * Both attachment fields must either have values or be null.
     */
    attachedToType: {
      type: String,
      enum: Object.values(MEDIA_ENTITY_TYPES),
      default: null,
    },

    /**
     * ID of the entity currently or previously associated with the file.
     */
    attachedToId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

/**
 * ============================================================================
 * Cross-field Validation
 * ============================================================================
 */

/**
 * Validate attachment references against the MediaAsset status and purpose.
 *
 * UPLOADED:
 *   The file must not be attached to an entity.
 *
 * ATTACHED:
 *   Both attachment fields are required.
 *
 * DELETE_PENDING / DELETED:
 *   Previous attachment references may be preserved for tracking purposes.
 */
mediaAssetSchema.pre("validate", function () {
  const hasAttachedType = this.attachedToType != null;
  const hasAttachedId = this.attachedToId != null;

  // The public URL must reference the same file as fileKey.
  if (
    this.ufsUrl &&
    this.fileKey &&
    isValidUploadThingUrl(this.ufsUrl) &&
    !matchesUploadThingFileKey(this.ufsUrl, this.fileKey)
  ) {
    this.invalidate(
      "ufsUrl",
      "File URL must reference the same UploadThing file key."
    );
  }

  // Attachment references must either both exist or both be null.
  if (hasAttachedType !== hasAttachedId) {
    this.invalidate(
      "attachedToId",
      "Attachment type and ID must either both be set or both be null."
    );

    return;
  }

  // An attached asset must reference its target entity.
  if (this.status === MEDIA_STATUSES.ATTACHED && !hasAttachedType) {
    this.invalidate(
      "attachedToId",
      "An attached asset must reference its target entity."
    );
  }

  // A newly uploaded asset must not reference an entity.
  if (this.status === MEDIA_STATUSES.UPLOADED && hasAttachedType) {
    this.invalidate(
      "attachedToId",
      "An uploaded asset cannot reference a target entity."
    );
  }

  // The attachment type must match the intended media purpose.
  const expectedEntityType = EXPECTED_ENTITY_TYPES[this.purpose];

  if (
    hasAttachedType &&
    expectedEntityType &&
    this.attachedToType !== expectedEntityType
  ) {
    this.invalidate(
      "attachedToType",
      "Attachment type does not match the media purpose."
    );
  }
});

/**
 * ============================================================================
 * Indexes
 * ============================================================================
 */

// For retrieving a user's uploaded files by purpose and status.
mediaAssetSchema.index({
  ownerId: 1,
  purpose: 1,
  status: 1,
  createdAt: -1,
});

// For processing files pending deletion or expired uploads.
mediaAssetSchema.index({
  status: 1,
  createdAt: 1,
});

// Prevent multiple active assets of the same purpose
// from being attached to one entity.
mediaAssetSchema.index(
  {
    attachedToType: 1,
    attachedToId: 1,
    purpose: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      status: MEDIA_STATUSES.ATTACHED,
    },
  }
);

/**
 * ============================================================================
 * Model
 * ============================================================================
 */

const MediaAsset =
  mongoose.models.MediaAsset || mongoose.model("MediaAsset", mediaAssetSchema);

export default MediaAsset;
