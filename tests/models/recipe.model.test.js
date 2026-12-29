import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import Recipe from "@/models/Recipe";

import {
  DIFFICULTIES,
  INGREDIENT_UNITS,
  RECIPE_LIMITS,
} from "@/constants/enums";

import {
  expectValidationError,
  findIndexByFields,
} from "../helpers/mongoose-validation-helpers";

import { DECIMAL_TOLERANCE } from "@/constants/regex";

import { MEDIA_LIMITS } from "@/constants/media";

let mongoServer;

/**
 * ============================================================================
 * Test Setup
 * ============================================================================
 */

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();

  await mongoose.connect(mongoServer.getUri());

  // Ensure all Recipe indexes are ready before database-level tests run.
  await Recipe.init();
});

afterEach(async () => {
  await Recipe.deleteMany({});
});

afterAll(async () => {
  await mongoose.disconnect();

  if (mongoServer) {
    await mongoServer.stop();
  }
});

/**
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Build a valid Recipe document.
 */
function buildValidRecipe(overrides = {}) {
  return new Recipe({
    authorId: new mongoose.Types.ObjectId(),
    categoryId: new mongoose.Types.ObjectId(),
    title: "Classic Chicken Pasta",
    slug: "classic-chicken-pasta",
    description:
      "A delicious chicken pasta recipe prepared with fresh ingredients.",
    difficulty: DIFFICULTIES[0],
    preparationTime: 30,
    imageKey: "recipe-file-key-123",
    ingredients: [
      {
        name: "Pasta",
        quantity: 200,
        unit: "گرم",
      },
    ],
    steps: [
      {
        order: 1,
        title: "Prepare the ingredients",
        description: "Prepare all ingredients before starting to cook.",
      },
    ],
    ...overrides,
  });
}

/**
 * Assert that a Recipe document passes validation.
 */
async function expectValidDocument(document) {
  await document.validate();
}

/**
 * Create valid ingredient objects for array-boundary tests.
 */
function buildValidIngredients(count) {
  return Array.from({ length: count }, (_, index) => ({
    name: `Ingredient ${index + 1}`,
    quantity: index + 1,
    unit: "گرم",
  }));
}

/**
 * Create valid cooking steps for array-boundary tests.
 */
function buildValidSteps(count) {
  return Array.from({ length: count }, (_, index) => ({
    order: index + 1,
    title: `Cooking step ${index + 1}`,
    description: `Description for cooking step ${index + 1}.`,
  }));
}

/**
 * ============================================================================
 * Basic Validity
 * ============================================================================
 */

describe("Recipe model - basic validity", () => {
  test("accepts a valid Recipe document", async () => {
    const recipe = buildValidRecipe();

    await expectValidDocument(recipe);
  });
});

/**
 * ============================================================================
 * Default Values
 * ============================================================================
 */

describe("Recipe model - defaults", () => {
  test("defaults origin to null", () => {
    const recipe = buildValidRecipe();

    expect(recipe.origin).toBeNull();
  });

  test("defaults defaultServings to 1", () => {
    const recipe = buildValidRecipe();

    expect(recipe.defaultServings).toBe(1);
  });

  test("defaults calories to null", () => {
    const recipe = buildValidRecipe();

    expect(recipe.calories).toBeNull();
  });

  test("defaults all Recipe statistics to zero", () => {
    const recipe = buildValidRecipe();

    expect(recipe.stats.averageRating).toBe(0);
    expect(recipe.stats.ratingCount).toBe(0);
    expect(recipe.stats.ratingSum).toBe(0);
    expect(recipe.stats.commentCount).toBe(0);
    expect(recipe.stats.viewCount).toBe(0);
  });

  test("defaults deletedAt to null", () => {
    const recipe = buildValidRecipe();

    expect(recipe.deletedAt).toBeNull();
  });

  test("defaults ingredient quantity to null", () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "Salt",
          unit: "به مقدار کافی",
        },
      ],
    });

    expect(recipe.ingredients[0].quantity).toBeNull();
  });
});

/**
 * ============================================================================
 * Required Fields
 * ============================================================================
 */

describe("Recipe model - required fields", () => {
  test.each([
    "authorId",
    "categoryId",
    "title",
    "slug",
    "description",
    "difficulty",
    "preparationTime",
    "imageKey",
  ])("requires %s", async (field) => {
    const recipe = buildValidRecipe({
      [field]: undefined,
    });

    await expectValidationError(recipe, field);
  });

  test.each([
    "authorId",
    "categoryId",
    "title",
    "slug",
    "description",
    "difficulty",
    "preparationTime",
    "imageKey",
    "ingredients",
    "steps",
  ])("requires %s when explicitly set to null", async (field) => {
    const recipe = buildValidRecipe({
      [field]: null,
    });

    await expectValidationError(recipe, field);
  });
});

/**
 * ============================================================================
 * References
 * ============================================================================
 */

describe("Recipe model - references", () => {
  test("references User through authorId", () => {
    const authorPath = Recipe.schema.path("authorId");

    expect(authorPath.instance).toBe("ObjectId");
    expect(authorPath.options.ref).toBe("User");
  });

  test("references Category through categoryId", () => {
    const categoryPath = Recipe.schema.path("categoryId");

    expect(categoryPath.instance).toBe("ObjectId");
    expect(categoryPath.options.ref).toBe("Category");
  });

  test.each(["authorId", "categoryId"])(
    "rejects an invalid ObjectId for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        [field]: "not-an-object-id",
      });

      await expectValidationError(recipe, field);
    }
  );
});

/**
 * ============================================================================
 * Title
 * ============================================================================
 */

describe("Recipe model - title", () => {
  test("trims surrounding whitespace", () => {
    const recipe = buildValidRecipe({
      title: "  Chicken Pasta  ",
    });

    expect(recipe.title).toBe("Chicken Pasta");
  });

  test("accepts the minimum title length of 5 characters", async () => {
    const recipe = buildValidRecipe({
      title: "12345",
    });

    await expectValidDocument(recipe);
  });

  test("rejects titles shorter than 5 characters", async () => {
    const recipe = buildValidRecipe({
      title: "1234",
    });

    await expectValidationError(recipe, "title");
  });

  test("accepts the maximum title length of 120 characters", async () => {
    const recipe = buildValidRecipe({
      title: "a".repeat(120),
    });

    await expectValidDocument(recipe);
  });

  test("rejects titles longer than 120 characters", async () => {
    const recipe = buildValidRecipe({
      title: "a".repeat(121),
    });

    await expectValidationError(recipe, "title");
  });
});

/**
 * ============================================================================
 * Slug
 * ============================================================================
 */

describe("Recipe model - slug", () => {
  test("trims surrounding whitespace", () => {
    const recipe = buildValidRecipe({
      slug: "  Chicken-Pasta  ",
    });

    expect(recipe.slug).toBe("chicken-pasta");
  });

  test("converts slug to lowercase", () => {
    const recipe = buildValidRecipe({
      slug: "Chicken-Pasta",
    });

    expect(recipe.slug).toBe("chicken-pasta");
  });

  test.each([{ slug: "chicken-pasta-2" }, { slug: "خوراک-مرغ-2" }])(
    "accepts a valid slug: $slug",
    async ({ slug }) => {
      const recipe = buildValidRecipe({ slug });

      await expectValidDocument(recipe);
    }
  );

  test("accepts a slug at the maximum allowed length", async () => {
    const recipe = buildValidRecipe({
      slug: "a".repeat(RECIPE_LIMITS.MAX_SLUG_LENGTH),
    });

    await expectValidDocument(recipe);
  });

  test("rejects a slug longer than the maximum allowed length", async () => {
    const recipe = buildValidRecipe({
      slug: "a".repeat(RECIPE_LIMITS.MAX_SLUG_LENGTH + 1),
    });

    await expectValidationError(recipe, "slug");
  });

  test.each([
    "-chicken-pasta",
    "chicken-pasta-",
    "chicken--pasta",
    "chicken_pasta",
    "chicken pasta",
    "chicken.pasta",
    "chicken@pasta",
  ])("rejects a slug with an invalid format: %s", async (slug) => {
    const recipe = buildValidRecipe({ slug });

    await expectValidationError(recipe, "slug");
  });
});

/**
 * ============================================================================
 * Description
 * ============================================================================
 */

describe("Recipe model - description", () => {
  test("trims surrounding whitespace", () => {
    const recipe = buildValidRecipe({
      description: "  A delicious recipe description for testing.  ",
    });

    expect(recipe.description).toBe(
      "A delicious recipe description for testing."
    );
  });

  test("accepts the minimum description length of 30 characters", async () => {
    const recipe = buildValidRecipe({
      description: "a".repeat(30),
    });

    await expectValidDocument(recipe);
  });

  test("rejects descriptions shorter than 30 characters", async () => {
    const recipe = buildValidRecipe({
      description: "a".repeat(29),
    });

    await expectValidationError(recipe, "description");
  });

  test("accepts the maximum description length of 500 characters", async () => {
    const recipe = buildValidRecipe({
      description: "a".repeat(500),
    });

    await expectValidDocument(recipe);
  });

  test("rejects descriptions longer than 500 characters", async () => {
    const recipe = buildValidRecipe({
      description: "a".repeat(501),
    });

    await expectValidationError(recipe, "description");
  });
});

/**
 * ============================================================================
 * Origin
 * ============================================================================
 */

describe("Recipe model - origin", () => {
  test("accepts null origin", async () => {
    const recipe = buildValidRecipe({
      origin: null,
    });

    await expectValidDocument(recipe);
  });

  test("trims surrounding whitespace", () => {
    const recipe = buildValidRecipe({
      origin: "  Italy  ",
    });

    expect(recipe.origin).toBe("Italy");
  });

  test("accepts origin with exactly 60 characters", async () => {
    const recipe = buildValidRecipe({
      origin: "a".repeat(60),
    });

    await expectValidDocument(recipe);
  });

  test("rejects origin longer than 60 characters", async () => {
    const recipe = buildValidRecipe({
      origin: "a".repeat(61),
    });

    await expectValidationError(recipe, "origin");
  });
});

/**
 * ============================================================================
 * Difficulty
 * ============================================================================
 */

describe("Recipe model - difficulty", () => {
  test.each(DIFFICULTIES)(
    "accepts a valid difficulty: %s",
    async (difficulty) => {
      const recipe = buildValidRecipe({
        difficulty,
      });

      await expectValidDocument(recipe);
    }
  );

  test("rejects an invalid difficulty", async () => {
    const recipe = buildValidRecipe({
      difficulty: "__INVALID_DIFFICULTY__",
    });

    await expectValidationError(recipe, "difficulty");
  });
});

/**
 * ============================================================================
 * Preparation Time
 * ============================================================================
 */

describe("Recipe model - preparationTime", () => {
  test.each([1, 30, 120, Number.MAX_SAFE_INTEGER])(
    "accepts a positive safe integer: %s",
    async (preparationTime) => {
      const recipe = buildValidRecipe({
        preparationTime,
      });

      await expectValidDocument(recipe);
    }
  );

  test.each([
    0,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
    Infinity,
    -Infinity,
    NaN,
  ])("rejects an invalid preparationTime: %s", async (preparationTime) => {
    const recipe = buildValidRecipe({
      preparationTime,
    });

    await expectValidationError(recipe, "preparationTime");
  });
});

/**
 * ============================================================================
 * Default Servings
 * ============================================================================
 */

describe("Recipe model - defaultServings", () => {
  test.each([1, 2, 4, 100])(
    "accepts a valid serving count: %s",
    async (defaultServings) => {
      const recipe = buildValidRecipe({
        defaultServings,
      });

      await expectValidDocument(recipe);
    }
  );

  test.each([null, 0, -1, 101, 1.5, Infinity, NaN])(
    "rejects an invalid serving count: %s",
    async (defaultServings) => {
      const recipe = buildValidRecipe({
        defaultServings,
      });

      await expectValidationError(recipe, "defaultServings");
    }
  );
});

/**
 * ============================================================================
 * Image key
 * ============================================================================
 */

describe("Recipe model - imageKey", () => {
  test("accepts a valid image file key", async () => {
    const recipe = buildValidRecipe({
      imageKey: "recipe-file-key-123",
    });

    await expectValidDocument(recipe);
  });

  test("trims surrounding whitespace", async () => {
    const recipe = buildValidRecipe({
      imageKey: "  recipe-file-key-123  ",
    });

    await expectValidDocument(recipe);

    expect(recipe.imageKey).toBe("recipe-file-key-123");
  });

  test("rejects a missing image key", async () => {
    const recipe = buildValidRecipe({
      imageKey: undefined,
    });

    await expectValidationError(recipe, "imageKey");
  });

  test("rejects an empty image key", async () => {
    const recipe = buildValidRecipe({
      imageKey: "",
    });

    await expectValidationError(recipe, "imageKey");
  });

  test("rejects an image key exceeding the maximum length", async () => {
    const recipe = buildValidRecipe({
      imageKey: "a".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1),
    });

    await expectValidationError(recipe, "imageKey");
  });
});

/**
 * ============================================================================
 * Whitespace-only Strings
 * ============================================================================
 */

describe("Recipe model - whitespace-only strings", () => {
  test.each([
    { field: "title", value: "   " },
    { field: "slug", value: "   " },
    { field: "description", value: "   " },
    { field: "ingredients.0.name", value: "   " },
    { field: "steps.0.title", value: "   " },
    { field: "steps.0.description", value: "   " },
  ])(
    "rejects whitespace-only $field after trimming",
    async ({ field, value }) => {
      const recipe = buildValidRecipe();

      recipe.set(field, value);

      await expectValidationError(recipe, field);
    }
  );
});

/**
 * ============================================================================
 * Ingredient Schema
 * ============================================================================
 */

describe("Recipe model - ingredients", () => {
  test("trims ingredient names", () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "  Flour  ",
          quantity: 2,
          unit: "لیوان",
        },
      ],
    });

    expect(recipe.ingredients[0].name).toBe("Flour");
  });

  test("accepts an ingredient name with exactly the maximum length", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "a".repeat(RECIPE_LIMITS.MAX_INGREDIENT_NAME_LENGTH),
          quantity: 1,
          unit: "عدد",
        },
      ],
    });

    await expectValidDocument(recipe);
  });

  test("rejects an ingredient name exceeding the maximum length", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "a".repeat(RECIPE_LIMITS.MAX_INGREDIENT_NAME_LENGTH + 1),
          quantity: 1,
          unit: "عدد",
        },
      ],
    });

    await expectValidationError(recipe, "ingredients.0.name");
  });

  test.each([
    {
      field: "name",
      ingredient: {
        quantity: 1,
        unit: "گرم",
      },
    },
    {
      field: "unit",
      ingredient: {
        name: "Flour",
        quantity: 1,
      },
    },
  ])("requires ingredient $field", async ({ field, ingredient }) => {
    const recipe = buildValidRecipe({
      ingredients: [ingredient],
    });

    await expectValidationError(recipe, `ingredients.0.${field}`);
  });

  test.each(INGREDIENT_UNITS)(
    "accepts a valid ingredient unit: %s",
    async (unit) => {
      const recipe = buildValidRecipe({
        ingredients: [
          {
            name: "Ingredient",
            quantity: unit === "به مقدار کافی" ? null : 1,
            unit,
          },
        ],
      });

      await expectValidDocument(recipe);
    }
  );

  test("rejects an invalid ingredient unit", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "Flour",
          quantity: 1,
          unit: "__INVALID_UNIT__",
        },
      ],
    });

    await expectValidationError(recipe, "ingredients.0.unit");
  });

  test("accepts positive decimal quantities", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "Milk",
          quantity: 0.25,
          unit: "لیتر",
        },
      ],
    });

    await expectValidDocument(recipe);
  });

  test.each([0, -1, Infinity, -Infinity, NaN])(
    "rejects an invalid ingredient quantity: %s",
    async (quantity) => {
      const recipe = buildValidRecipe({
        ingredients: [
          {
            name: "Milk",
            quantity,
            unit: "میلی‌لیتر",
          },
        ],
      });

      await expectValidationError(recipe, "ingredients.0.quantity");
    }
  );

  test("requires quantity for units other than 'به مقدار کافی'", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "Sugar",
          unit: "گرم",
        },
      ],
    });

    await expectValidationError(recipe, "ingredients.0.quantity");
  });

  test("accepts null quantity when unit is 'به مقدار کافی'", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "Salt",
          quantity: null,
          unit: "به مقدار کافی",
        },
      ],
    });

    await expectValidDocument(recipe);
  });

  test("rejects a numeric quantity when unit is 'به مقدار کافی'", async () => {
    const recipe = buildValidRecipe({
      ingredients: [
        {
          name: "Salt",
          quantity: 1,
          unit: "به مقدار کافی",
        },
      ],
    });

    await expectValidationError(recipe, "ingredients.0.quantity");
  });

  test("rejects an empty ingredients array", async () => {
    const recipe = buildValidRecipe({
      ingredients: [],
    });

    await expectValidationError(recipe, "ingredients");
  });

  test("accepts the maximum allowed number of ingredients", async () => {
    const recipe = buildValidRecipe({
      ingredients: buildValidIngredients(RECIPE_LIMITS.MAX_INGREDIENTS),
    });

    await expectValidDocument(recipe);
  });

  test("rejects more than the maximum allowed number of ingredients", async () => {
    const recipe = buildValidRecipe({
      ingredients: buildValidIngredients(RECIPE_LIMITS.MAX_INGREDIENTS + 1),
    });

    await expectValidationError(recipe, "ingredients");
  });
});

/**
 * ============================================================================
 * Cooking Step Schema
 * ============================================================================
 */

describe("Recipe model - steps", () => {
  test("trims step title", () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "  Prepare ingredients  ",
          description: "Prepare all ingredients before starting to cook.",
        },
      ],
    });

    expect(recipe.steps[0].title).toBe("Prepare ingredients");
  });

  test("trims step description", () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "Prepare",
          description: "  Prepare all ingredients carefully.  ",
        },
      ],
    });

    expect(recipe.steps[0].description).toBe(
      "Prepare all ingredients carefully."
    );
  });

  test.each([
    {
      field: "order",
      step: {
        title: "Prepare",
        description: "Prepare all ingredients carefully.",
      },
    },
    {
      field: "title",
      step: {
        order: 1,
        description: "Prepare all ingredients carefully.",
      },
    },
    {
      field: "description",
      step: {
        order: 1,
        title: "Prepare",
      },
    },
  ])("requires step $field", async ({ field, step }) => {
    const recipe = buildValidRecipe({
      steps: [step],
    });

    await expectValidationError(recipe, `steps.0.${field}`);
  });

  test("rejects step order less than 1", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 0,
          title: "Prepare",
          description: "Prepare all ingredients carefully.",
        },
      ],
    });

    await expectValidationError(recipe, "steps.0.order");
  });

  test("accepts a step title with exactly the maximum length", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "a".repeat(RECIPE_LIMITS.MAX_STEP_TITLE_LENGTH),
          description: "Prepare all ingredients carefully.",
        },
      ],
    });

    await expectValidDocument(recipe);
  });

  test("rejects a step title exceeding the maximum length", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "a".repeat(RECIPE_LIMITS.MAX_STEP_TITLE_LENGTH + 1),
          description: "Prepare all ingredients carefully.",
        },
      ],
    });

    await expectValidationError(recipe, "steps.0.title");
  });

  test("accepts a step description with exactly the maximum length", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "Prepare",
          description: "a".repeat(RECIPE_LIMITS.MAX_STEP_DESCRIPTION_LENGTH),
        },
      ],
    });

    await expectValidDocument(recipe);
  });

  test("rejects a step description exceeding the maximum length", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "Prepare",
          description: "a".repeat(
            RECIPE_LIMITS.MAX_STEP_DESCRIPTION_LENGTH + 1
          ),
        },
      ],
    });

    await expectValidationError(recipe, "steps.0.description");
  });

  test("rejects an empty steps array", async () => {
    const recipe = buildValidRecipe({
      steps: [],
    });

    await expectValidationError(recipe, "steps");
  });

  test("rejects non-sequential step ordering", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "First step",
          description: "Prepare all ingredients carefully.",
        },
        {
          order: 3,
          title: "Second step",
          description: "Mix all ingredients together.",
        },
      ],
    });

    await expectValidationError(recipe, "steps");
  });

  test("rejects duplicated step ordering", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1,
          title: "First step",
          description: "Prepare all ingredients carefully.",
        },
        {
          order: 1,
          title: "Second step",
          description: "Mix all ingredients together.",
        },
      ],
    });

    await expectValidationError(recipe, "steps");
  });

  test("rejects a fractional step order", async () => {
    const recipe = buildValidRecipe({
      steps: [
        {
          order: 1.5,
          title: "Prepare",
          description: "Prepare all ingredients carefully.",
        },
      ],
    });

    await expectValidationError(recipe, "steps.0.order");
  });

  test("accepts the maximum allowed number of steps", async () => {
    const recipe = buildValidRecipe({
      steps: buildValidSteps(RECIPE_LIMITS.MAX_STEPS),
    });

    await expectValidDocument(recipe);
  });

  test("rejects more than the maximum allowed number of steps", async () => {
    const recipe = buildValidRecipe({
      steps: buildValidSteps(RECIPE_LIMITS.MAX_STEPS + 1),
    });

    await expectValidationError(recipe, "steps");
  });
});

/**
 * ============================================================================
 * Recipe Statistics - Average Rating
 * ============================================================================
 */

describe("Recipe model - averageRating", () => {
  test.each([0, 0.01, 0.5, 4.25, 4.99, 5])(
    "accepts a valid average rating: %s",
    async (averageRating) => {
      const recipe = buildValidRecipe({
        stats: {
          averageRating,
        },
      });

      await expectValidDocument(recipe);
    }
  );

  test.each([4.25 - DECIMAL_TOLERANCE / 2, 4.25 + DECIMAL_TOLERANCE / 2])(
    "accepts average ratings within decimal tolerance: %s",
    async (averageRating) => {
      const recipe = buildValidRecipe({
        stats: {
          averageRating,
        },
      });

      await expectValidDocument(recipe);
    }
  );

  test("accepts an average rating exactly at decimal tolerance", async () => {
    const recipe = buildValidRecipe({
      stats: {
        averageRating: DECIMAL_TOLERANCE,
      },
    });

    await expectValidDocument(recipe);
  });

  test.each([4.25 - DECIMAL_TOLERANCE * 2, 4.25 + DECIMAL_TOLERANCE * 2])(
    "rejects average ratings outside decimal tolerance: %s",
    async (averageRating) => {
      const recipe = buildValidRecipe({
        stats: {
          averageRating,
        },
      });

      await expectValidationError(recipe, "stats.averageRating");
    }
  );

  test.each([-1, -0.01, 5.01, 6])(
    "rejects an average rating outside the allowed range: %s",
    async (averageRating) => {
      const recipe = buildValidRecipe({
        stats: {
          averageRating,
        },
      });

      await expectValidationError(recipe, "stats.averageRating");
    }
  );

  test("rejects average ratings with more than two decimal places", async () => {
    const recipe = buildValidRecipe({
      stats: {
        averageRating: 4.256,
      },
    });

    await expectValidationError(recipe, "stats.averageRating");
  });

  test.each([Infinity, -Infinity, NaN, null])(
    "rejects an invalid average rating: %s",
    async (averageRating) => {
      const recipe = buildValidRecipe({
        stats: {
          averageRating,
        },
      });

      await expectValidationError(recipe, "stats.averageRating");
    }
  );
});

/**
 * ============================================================================
 * Recipe Statistics - Integer Counters
 * ============================================================================
 */

describe("Recipe model - integer statistics", () => {
  const integerStatisticFields = [
    "ratingCount",
    "ratingSum",
    "commentCount",
    "viewCount",
  ];

  test.each(integerStatisticFields)("accepts zero for %s", async (field) => {
    const recipe = buildValidRecipe({
      stats: {
        [field]: 0,
      },
    });

    await expectValidDocument(recipe);
  });

  test.each(integerStatisticFields)(
    "accepts Number.MAX_SAFE_INTEGER for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        stats: {
          [field]: Number.MAX_SAFE_INTEGER,
        },
      });

      await expectValidDocument(recipe);
    }
  );

  test.each(integerStatisticFields)(
    "rejects negative values for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        stats: {
          [field]: -1,
        },
      });

      await expectValidationError(recipe, `stats.${field}`);
    }
  );

  test.each(integerStatisticFields)(
    "rejects decimal values for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        stats: {
          [field]: 10.5,
        },
      });

      await expectValidationError(recipe, `stats.${field}`);
    }
  );

  test.each(integerStatisticFields)(
    "rejects values outside the safe integer range for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        stats: {
          [field]: Number.MAX_SAFE_INTEGER + 1,
        },
      });

      await expectValidationError(recipe, `stats.${field}`);
    }
  );

  test.each(integerStatisticFields)(
    "rejects infinite values for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        stats: {
          [field]: Infinity,
        },
      });

      await expectValidationError(recipe, `stats.${field}`);
    }
  );

  test.each(integerStatisticFields)("rejects NaN for %s", async (field) => {
    const recipe = buildValidRecipe({
      stats: {
        [field]: NaN,
      },
    });

    await expectValidationError(recipe, `stats.${field}`);
  });

  test.each(integerStatisticFields)(
    "rejects null values for %s",
    async (field) => {
      const recipe = buildValidRecipe({
        stats: {
          [field]: null,
        },
      });

      await expectValidationError(recipe, `stats.${field}`);
    }
  );
});

/**
 * ============================================================================
 * Calories
 * ============================================================================
 */

describe("Recipe model - calories", () => {
  test.each([null, 0, 100, 250.5])(
    "accepts a valid calorie value: %s",
    async (calories) => {
      const recipe = buildValidRecipe({
        calories,
      });

      await expectValidDocument(recipe);
    }
  );

  test("rejects negative calories", async () => {
    const recipe = buildValidRecipe({
      calories: -1,
    });

    await expectValidationError(recipe, "calories");
  });

  test.each([Infinity, -Infinity, NaN])(
    "rejects non-finite calories: %s",
    async (calories) => {
      const recipe = buildValidRecipe({
        calories,
      });

      await expectValidationError(recipe, "calories");
    }
  );
});

/**
 * ============================================================================
 * Deleted At
 * ============================================================================
 */

describe("Recipe model - deletedAt", () => {
  test("accepts null deletedAt", async () => {
    const recipe = buildValidRecipe({
      deletedAt: null,
    });

    await expectValidDocument(recipe);
  });

  test("accepts a valid deletion date", async () => {
    const recipe = buildValidRecipe({
      deletedAt: new Date("2026-01-01T10:00:00.000Z"),
    });

    await expectValidDocument(recipe);
  });

  test("rejects an invalid deletion date", async () => {
    const recipe = buildValidRecipe({
      deletedAt: "not-a-date",
    });

    await expectValidationError(recipe, "deletedAt");
  });
});

/**
 * ============================================================================
 * Embedded Schema Options
 * ============================================================================
 */

describe("Recipe model - embedded schema options", () => {
  test("does not generate independent IDs for ingredients", () => {
    const recipe = buildValidRecipe();

    expect(recipe.ingredients[0]._id).toBeUndefined();
  });

  test("does not generate independent IDs for cooking steps", () => {
    const recipe = buildValidRecipe();

    expect(recipe.steps[0]._id).toBeUndefined();
  });

  test("does not generate an independent ID for statistics", () => {
    const recipe = buildValidRecipe();

    expect(recipe.stats._id).toBeUndefined();
  });
});

/**
 * ============================================================================
 * Schema Options
 * ============================================================================
 */

describe("Recipe model - schema options", () => {
  test("enables timestamps", () => {
    expect(Recipe.schema.options.timestamps).toBe(true);
  });

  test("creates createdAt and updatedAt timestamps when saved", async () => {
    const recipe = await buildValidRecipe().save();

    expect(recipe.createdAt).toBeInstanceOf(Date);
    expect(recipe.updatedAt).toBeInstanceOf(Date);
  });
});

/**
 * ============================================================================
 * Index Definitions
 * ============================================================================
 */

describe("Recipe model - index definitions", () => {
  test("defines the author and creation-date compound index", () => {
    const index = findIndexByFields(Recipe.schema, {
      authorId: 1,
      createdAt: -1,
      _id: -1,
    });

    expect(index).toBeDefined();
  });

  test("defines the category and creation-date compound index", () => {
    const index = findIndexByFields(Recipe.schema, {
      categoryId: 1,
      createdAt: -1,
      _id: -1,
    });

    expect(index).toBeDefined();
  });

  test("defines the category and view-count compound index", () => {
    const index = findIndexByFields(Recipe.schema, {
      categoryId: 1,
      "stats.viewCount": -1,
      _id: -1,
    });

    expect(index).toBeDefined();
  });

  test("defines a unique slug index", () => {
    const index = findIndexByFields(Recipe.schema, {
      slug: 1,
    });

    expect(index).toBeDefined();
    expect(index[1]).toMatchObject({ unique: true });
  });

  test("defines the average-rating index", () => {
    const index = findIndexByFields(Recipe.schema, {
      "stats.averageRating": -1,
      _id: -1,
    });

    expect(index).toBeDefined();
  });

  test("defines the view-count index", () => {
    const index = findIndexByFields(Recipe.schema, {
      "stats.viewCount": -1,
      _id: -1,
    });

    expect(index).toBeDefined();
  });

  test("defines the creation-date index", () => {
    const index = findIndexByFields(Recipe.schema, {
      createdAt: -1,
      _id: -1,
    });

    expect(index).toBeDefined();
  });
});

/**
 * ============================================================================
 * Database Constraints
 * ============================================================================
 */

describe("Recipe model - database constraints", () => {
  test("rejects duplicate slugs after lowercase normalization", async () => {
    const firstRecipe = buildValidRecipe({
      slug: "unique-recipe-slug",
    });

    await firstRecipe.save();

    const secondRecipe = buildValidRecipe({
      slug: "UNIQUE-RECIPE-SLUG",
    });

    await expect(secondRecipe.save()).rejects.toMatchObject({
      code: 11000,
    });
  });

  test("allows different Recipes with different slugs", async () => {
    const firstRecipe = buildValidRecipe({
      slug: "first-recipe",
    });

    const secondRecipe = buildValidRecipe({
      slug: "second-recipe",
    });

    await firstRecipe.save();

    await expect(secondRecipe.save()).resolves.toBeDefined();
  });
});
