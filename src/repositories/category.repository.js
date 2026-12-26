import Category from "@/models/Category";
import { applySession } from "@/lib/helpers/apply-session";

/**
 * Find a category by ID.
 *
 * Includes both active and inactive categories.
 * This is useful for administrative operations.
 */
export function findCategoryById(categoryId, session) {
  const query = Category.findById(categoryId);

  return applySession(query, session);
}

/**
 * Find an active category by ID.
 *
 * Used when a category is required for public/user-facing operations.
 */
export function findActiveCategoryById(categoryId, session) {
  const query = Category.findOne({
    _id: categoryId,
    isActive: true,
  });

  return applySession(query, session);
}

/**
 * Find a category by slug.
 */
export function findCategoryBySlug(slug, session) {
  const query = Category.findOne({
    slug,
  });

  return applySession(query, session);
}

/**
 * Find a category by name.
 *
 * Includes both active and inactive categories.
 * This is useful for checking category-name uniqueness.
 */
export function findCategoryByName(name, session) {
  const query = Category.findOne({
    name,
  });

  return applySession(query, session);
}

/**
 * Get all active categories ordered by display order.
 *
 * Categories are usually small in number, so infinite loading
 * is not needed here.
 */
export function findActiveCategories(session) {
  const query = Category.find({
    isActive: true,
  }).sort({
    order: 1,
    _id: 1,
  });

  return applySession(query, session);
}

/**
 * Get all categories ordered by display order.
 *
 * Intended mainly for the Admin Panel.
 */
export function findAllCategories(session) {
  const query = Category.find({}).sort({
    order: 1,
    _id: 1,
  });

  return applySession(query, session);
}

/**
 * Create a category.
 *
 * System-managed fields such as stats and timestamps
 * are handled by the model/system.
 */
export function createCategory(categoryData, session) {
  if (session) {
    return Category.create([categoryData], { session }).then(
      ([category]) => category
    );
  }

  return Category.create(categoryData);
}

/**
 * Update a category by ID.
 *
 * Only explicitly provided fields are updated.
 */
export function updateCategoryById(categoryId, updates, session) {
  const query = Category.findByIdAndUpdate(
    categoryId,
    {
      $set: updates,
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}

/**
 * Activate or deactivate a category.
 */
export function setCategoryActive(categoryId, isActive, session) {
  const query = Category.findByIdAndUpdate(
    categoryId,
    {
      $set: {
        isActive,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}

export function incrementRecipeCount(categoryId, delta = 1, session) {
  if (!Number.isSafeInteger(delta) || delta === 0) {
    throw new Error(
      "Category recipe count delta must be a non-zero safe integer."
    );
  }

  const filter = {
    _id: categoryId,
    "stats.recipeCount": {
      $gte: delta < 0 ? Math.abs(delta) : 0,
      $lte:
        delta > 0 ? Number.MAX_SAFE_INTEGER - delta : Number.MAX_SAFE_INTEGER,
    },
  };

  const query = Category.findOneAndUpdate(
    filter,
    {
      $inc: {
        "stats.recipeCount": delta,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return applySession(query, session);
}
