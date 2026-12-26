import mongoose from "mongoose";

import {
  DIFFICULTIES,
  INGREDIENT_UNITS,
  RECIPE_LIMITS,
} from "@/constants/enums";

import { DECIMAL_TOLERANCE } from "@/constants/regex";

import { SLUG_PATTERN } from "@/constants/regex";

function hasAtMostTwoDecimalPlaces(value) {
  if (!Number.isFinite(value)) {
    return false;
  }

  const rounded = Math.round(value * 100) / 100;

  return Math.abs(value - rounded) <= DECIMAL_TOLERANCE;
}

const ingredientSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: RECIPE_LIMITS.MAX_INGREDIENT_NAME_LENGTH,
    },

    quantity: {
      type: Number,
      default: null,
      validate: {
        validator: (value) =>
          value === null || (Number.isFinite(value) && value > 0),
        message: "Quantity must be greater than 0.",
      },
    },

    unit: {
      type: String,
      enum: INGREDIENT_UNITS,
      required: true,
    },
  },
  { _id: false }
);

ingredientSchema.pre("validate", function () {
  if (this.unit === "به مقدار کافی") {
    if (this.quantity !== null) {
      this.invalidate(
        "quantity",
        "Quantity must be null when the unit is 'به مقدار کافی'."
      );
    }

    return;
  }

  if (this.quantity === null) {
    this.invalidate(
      "quantity",
      "Quantity is required when the unit is not 'به مقدار کافی'."
    );
  }
});

const stepSchema = new mongoose.Schema(
  {
    order: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Step order must be a positive safe integer.",
      },
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: RECIPE_LIMITS.MAX_STEP_TITLE_LENGTH,
    },

    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: RECIPE_LIMITS.MAX_STEP_DESCRIPTION_LENGTH,
    },
  },
  { _id: false }
);

function isNonNegativeSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

const recipeStatsSchema = new mongoose.Schema(
  {
    averageRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
      validate: {
        validator: hasAtMostTwoDecimalPlaces,
        message: "Average rating must have at most two decimal places.",
      },
    },

    ratingCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeSafeInteger,
        message: "Rating count must be a non-negative safe integer.",
      },
    },

    ratingSum: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeSafeInteger,
        message: "Rating sum must be a non-negative safe integer.",
      },
    },

    commentCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeSafeInteger,
        message: "Comment count must be a non-negative safe integer.",
      },
    },

    viewCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeSafeInteger,
        message: "View count must be a non-negative safe integer.",
      },
    },
  },
  { _id: false }
);

const recipeSchema = new mongoose.Schema(
  {
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 120,
    },

    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      unique: true,
      minlength: 1,
      maxlength: RECIPE_LIMITS.MAX_SLUG_LENGTH,
      match: [SLUG_PATTERN, "Recipe slug contains invalid characters."],
    },

    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 30,
      maxlength: 500,
    },

    origin: {
      type: String,
      default: null,
      trim: true,
      maxlength: 60,
    },

    difficulty: {
      type: String,
      enum: DIFFICULTIES,
      required: true,
    },

    preparationTime: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Preparation time must be a positive safe integer.",
      },
    },

    defaultServings: {
      type: Number,
      required: true,
      min: 1,
      max: 100,
      validate: {
        validator: Number.isInteger,
        message: "Default servings must be an integer.",
      },
      default: 1,
    },
    image: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (value) => {
          try {
            const url = new URL(value);
            return url.protocol === "https:";
          } catch {
            return false;
          }
        },
        message: "Image URL must be a valid HTTPS URL.",
      },
    },

    ingredients: {
      type: [ingredientSchema],
      required: true,
      validate: [
        {
          validator: (items) =>
            items.length >= 1 && items.length <= RECIPE_LIMITS.MAX_INGREDIENTS,
          message: `A recipe must contain between 1 and ${RECIPE_LIMITS.MAX_INGREDIENTS} ingredients.`,
        },
      ],
    },

    steps: {
      type: [stepSchema],
      required: true,
      validate: [
        {
          validator: (items) =>
            items.length >= 1 &&
            items.length <= RECIPE_LIMITS.MAX_STEPS &&
            (items.some(
              (step) => !Number.isSafeInteger(step.order) || step.order < 1
            ) ||
              items.every((step, index) => step.order === index + 1)),
        },
      ],
    },

    calories: {
      type: Number,
      default: null,
      min: 0,
      validate: {
        validator: (value) => value === null || Number.isFinite(value),
        message: "Calories must be a finite number.",
      },
    },

    stats: {
      type: recipeStatsSchema,
      default: () => ({}),
    },

    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes

recipeSchema.index({
  authorId: 1,
  createdAt: -1,
  _id: -1,
});

recipeSchema.index({
  categoryId: 1,
  createdAt: -1,
  _id: -1,
});

recipeSchema.index({
  categoryId: 1,
  "stats.viewCount": -1,
  _id: -1,
});

recipeSchema.index({
  "stats.averageRating": -1,
  _id: -1,
});

recipeSchema.index({
  "stats.viewCount": -1,
  _id: -1,
});

recipeSchema.index({
  createdAt: -1,
  _id: -1,
});

const Recipe = mongoose.models.Recipe || mongoose.model("Recipe", recipeSchema);

export default Recipe;
