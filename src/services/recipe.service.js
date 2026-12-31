import mongoose from "mongoose";

import {
  CURSOR_RESOURCES,
  RECIPE_SORTS,
  USER_ROLES,
  USER_STATS,
} from "@/constants/enums";

import { SLUG_PATTERN } from "@/constants/regex";

import { RECIPE_LIMITS } from "@/constants/enums";

import { ERROR_CODES } from "@/constants/error-codes";

import {
  createRecipe as createRecipeRepository,
  findDeletedRecipeById,
  findNonDeletedRecipeById,
  findRecipes,
  incrementCommentCount,
  incrementViewCount,
  restoreRecipe as restoreRecipeRepository,
  softDeleteRecipe,
  updateRecipeById,
} from "@/repositories/recipe.repository";

import {
  findActiveUserById,
  incrementTotalRecipeViews,
  incrementUserStat,
} from "@/repositories/user.repository";

import {
  findActiveCategoryById,
  incrementRecipeCount,
} from "@/repositories/category.repository";

import {
  getAccessibleRecipe,
  getAccessibleRecipeBySlug,
} from "@/lib/helpers/recipe-access";

import { assertAdmin, requireActiveAuthenticatedUser } from "@/lib/auth/guards";

import AppError from "@/lib/errors/AppError";

import { withTransaction } from "@/lib/transaction";

import { assertCursorResource } from "@/lib/pagination/cursor-context";
import { decodeCursor, encodeCursor } from "@/lib/pagination/cursor";
import { normalizeLimit } from "@/lib/pagination/limit";

import { assertEnum } from "@/lib/validation/enum";
import { pickAllowedFields } from "@/lib/validation/fields";
import { assertValidObjectId } from "@/lib/validation/object-id";

import {
  attachUploadedMediaAssetToEntity,
  getAttachedRecipeImageMediaAsset,
  getAttachedRecipeImageMediaAssets,
  processPendingMediaAssetDeletion,
  scheduleMediaAssetDeletion,
} from "@/services/media.service";

import { MEDIA_ENTITY_TYPES, MEDIA_PURPOSES } from "@/constants/media";

/**
 * --------------------------------------------------------------------------
 * Constants
 * --------------------------------------------------------------------------
 */

const DEFAULT_LIST_LIMIT = 16;
const HOME_LIST_LIMIT = 12;
const MAX_LIST_LIMIT = 50;
const MAX_SLUG_RETRIES = 10;

/**
 * Fields allowed for user Recipe mutations.
 *
 * calories is part of the Recipe model and is therefore kept mutable here.
 * If calories later becomes a calculated/system-controlled field, remove it
 * from this whitelist and update it only through trusted backend logic.
 */

const MUTABLE_RECIPE_FIELDS = Object.freeze([
  "categoryId",
  "title",
  "description",
  "origin",
  "difficulty",
  "preparationTime",
  "defaultServings",
  "imageKey",
  "ingredients",
  "steps",
  "calories",
]);

/**
 * --------------------------------------------------------------------------
 * Authorization Helpers
 * --------------------------------------------------------------------------
 */

/**
 * Ensure the current user owns the Recipe
 * or is an administrator.
 *
 * The caller must already be authenticated
 * and active.
 */
function assertRecipeOwnerOrAdmin(user, recipe) {
  const isOwner = recipe.authorId?.toString() === user._id?.toString();

  const isAdmin = user.role === USER_ROLES.ADMIN;

  if (!isOwner && !isAdmin) {
    throw new AppError(
      ERROR_CODES.FORBIDDEN,
      "شما اجازه انجام این عملیات روی این دستور پخت را ندارید.",
      {
        statusCode: 403,
      }
    );
  }
}

/**
 * Ensure update result exists.
 */
function assertUpdatedDocument(document, errorCode, message) {
  if (!document) {
    throw new AppError(errorCode, message, {
      statusCode: 404,
    });
  }

  return document;
}

/**
 * Ensure a Category statistics update succeeded.
 *
 * The category has already been validated before this point.
 * A null result therefore means that the atomic projection update
 * could not be applied.
 */
function assertUpdatedCategory(document, message) {
  if (!document) {
    throw new AppError(ERROR_CODES.CATEGORY_NOT_FOUND, message, {
      statusCode: 409,
    });
  }

  return document;
}

/**
 * Ensure a User statistics update succeeded.
 */
function assertUpdatedUser(document, message) {
  if (!document) {
    throw new AppError(ERROR_CODES.USER_NOT_FOUND, message, {
      statusCode: 404,
    });
  }

  return document;
}

/**
 * Validate and normalize an ObjectId.
 *
 * MongoDB aggregation pipelines do not automatically cast
 * string values to ObjectIds.
 */
function normalizeObjectId(id, fieldName) {
  assertValidObjectId(id, fieldName);

  return id instanceof mongoose.Types.ObjectId
    ? id
    : new mongoose.Types.ObjectId(id);
}

/**
 * --------------------------------------------------------------------------
 * Slug Helpers
 * --------------------------------------------------------------------------
 */

/**
 * Convert Recipe title into slug candidate.
 */
function slugifyTitle(title) {
  if (typeof title !== "string") {
    return "";
  }

  return title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Normalize slug for lookup.
 */
export function normalizeSlug(slug) {
  if (typeof slug !== "string") {
    return null;
  }

  const normalized = slug.trim().toLowerCase();

  if (
    !normalized ||
    normalized.length > RECIPE_LIMITS.MAX_SLUG_LENGTH ||
    !SLUG_PATTERN.test(normalized)
  ) {
    return null;
  }

  return normalized;
}

function getValidSlugAttemptCount(baseSlug) {
  assertValidSlugCandidate(baseSlug);

  let validAttempts = 0;

  for (let attempt = 0; attempt < MAX_SLUG_RETRIES; attempt++) {
    const candidate = createSlugCandidate(baseSlug, attempt);

    if (normalizeSlug(candidate) !== candidate) {
      break;
    }

    validAttempts++;
  }

  return validAttempts;
}

/**
 * Create deterministic slug candidate.
 */
function createSlugCandidate(baseSlug, attempt) {
  if (attempt === 0) {
    return baseSlug;
  }

  return `${baseSlug}-${attempt + 1}`;
}

/**
 * Detect duplicate slug conflict.
 */
function isSlugDuplicateError(error) {
  return error?.code === 11000 && error?.keyPattern?.slug === 1;
}

function assertValidSlugCandidate(slug) {
  if (normalizeSlug(slug) !== slug) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "شناسه متنی تولیدشده برای دستور پخت معتبر نیست.",
      {
        statusCode: 400,
      }
    );
  }

  return slug;
}

/**
 * --------------------------------------------------------------------------
 * Cursor Helpers
 * --------------------------------------------------------------------------
 */

/**
 * Validate decoded Recipe cursor.
 */
function validateRecipeCursor(payload, sort) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    payload.sort === undefined ||
    payload.value === undefined ||
    !payload.id
  ) {
    throw new AppError(
      ERROR_CODES.INVALID_CURSOR,
      "نشانگر صفحه‌بندی نامعتبر است.",
      {
        statusCode: 400,
      }
    );
  }

  assertCursorResource(payload, CURSOR_RESOURCES.RECIPES);

  assertEnum(payload.sort, Object.values(RECIPE_SORTS), {
    errorCode: ERROR_CODES.INVALID_CURSOR,
    message: "ترتیب مرتب‌سازی دستورهای پخت نامعتبر است.",
    statusCode: 400,
  });

  if (payload.sort !== sort) {
    throw new AppError(
      ERROR_CODES.INVALID_CURSOR,
      "نشانگر صفحه‌بندی با مرتب‌سازی انتخاب‌شده مطابقت ندارد.",
      {
        statusCode: 400,
      }
    );
  }

  if (typeof payload.id !== "string" || !/^[0-9a-fA-F]{24}$/.test(payload.id)) {
    throw new AppError(
      ERROR_CODES.INVALID_CURSOR,
      "شناسه نشانگر صفحه‌بندی نامعتبر است.",
      {
        statusCode: 400,
      }
    );
  }

  let value;

  switch (payload.sort) {
    case RECIPE_SORTS.NEWEST:
    case RECIPE_SORTS.OLDEST: {
      if (typeof payload.value !== "string") {
        throw new AppError(
          ERROR_CODES.INVALID_CURSOR,
          "تاریخ نشانگر صفحه‌بندی نامعتبر است.",
          {
            statusCode: 400,
          }
        );
      }

      value = new Date(payload.value);

      if (
        Number.isNaN(value.getTime()) ||
        value.toISOString() !== payload.value
      ) {
        throw new AppError(
          ERROR_CODES.INVALID_CURSOR,
          "تاریخ نشانگر صفحه‌بندی نامعتبر است.",
          {
            statusCode: 400,
          }
        );
      }

      break;
    }

    case RECIPE_SORTS.MOST_VIEWED: {
      if (!Number.isSafeInteger(payload.value) || payload.value < 0) {
        throw new AppError(
          ERROR_CODES.INVALID_CURSOR,
          "تعداد بازدید در نشانگر صفحه‌بندی نامعتبر است.",
          { statusCode: 400 }
        );
      }

      value = payload.value;
      break;
    }

    case RECIPE_SORTS.HIGHEST_RATED: {
      if (
        typeof payload.value !== "number" ||
        !Number.isFinite(payload.value) ||
        payload.value < 0 ||
        payload.value > 5
      ) {
        throw new AppError(
          ERROR_CODES.INVALID_CURSOR,
          "امتیاز در نشانگر صفحه‌بندی نامعتبر است.",
          { statusCode: 400 }
        );
      }

      value = payload.value;
      break;
    }

    default:
      throw new AppError(
        ERROR_CODES.INVALID_CURSOR,
        "مرتب‌سازی دستورهای پخت نامعتبر است.",
        {
          statusCode: 400,
        }
      );
  }

  return {
    sort: payload.sort,
    value,
    id: new mongoose.Types.ObjectId(payload.id),
  };
}

/**
 * Create next cursor from last returned Recipe.
 */
function createNextCursor(recipes, sort) {
  if (!recipes.length) {
    return null;
  }

  const lastRecipe = recipes[recipes.length - 1];

  let value;

  switch (sort) {
    case RECIPE_SORTS.NEWEST:
    case RECIPE_SORTS.OLDEST:
      value = lastRecipe.createdAt?.toISOString();
      break;

    case RECIPE_SORTS.MOST_VIEWED:
      value = lastRecipe.stats?.viewCount ?? 0;
      break;

    case RECIPE_SORTS.HIGHEST_RATED:
      value = lastRecipe.stats?.averageRating ?? 0;
      break;

    default:
      return null;
  }

  if (value === undefined) {
    return null;
  }

  return encodeCursor({
    resource: CURSOR_RESOURCES.RECIPES,
    sort,
    value,
    id: lastRecipe._id.toString(),
  });
}

function toRecipeResponse(recipe, imageMedia = null) {
  const recipeData = recipe?.toObject ? recipe.toObject() : { ...recipe };

  delete recipeData.imageKey;

  return {
    ...recipeData,
    image: imageMedia?.ufsUrl ?? null,
  };
}

/**
 * --------------------------------------------------------------------------
 * Create
 * --------------------------------------------------------------------------
 */

export async function createRecipe(currentUser, recipeData) {
  const sanitizedData = pickAllowedFields(recipeData, MUTABLE_RECIPE_FIELDS);

  if (!sanitizedData || typeof sanitizedData.title !== "string") {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "عنوان دستور پخت نامعتبر است.",
      {
        statusCode: 400,
      }
    );
  }

  assertValidObjectId(sanitizedData.categoryId, "category ID");

  const baseSlug = slugifyTitle(sanitizedData.title);

  if (!baseSlug) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "عنوان دستور پخت نمی‌تواند معتبر باشد.",
      {
        statusCode: 400,
      }
    );
  }

  const maxAttempts = getValidSlugAttemptCount(baseSlug);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const slug = createSlugCandidate(baseSlug, attempt);

    try {
      const result = await withTransaction(async (session) => {
        const user = await requireActiveAuthenticatedUser(currentUser, session);

        const category = await findActiveCategoryById(
          sanitizedData.categoryId,
          session
        );

        if (!category) {
          throw new AppError(
            ERROR_CODES.CATEGORY_NOT_FOUND,
            "دسته‌بندی پیدا نشد یا فعال نیست.",
            {
              statusCode: 404,
            }
          );
        }

        const recipe = await createRecipeRepository(
          {
            ...sanitizedData,
            authorId: user._id,
            slug,
          },
          session
        );

        const imageMedia = await attachUploadedMediaAssetToEntity(
          user,
          {
            fileKey: recipe.imageKey,
            purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
            attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
            attachedToId: recipe._id,
          },
          session
        );

        /**
         * Normal mutation:
         * update projections by delta instead of full reconciliation.
         */
        const updatedUser = await incrementUserStat(
          user._id,
          USER_STATS.RECIPE_COUNT,
          1,
          session
        );

        assertUpdatedUser(updatedUser, "به‌روزرسانی آمار کاربر ممکن نبود.");

        const updatedCategory = await incrementRecipeCount(
          category._id,
          1,
          session
        );

        assertUpdatedCategory(
          updatedCategory,
          "به‌روزرسانی آمار دسته‌بندی ممکن نبود."
        );

        return {
          recipe,
          imageMedia,
        };
      });

      return toRecipeResponse(result.recipe, result.imageMedia);
    } catch (error) {
      if (isSlugDuplicateError(error) && attempt < maxAttempts - 1) {
        continue;
      }

      if (isSlugDuplicateError(error)) {
        throw new AppError(
          ERROR_CODES.RECIPE_SLUG_CONFLICT,
          "امکان ایجاد شناسه متنی یکتا برای دستور پخت وجود نداشت.",
          {
            statusCode: 409,
          }
        );
      }

      throw error;
    }
  }

  throw new AppError(
    ERROR_CODES.RECIPE_SLUG_CONFLICT,
    "امکان ایجاد شناسه متنی یکتا برای دستور پخت وجود نداشت.",
    {
      statusCode: 409,
    }
  );
}

/**
 * --------------------------------------------------------------------------
 * Read
 * --------------------------------------------------------------------------
 */

export async function getRecipeById(recipeId) {
  const normalizedRecipeId = normalizeObjectId(recipeId, "recipe ID");

  const recipe = await getAccessibleRecipe(normalizedRecipeId);

  const imageMedia = await getAttachedRecipeImageMediaAsset(
    recipe._id,
    recipe.imageKey
  );

  return toRecipeResponse(recipe, imageMedia);
}

export async function getRecipeBySlug(slug) {
  if (!slug || typeof slug !== "string") {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "شناسه متنی دستور پخت نامعتبر است.",
      {
        statusCode: 400,
      }
    );
  }

  const normalizedSlug = normalizeSlug(slug);

  if (!normalizedSlug) {
    throw new AppError(ERROR_CODES.INVALID_REQUEST, "شناسه متنی نامعتبر است.", {
      statusCode: 400,
    });
  }

  const recipe = await getAccessibleRecipeBySlug(normalizedSlug);

  const imageMedia = await getAttachedRecipeImageMediaAsset(
    recipe._id,
    recipe.imageKey
  );

  return toRecipeResponse(recipe, imageMedia);
}

/**
 * --------------------------------------------------------------------------
 * Get Recipes
 * --------------------------------------------------------------------------
 */

export async function getRecipes({
  filter = {},
  sort = RECIPE_SORTS.NEWEST,
  cursor = null,
  limit = DEFAULT_LIST_LIMIT,
} = {}) {
  const safeFilter = {};

  if (filter?.categoryId !== undefined) {
    safeFilter.categoryId = normalizeObjectId(filter.categoryId, "category ID");
  }

  if (filter?.authorId !== undefined) {
    safeFilter.authorId = normalizeObjectId(filter.authorId, "author ID");
  }

  const normalizedSort = assertEnum(sort, Object.values(RECIPE_SORTS), {
    errorCode: ERROR_CODES.INVALID_REQUEST,
    message: "ترتیب مرتب‌سازی دستورهای پخت نامعتبر است.",
    statusCode: 400,
  });

  const normalizedLimit = normalizeLimit(
    limit,
    DEFAULT_LIST_LIMIT,
    MAX_LIST_LIMIT
  );

  let decodedCursor = null;

  if (cursor !== null && cursor !== undefined && cursor !== "") {
    decodedCursor = validateRecipeCursor(decodeCursor(cursor), normalizedSort);
  }

  const recipes = await findRecipes({
    filter: safeFilter,
    sort: normalizedSort,
    cursor: decodedCursor,
    limit: normalizedLimit + 1,
  });

  const hasMore = recipes.length > normalizedLimit;

  const items = hasMore ? recipes.slice(0, normalizedLimit) : recipes;

  const imageMediaByRecipeId = items.length
    ? await getAttachedRecipeImageMediaAssets(items)
    : new Map();

  const responseItems = items.map((recipe) =>
    toRecipeResponse(
      recipe,
      imageMediaByRecipeId.get(recipe._id.toString()) ?? null
    )
  );

  const nextCursor = hasMore ? createNextCursor(items, normalizedSort) : null;

  return {
    items: responseItems,
    nextCursor,
    hasMore,
  };
}

/**
 * --------------------------------------------------------------------------
 * Home
 * --------------------------------------------------------------------------
 */

export async function getHomePopularRecipes() {
  const result = await getRecipes({
    sort: RECIPE_SORTS.MOST_VIEWED,
    limit: HOME_LIST_LIMIT,
  });

  return result.items;
}

export async function getHomeCategoryRecipes(categoryId) {
  assertValidObjectId(categoryId, "category ID");

  const result = await getRecipes({
    filter: {
      categoryId,
    },
    sort: RECIPE_SORTS.MOST_VIEWED,
    limit: HOME_LIST_LIMIT,
  });

  return result.items;
}

/**
 * --------------------------------------------------------------------------
 * Update
 * --------------------------------------------------------------------------
 */

async function updateRecipeInTransaction(
  currentUser,
  recipeId,
  sanitizedUpdates,
  slug
) {
  return withTransaction(async (session) => {
    const user = await requireActiveAuthenticatedUser(currentUser, session);

    const recipe = await findNonDeletedRecipeById(recipeId, session);

    if (!recipe) {
      throw new AppError(ERROR_CODES.RECIPE_NOT_FOUND, "دستور پخت پیدا نشد.", {
        statusCode: 404,
      });
    }

    assertRecipeOwnerOrAdmin(user, recipe);

    const hasCategoryUpdate = sanitizedUpdates.categoryId !== undefined;

    if (hasCategoryUpdate) {
      assertValidObjectId(sanitizedUpdates.categoryId, "category ID");
    }

    const categoryChanged =
      hasCategoryUpdate &&
      sanitizedUpdates.categoryId.toString() !== recipe.categoryId.toString();

    let newCategory = null;

    if (categoryChanged) {
      newCategory = await findActiveCategoryById(
        sanitizedUpdates.categoryId,
        session
      );

      if (!newCategory) {
        throw new AppError(
          ERROR_CODES.CATEGORY_NOT_FOUND,
          "دسته‌بندی پیدا نشد یا فعال نیست.",
          {
            statusCode: 404,
          }
        );
      }
    }

    const titleChanged =
      sanitizedUpdates.title !== undefined &&
      sanitizedUpdates.title !== recipe.title;

    const recipeUpdates = titleChanged
      ? {
          ...sanitizedUpdates,
          slug,
        }
      : sanitizedUpdates;

    let imageMedia = await getAttachedRecipeImageMediaAsset(
      recipe._id,
      recipe.imageKey,
      session
    );

    let pendingDeletionMediaAssetId = null;

    const imageKeyChanged =
      sanitizedUpdates.imageKey !== undefined &&
      sanitizedUpdates.imageKey !== recipe.imageKey;

    if (imageKeyChanged) {
      if (imageMedia) {
        await scheduleMediaAssetDeletion(imageMedia._id, session);

        pendingDeletionMediaAssetId = imageMedia._id;
      }

      imageMedia = await attachUploadedMediaAssetToEntity(
        user,
        {
          fileKey: sanitizedUpdates.imageKey,
          purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
          attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
          attachedToId: recipe._id,
        },
        session
      );
    }

    const updatedRecipe = await updateRecipeById(
      recipeId,
      recipeUpdates,
      session
    );

    assertUpdatedDocument(
      updatedRecipe,
      ERROR_CODES.RECIPE_NOT_FOUND,
      "دستور پخت پیدا نشد."
    );

    if (categoryChanged) {
      const oldCategory = await incrementRecipeCount(
        recipe.categoryId,
        -1,
        session
      );

      assertUpdatedCategory(
        oldCategory,
        "به‌روزرسانی آمار دسته‌بندی قبلی ممکن نبود."
      );

      const updatedCategory = await incrementRecipeCount(
        newCategory._id,
        1,
        session
      );

      assertUpdatedCategory(
        updatedCategory,
        "به‌روزرسانی آمار دسته‌بندی جدید ممکن نبود."
      );
    }

    return {
      recipe: updatedRecipe,
      imageMedia,
      pendingDeletionMediaAssetId,
    };
  });
}

export async function updateRecipe(currentUser, recipeId, updates) {
  assertValidObjectId(recipeId, "recipe ID");

  const sanitizedUpdates = pickAllowedFields(updates, MUTABLE_RECIPE_FIELDS);

  if (sanitizedUpdates.imageKey === undefined) {
    delete sanitizedUpdates.imageKey;
  } else {
    if (
      typeof sanitizedUpdates.imageKey !== "string" ||
      !sanitizedUpdates.imageKey.trim()
    ) {
      throw new AppError(
        ERROR_CODES.INVALID_REQUEST,
        "شناسه تصویر دستور پخت نامعتبر است.",
        {
          statusCode: 400,
        }
      );
    }

    sanitizedUpdates.imageKey = sanitizedUpdates.imageKey.trim();
  }

  if (Object.keys(sanitizedUpdates).length === 0) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "حداقل یک فیلد معتبر برای ویرایش باید ارسال شود.",
      {
        statusCode: 400,
      }
    );
  }

  const hasTitleUpdate = Object.hasOwn(sanitizedUpdates, "title");

  if (hasTitleUpdate && typeof sanitizedUpdates.title !== "string") {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "عنوان دستور پخت معتبر نیست.",
      {
        statusCode: 400,
      }
    );
  }

  const baseSlug = hasTitleUpdate ? slugifyTitle(sanitizedUpdates.title) : null;

  if (hasTitleUpdate && !baseSlug) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "عنوان دستور پخت معتبر نیست.",
      {
        statusCode: 400,
      }
    );
  }

  const maxAttempts = hasTitleUpdate ? getValidSlugAttemptCount(baseSlug) : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const slug = hasTitleUpdate
      ? createSlugCandidate(baseSlug, attempt)
      : undefined;

    try {
      const result = await updateRecipeInTransaction(
        currentUser,
        recipeId,
        sanitizedUpdates,
        slug
      );

      if (result.pendingDeletionMediaAssetId) {
        try {
          await processPendingMediaAssetDeletion(
            result.pendingDeletionMediaAssetId
          );
        } catch (error) {
          console.error(
            "[RecipeService] Failed to delete replaced recipe image.",
            {
              recipeId: recipeId.toString(),
              mediaAssetId: result.pendingDeletionMediaAssetId.toString(),
              error,
            }
          );
        }
      }

      return toRecipeResponse(result.recipe, result.imageMedia);
    } catch (error) {
      if (isSlugDuplicateError(error) && attempt < maxAttempts - 1) {
        continue;
      }

      if (isSlugDuplicateError(error)) {
        throw new AppError(
          ERROR_CODES.RECIPE_SLUG_CONFLICT,
          "امکان ایجاد شناسه متنی یکتا وجود نداشت.",
          {
            statusCode: 409,
          }
        );
      }

      throw error;
    }
  }

  throw new AppError(
    ERROR_CODES.RECIPE_SLUG_CONFLICT,
    "امکان ایجاد شناسه متنی یکتا وجود نداشت.",
    {
      statusCode: 409,
    }
  );
}

/**
 * --------------------------------------------------------------------------
 * Delete
 * --------------------------------------------------------------------------
 */

export async function deleteRecipe(currentUser, recipeId) {
  assertValidObjectId(recipeId, "recipe ID");

  return withTransaction(async (session) => {
    const user = await requireActiveAuthenticatedUser(currentUser, session);

    const recipe = await findNonDeletedRecipeById(recipeId, session);

    if (!recipe) {
      throw new AppError(ERROR_CODES.RECIPE_NOT_FOUND, "دستور پخت پیدا نشد.", {
        statusCode: 404,
      });
    }

    assertRecipeOwnerOrAdmin(user, recipe);

    const deletedRecipe = await softDeleteRecipe(recipeId, new Date(), session);

    if (!deletedRecipe) {
      throw new AppError(
        ERROR_CODES.RECIPE_NOT_FOUND,
        "حذف دستور پخت ممکن نبود.",
        {
          statusCode: 404,
        }
      );
    }

    /**
     * The Recipe is now soft-deleted.
     *
     * Normal mutation path:
     * update User.recipeCount and Category.recipeCount
     * by delta instead of full reconciliation.
     */
    const updatedUser = await incrementUserStat(
      recipe.authorId,
      USER_STATS.RECIPE_COUNT,
      -1,
      session
    );

    assertUpdatedUser(updatedUser, "به‌روزرسانی آمار کاربر ممکن نبود.");

    const updatedCategory = await incrementRecipeCount(
      recipe.categoryId,
      -1,
      session
    );

    assertUpdatedCategory(
      updatedCategory,
      "به‌روزرسانی آمار دسته‌بندی ممکن نبود."
    );

    return deletedRecipe;
  });
}

/**
 * --------------------------------------------------------------------------
 * Restore
 * --------------------------------------------------------------------------
 */

export async function restoreDeletedRecipe(currentUser, recipeId) {
  assertValidObjectId(recipeId, "recipe ID");

  return withTransaction(async (session) => {
    const user = await requireActiveAuthenticatedUser(currentUser, session);

    assertAdmin(user);

    const recipe = await findDeletedRecipeById(recipeId, session);

    if (!recipe) {
      throw new AppError(ERROR_CODES.RECIPE_NOT_FOUND, "دستور پخت پیدا نشد.", {
        statusCode: 404,
      });
    }

    /**
     * A restored Recipe must belong to an ACTIVE,
     * non-deleted author.
     */
    const author = await findActiveUserById(recipe.authorId, session);

    if (!author) {
      throw new AppError(
        ERROR_CODES.FORBIDDEN,
        "نویسنده دستور پخت فعال نیست.",
        {
          statusCode: 403,
        }
      );
    }

    const category = await findActiveCategoryById(recipe.categoryId, session);

    if (!category) {
      throw new AppError(
        ERROR_CODES.CATEGORY_NOT_FOUND,
        "دسته‌بندی فعال نیست.",
        {
          statusCode: 404,
        }
      );
    }

    const restoredRecipe = await restoreRecipeRepository(recipeId, session);

    assertUpdatedDocument(
      restoredRecipe,
      ERROR_CODES.RECIPE_NOT_FOUND,
      "بازیابی دستور پخت ممکن نبود."
    );

    /**
     * Normal mutation path:
     * restore projections by delta.
     *
     * viewCount has absolutely no role here.
     */
    const updatedUser = await incrementUserStat(
      recipe.authorId,
      USER_STATS.RECIPE_COUNT,
      1,
      session
    );

    assertUpdatedUser(updatedUser, "به‌روزرسانی آمار کاربر ممکن نبود.");

    const updatedCategory = await incrementRecipeCount(
      category._id,
      1,
      session
    );

    assertUpdatedCategory(
      updatedCategory,
      "به‌روزرسانی آمار دسته‌بندی ممکن نبود."
    );

    return restoredRecipe;
  });
}

/**
 * --------------------------------------------------------------------------
 * Statistics
 * --------------------------------------------------------------------------
 */

export async function incrementRecipeView(recipeId) {
  const normalizedRecipeId = normalizeObjectId(recipeId, "recipe ID");

  return withTransaction(async (session) => {
    const recipe = await getAccessibleRecipe(normalizedRecipeId, session);

    const updatedRecipe = await incrementViewCount(recipe._id, 1, session);

    assertUpdatedDocument(
      updatedRecipe,
      ERROR_CODES.RECIPE_NOT_FOUND,
      "دستور پخت پیدا نشد."
    );

    const updatedAuthor = await incrementTotalRecipeViews(
      recipe.authorId,
      1,
      session
    );

    assertUpdatedDocument(
      updatedAuthor,
      ERROR_CODES.USER_NOT_FOUND,
      "کاربر نویسنده پیدا نشد."
    );

    return updatedRecipe;
  });
}

export async function incrementRecipeCommentCount(
  recipeId,
  amount = 1,
  session
) {
  assertValidObjectId(recipeId, "recipe ID");

  if (!Number.isSafeInteger(amount) || amount === 0) {
    throw new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "تغییر تعداد نظرهای دستور پخت نامعتبر است.",
      {
        statusCode: 400,
      }
    );
  }

  const updatedRecipe = await incrementCommentCount(recipeId, amount, session);

  return assertUpdatedDocument(
    updatedRecipe,
    ERROR_CODES.RECIPE_NOT_FOUND,
    "دستور پخت پیدا نشد."
  );
}
