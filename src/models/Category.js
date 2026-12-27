import mongoose from "mongoose";

import { CATEGORY_LIMITS } from "@/constants/enums";

import { SLUG_PATTERN } from "@/constants/regex";

/**
 * Check whether a value is a non-negative safe integer.
 */
function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validate a local absolute icon path.
 *
 * Rejects external paths, empty path segments,
 * and directory traversal segments.
 */
/**
 * Validate a public UploadThing file URL.
 *
 * Only accepts HTTPS URLs from the application's
 * UploadThing CDN hostname and public file paths.
 */
function isValidUploadThingIconUrl(value) {
  if (typeof value !== "string") {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      url.hostname === UPLOADTHING_HOST &&
      url.port === "" &&
      !url.username &&
      !url.password &&
      /^\/f\/[^/]+$/.test(url.pathname) &&
      !url.hash
    );
  } catch {
    return false;
  }
}

const categoryStatsSchema = new mongoose.Schema(
  {
    recipeCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeSafeInteger,
        message: "Recipe count must be a non-negative safe integer.",
      },
    },
  },
  { _id: false }
);

const categorySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      minlength: 2,
      maxlength: 50,
    },

    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 1,
      maxlength: CATEGORY_LIMITS.MAX_SLUG_LENGTH,
      match: [SLUG_PATTERN, "Category slug contains invalid characters."],
    },

    iconKey: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: MEDIA_LIMITS.MAX_FILE_KEY_LENGTH,
    },

    order: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: isNonNegativeSafeInteger,
        message: "Category order must be a non-negative safe integer.",
      },
    },

    stats: {
      type: categoryStatsSchema,
      default: () => ({}),
    },

    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes

// For sorting all categories in the Admin Panel.
categorySchema.index({
  order: 1,
  _id: 1,
});

// For retrieving active categories in display order on the customer-facing website.
categorySchema.index({
  isActive: 1,
  order: 1,
  _id: 1,
});

const Category =
  mongoose.models.Category || mongoose.model("Category", categorySchema);

export default Category;
