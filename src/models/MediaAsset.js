import mongoose from "mongoose";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_LIMITS,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

const mediaAssetSchema = new mongoose.Schema(
  {
    fileKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 1,
      maxlength: MEDIA_LIMITS.MAX_FILE_KEY_LENGTH,
    },

    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    purpose: {
      type: String,
      enum: Object.values(MEDIA_PURPOSES),
      required: true,
    },

    status: {
      type: String,
      enum: Object.values(MEDIA_STATUSES),
      default: MEDIA_STATUSES.UPLOADED,
      required: true,
    },

    mimeType: {
      type: String,
      required: true,
      trim: true,
    },

    size: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "File size must be a positive safe integer.",
      },
    },

    attachedToType: {
      type: String,
      enum: Object.values(MEDIA_ENTITY_TYPES),
      default: null,
    },

    attachedToId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// For retrieving a user's uploaded files by purpose and status.
mediaAssetSchema.index({
  ownerId: 1,
  purpose: 1,
  status: 1,
  createdAt: -1,
});

// For processing files pending deletion.
mediaAssetSchema.index({
  status: 1,
  createdAt: 1,
});

const MediaAsset =
  mongoose.models.MediaAsset || mongoose.model("MediaAsset", mediaAssetSchema);

export default MediaAsset;
