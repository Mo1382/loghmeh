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
function isValidIconPath(value) {
  if (!/^\/[a-zA-Z0-9/_\-.]+$/.test(value)) {
    return false;
  }

  const segments = value.slice(1).split("/");

  return segments.every(
    (segment) => segment !== "" && segment !== "." && segment !== ".."
  );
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

    icon: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
      validate: {
        validator: isValidIconPath,
        message: "Icon path must be a valid local absolute path.",
      },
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

// For administrative and customer-facing category sorting.
categorySchema.index({
  order: 1,
  _id: 1,
});

// For active category queries and deterministic sorting.
categorySchema.index({
  isActive: 1,
  order: 1,
  _id: 1,
});

const Category =
  mongoose.models.Category || mongoose.model("Category", categorySchema);

export default Category;
