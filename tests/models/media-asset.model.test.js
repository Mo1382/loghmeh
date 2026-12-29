import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";

import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

import MediaAsset from "@/models/MediaAsset";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_LIMITS,
  MEDIA_MIME_TYPES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

import {
  expectValidationError,
  findIndexByFields,
} from "../helpers/mongoose-validation-helpers";

let mongoServer;

/**
 * ============================================================================
 * Test Setup
 * ============================================================================
 */

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();

  await mongoose.connect(mongoServer.getUri());

  // Ensure all MediaAsset indexes are ready before database-level tests run.
  await MediaAsset.init();
});

afterEach(async () => {
  await MediaAsset.deleteMany({});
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

const DEFAULT_FILE_KEY = "media-file-key-123";

/**
 * Build a valid MediaAsset document.
 *
 * The default UFS URL is generated from the provided file key so that
 * the URL and fileKey remain consistent unless explicitly overridden.
 */
function buildValidMediaAsset(overrides = {}) {
  const hasFileKey = Object.prototype.hasOwnProperty.call(overrides, "fileKey");

  const fileKey = hasFileKey ? overrides.fileKey : DEFAULT_FILE_KEY;

  const urlFileKey =
    typeof fileKey === "string" && fileKey.trim()
      ? fileKey.trim()
      : DEFAULT_FILE_KEY;

  return new MediaAsset({
    fileKey: DEFAULT_FILE_KEY,
    ufsUrl: `https://test-app.ufs.sh/f/${encodeURIComponent(urlFileKey)}`,
    ownerId: new mongoose.Types.ObjectId(),
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    mimeType: "image/webp",
    size: 250000,
    ...overrides,
  });
}

/**
 * Assert that a MediaAsset document passes validation.
 */
async function expectValidDocument(document) {
  await document.validate();
}

/**
 * ============================================================================
 * Basic Validity
 * ============================================================================
 */

describe("MediaAsset model - basic validity", () => {
  test("accepts a valid MediaAsset document", async () => {
    const mediaAsset = buildValidMediaAsset();

    await expectValidDocument(mediaAsset);
  });
});

/**
 * ============================================================================
 * Default Values
 * ============================================================================
 */

describe("MediaAsset model - defaults", () => {
  test("defaults status to UPLOADED", () => {
    const mediaAsset = buildValidMediaAsset();

    expect(mediaAsset.status).toBe(MEDIA_STATUSES.UPLOADED);
  });

  test("defaults attachedToType to null", () => {
    const mediaAsset = buildValidMediaAsset();

    expect(mediaAsset.attachedToType).toBeNull();
  });

  test("defaults attachedToId to null", () => {
    const mediaAsset = buildValidMediaAsset();

    expect(mediaAsset.attachedToId).toBeNull();
  });
});

/**
 * ============================================================================
 * Required Fields
 * ============================================================================
 */

describe("MediaAsset model - required fields", () => {
  const requiredFields = [
    "fileKey",
    "ufsUrl",
    "ownerId",
    "purpose",
    "mimeType",
    "size",
  ];

  test.each(requiredFields)("requires %s", async (field) => {
    const mediaAsset = buildValidMediaAsset({
      [field]: undefined,
    });

    await expectValidationError(mediaAsset, field);
  });

  test.each(requiredFields)(
    "requires %s when explicitly set to null",
    async (field) => {
      const mediaAsset = buildValidMediaAsset({
        [field]: null,
      });

      await expectValidationError(mediaAsset, field);
    }
  );
});

/**
 * ============================================================================
 * fileKey
 * ============================================================================
 */

describe("MediaAsset model - fileKey", () => {
  test("accepts a valid file key", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "recipe-image-123",
    });

    await expectValidDocument(mediaAsset);
  });

  test("trims surrounding whitespace", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "  recipe-image-123  ",
    });

    await expectValidDocument(mediaAsset);

    expect(mediaAsset.fileKey).toBe("recipe-image-123");
  });

  test("rejects an empty file key", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "",
    });

    await expectValidationError(mediaAsset, "fileKey");
  });

  test("rejects a whitespace-only file key", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "   ",
    });

    await expectValidationError(mediaAsset, "fileKey");
  });

  test("accepts a file key at the maximum allowed length", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "a".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH),
    });

    await expectValidDocument(mediaAsset);
  });

  test("rejects a file key exceeding the maximum allowed length", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "a".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1),
    });

    await expectValidationError(mediaAsset, "fileKey");
  });
});

/**
 * ============================================================================
 * ufsUrl
 * ============================================================================
 */

describe("MediaAsset model - ufsUrl", () => {
  test("accepts a valid UploadThing UFS URL", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "recipe-image-123",
      ufsUrl: "https://test-app.ufs.sh/f/recipe-image-123",
    });

    await expectValidDocument(mediaAsset);
  });

  test("trims surrounding whitespace", async () => {
    const mediaAsset = buildValidMediaAsset({
      ufsUrl: "  https://test-app.ufs.sh/f/media-file-key-123  ",
    });

    await expectValidDocument(mediaAsset);

    expect(mediaAsset.ufsUrl).toBe(
      "https://test-app.ufs.sh/f/media-file-key-123"
    );
  });

  test.each([
    "",
    "not-a-url",
    "http://test-app.ufs.sh/f/media-file-key-123",
    "https://ufs.sh/f/media-file-key-123",
    "https://one.two.ufs.sh/f/media-file-key-123",
    "https://example.com/f/media-file-key-123",
    "https://test-app.ufs.sh:8443/f/media-file-key-123",
    "https://user:password@test-app.ufs.sh/f/media-file-key-123",
    "https://test-app.ufs.sh/file/media-file-key-123",
    "https://test-app.ufs.sh/f/",
    "https://test-app.ufs.sh/f/media-file-key-123/extra",
    "https://test-app.ufs.sh/f/media-file-key-123?download=1",
    "https://test-app.ufs.sh/f/media-file-key-123#preview",
    "https://test-app.ufs.sh/f/%E0%A4%A",
  ])("rejects an invalid UploadThing URL: %s", async (ufsUrl) => {
    const mediaAsset = buildValidMediaAsset({
      ufsUrl,
    });

    await expectValidationError(mediaAsset, "ufsUrl");
  });

  test("rejects a URL that references a different file key", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "recipe-image-123",
      ufsUrl: "https://test-app.ufs.sh/f/another-image-456",
    });

    await expectValidationError(mediaAsset, "ufsUrl");
  });

  test("accepts an encoded file key when it matches the URL path", async () => {
    const mediaAsset = buildValidMediaAsset({
      fileKey: "recipe image 123",
    });

    await expectValidDocument(mediaAsset);
  });
});

/**
 * ============================================================================
 * ownerId
 * ============================================================================
 */

describe("MediaAsset model - ownerId", () => {
  test("accepts a valid ObjectId", async () => {
    const mediaAsset = buildValidMediaAsset({
      ownerId: new mongoose.Types.ObjectId(),
    });

    await expectValidDocument(mediaAsset);
  });

  test("rejects an invalid ObjectId", async () => {
    const mediaAsset = buildValidMediaAsset({
      ownerId: "not-an-object-id",
    });

    await expectValidationError(mediaAsset, "ownerId");
  });

  test("references User through ownerId", () => {
    const ownerPath = MediaAsset.schema.path("ownerId");

    expect(ownerPath.instance).toBe("ObjectId");
    expect(ownerPath.options.ref).toBe("User");
  });
});

/**
 * ============================================================================
 * purpose
 * ============================================================================
 */

describe("MediaAsset model - purpose", () => {
  test.each(Object.values(MEDIA_PURPOSES))(
    "accepts a valid purpose: %s",
    async (purpose) => {
      const mediaAsset = buildValidMediaAsset({
        purpose,
      });

      await expectValidDocument(mediaAsset);
    }
  );

  test("rejects an invalid purpose", async () => {
    const mediaAsset = buildValidMediaAsset({
      purpose: "__INVALID_PURPOSE__",
    });

    await expectValidationError(mediaAsset, "purpose");
  });
});

/**
 * ============================================================================
 * status
 * ============================================================================
 */

describe("MediaAsset model - status", () => {
  test.each([
    MEDIA_STATUSES.UPLOADED,
    MEDIA_STATUSES.DELETE_PENDING,
    MEDIA_STATUSES.DELETED,
  ])(
    "accepts a valid status without attachment references: %s",
    async (status) => {
      const mediaAsset = buildValidMediaAsset({
        status,
      });

      await expectValidDocument(mediaAsset);
    }
  );

  test("accepts ATTACHED status with valid attachment references", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: new mongoose.Types.ObjectId(),
    });

    await expectValidDocument(mediaAsset);
  });

  test("rejects an invalid status", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: "__INVALID_STATUS__",
    });

    await expectValidationError(mediaAsset, "status");
  });

  test("rejects null status", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: null,
    });

    await expectValidationError(mediaAsset, "status");
  });
});

/**
 * ============================================================================
 * mimeType
 * ============================================================================
 */

describe("MediaAsset model - mimeType", () => {
  test.each(MEDIA_MIME_TYPES)(
    "accepts a supported MIME type: %s",
    async (mimeType) => {
      const mediaAsset = buildValidMediaAsset({
        mimeType,
      });

      await expectValidDocument(mediaAsset);
    }
  );

  test("normalizes MIME type to lowercase", async () => {
    const mediaAsset = buildValidMediaAsset({
      mimeType: "IMAGE/WEBP",
    });

    await expectValidDocument(mediaAsset);

    expect(mediaAsset.mimeType).toBe("image/webp");
  });

  test("trims surrounding whitespace", async () => {
    const mediaAsset = buildValidMediaAsset({
      mimeType: "  image/webp  ",
    });

    await expectValidDocument(mediaAsset);

    expect(mediaAsset.mimeType).toBe("image/webp");
  });

  test("rejects an unsupported MIME type", async () => {
    const mediaAsset = buildValidMediaAsset({
      mimeType: "image/svg+xml",
    });

    await expectValidationError(mediaAsset, "mimeType");
  });
});

/**
 * ============================================================================
 * size
 * ============================================================================
 */

describe("MediaAsset model - size", () => {
  test.each([1, 100, 250000, MEDIA_LIMITS.MAX_FILE_SIZE_BYTES])(
    "accepts a valid file size: %s",
    async (size) => {
      const mediaAsset = buildValidMediaAsset({
        size,
      });

      await expectValidDocument(mediaAsset);
    }
  );

  test("rejects a file size exceeding the maximum allowed size", async () => {
    const mediaAsset = buildValidMediaAsset({
      size: MEDIA_LIMITS.MAX_FILE_SIZE_BYTES + 1,
    });

    await expectValidationError(mediaAsset, "size");
  });

  test.each([0, -1, 1.5, Infinity, -Infinity, NaN])(
    "rejects an invalid file size: %s",
    async (size) => {
      const mediaAsset = buildValidMediaAsset({
        size,
      });

      await expectValidationError(mediaAsset, "size");
    }
  );
});

/**
 * ============================================================================
 * Attachment References
 * ============================================================================
 */

describe("MediaAsset model - attachment references", () => {
  test("accepts null attachment references", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      attachedToType: null,
      attachedToId: null,
    });

    await expectValidDocument(mediaAsset);
  });

  test("accepts valid attachment references", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: MEDIA_STATUSES.ATTACHED,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: new mongoose.Types.ObjectId(),
    });

    await expectValidDocument(mediaAsset);
  });

  test("rejects an invalid attachedToType", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: "__INVALID_ENTITY__",
      attachedToId: new mongoose.Types.ObjectId(),
    });

    await expectValidationError(mediaAsset, "attachedToType");
  });

  test("rejects an invalid attachedToId", async () => {
    const mediaAsset = buildValidMediaAsset({
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: "not-an-object-id",
    });

    await expectValidationError(mediaAsset, "attachedToId");
  });

  test("rejects an attachment type without an attachment ID", async () => {
    const mediaAsset = buildValidMediaAsset({
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: null,
    });

    await expectValidationError(mediaAsset, "attachedToId");
  });

  test("rejects an attachment ID without an attachment type", async () => {
    const mediaAsset = buildValidMediaAsset({
      attachedToType: null,
      attachedToId: new mongoose.Types.ObjectId(),
    });

    await expectValidationError(mediaAsset, "attachedToId");
  });
});

/**
 * ============================================================================
 * Cross-field Validation
 * ============================================================================
 */

describe("MediaAsset model - cross-field validation", () => {
  test("rejects ATTACHED status without attachment references", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: null,
      attachedToId: null,
    });

    await expectValidationError(mediaAsset, "attachedToId");
  });

  test("rejects UPLOADED status with attachment references", async () => {
    const mediaAsset = buildValidMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: new mongoose.Types.ObjectId(),
    });

    await expectValidationError(mediaAsset, "attachedToId");
  });

  test.each([
    {
      purpose: MEDIA_PURPOSES.USER_AVATAR,
      entityType: MEDIA_ENTITY_TYPES.USER,
    },
    {
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      entityType: MEDIA_ENTITY_TYPES.RECIPE,
    },
    {
      purpose: MEDIA_PURPOSES.CATEGORY_ICON,
      entityType: MEDIA_ENTITY_TYPES.CATEGORY,
    },
  ])(
    "accepts the expected entity type for $purpose",
    async ({ purpose, entityType }) => {
      const mediaAsset = buildValidMediaAsset({
        purpose,
        status: MEDIA_STATUSES.ATTACHED,
        attachedToType: entityType,
        attachedToId: new mongoose.Types.ObjectId(),
      });

      await expectValidDocument(mediaAsset);
    }
  );

  test.each([
    {
      purpose: MEDIA_PURPOSES.USER_AVATAR,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
    },
    {
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.USER,
    },
    {
      purpose: MEDIA_PURPOSES.CATEGORY_ICON,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
    },
  ])(
    "rejects an entity type that does not match $purpose",
    async ({ purpose, attachedToType }) => {
      const mediaAsset = buildValidMediaAsset({
        purpose,
        status: MEDIA_STATUSES.ATTACHED,
        attachedToType,
        attachedToId: new mongoose.Types.ObjectId(),
      });

      await expectValidationError(mediaAsset, "attachedToType");
    }
  );

  test.each([MEDIA_STATUSES.DELETE_PENDING, MEDIA_STATUSES.DELETED])(
    "allows preserving attachment references in %s status",
    async (status) => {
      const mediaAsset = buildValidMediaAsset({
        purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
        status,
        attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
        attachedToId: new mongoose.Types.ObjectId(),
      });

      await expectValidDocument(mediaAsset);
    }
  );
});

/**
 * ============================================================================
 * Immutable Fields
 * ============================================================================
 */

describe("MediaAsset model - immutable fields", () => {
  const immutableFields = [
    "fileKey",
    "ufsUrl",
    "ownerId",
    "purpose",
    "mimeType",
    "size",
  ];

  const IMMUTABLE_FIELD_CASES = [
    {
      field: "fileKey",
      replacementValue: "replacement-file-key",
    },
    {
      field: "ufsUrl",
      replacementValue: "https://another-app.ufs.sh/f/media-file-key-123",
    },
    {
      field: "ownerId",
      replacementValue: new mongoose.Types.ObjectId(),
    },
    {
      field: "purpose",
      replacementValue: MEDIA_PURPOSES.USER_AVATAR,
    },
    {
      field: "mimeType",
      replacementValue: "image/png",
    },
    {
      field: "size",
      replacementValue: 250001,
    },
  ];

  test.each(immutableFields)("marks %s as immutable", (field) => {
    const schemaPath = MediaAsset.schema.path(field);

    expect(schemaPath.options.immutable).toBe(true);
  });

  test.each(IMMUTABLE_FIELD_CASES)(
    "does not allow changing $field after the asset is saved",
    async ({ field, replacementValue }) => {
      const mediaAsset = buildValidMediaAsset();

      await mediaAsset.save();

      const originalValue = mediaAsset.get(field);

      mediaAsset.set(field, replacementValue);

      // Mongoose should ignore changes to immutable paths on persisted documents.
      expect(mediaAsset.get(field)).toEqual(originalValue);

      await mediaAsset.save();

      const persistedAsset = await MediaAsset.findById(mediaAsset._id).lean();
      const persistedValue = persistedAsset[field];

      if (originalValue instanceof mongoose.Types.ObjectId) {
        expect(persistedValue.toString()).toBe(originalValue.toString());
      } else {
        expect(persistedValue).toBe(originalValue);
      }
    }
  );

  test.each(IMMUTABLE_FIELD_CASES)(
    "does not allow changing $field through findByIdAndUpdate",
    async ({ field, replacementValue }) => {
      const mediaAsset = buildValidMediaAsset();

      await mediaAsset.save();

      const originalValue = mediaAsset.get(field);

      const updatedMediaAsset = await MediaAsset.findByIdAndUpdate(
        mediaAsset._id,
        {
          $set: {
            [field]: replacementValue,
          },
        },
        {
          new: true,
          runValidators: true,
        }
      );

      expect(updatedMediaAsset).toBeDefined();

      if (originalValue instanceof mongoose.Types.ObjectId) {
        expect(updatedMediaAsset.get(field).toString()).toBe(
          originalValue.toString()
        );
      } else {
        expect(updatedMediaAsset.get(field)).toBe(originalValue);
      }
    }
  );
});

/**
 * ============================================================================
 * Schema Options
 * ============================================================================
 */

describe("MediaAsset model - schema options", () => {
  test("enables timestamps", () => {
    expect(MediaAsset.schema.options.timestamps).toBe(true);
  });
});

/**
 * ============================================================================
 * Index Definitions
 * ============================================================================
 */

describe("MediaAsset model - index definitions", () => {
  test("defines a unique fileKey index", () => {
    const index = findIndexByFields(MediaAsset.schema, {
      fileKey: 1,
    });

    expect(index).toBeDefined();
    expect(index[1]).toMatchObject({
      unique: true,
    });
  });

  test("defines the owner-purpose-status index", () => {
    const index = findIndexByFields(MediaAsset.schema, {
      ownerId: 1,
      purpose: 1,
      status: 1,
      createdAt: -1,
    });

    expect(index).toBeDefined();
  });

  test("defines the status-createdAt index", () => {
    const index = findIndexByFields(MediaAsset.schema, {
      status: 1,
      createdAt: 1,
    });

    expect(index).toBeDefined();
  });

  test("defines a unique partial index for active attachments", () => {
    const index = findIndexByFields(MediaAsset.schema, {
      attachedToType: 1,
      attachedToId: 1,
      purpose: 1,
    });

    expect(index).toBeDefined();

    expect(index[1]).toMatchObject({
      unique: true,
      partialFilterExpression: {
        status: MEDIA_STATUSES.ATTACHED,
      },
    });
  });
});

/**
 * ============================================================================
 * Database Constraints
 * ============================================================================
 */

describe("MediaAsset model - database constraints", () => {
  test("rejects duplicate file keys", async () => {
    const firstAsset = buildValidMediaAsset({
      fileKey: "duplicate-file-key",
    });

    await firstAsset.save();

    const secondAsset = buildValidMediaAsset({
      fileKey: "duplicate-file-key",
    });

    await expect(secondAsset.save()).rejects.toMatchObject({
      code: 11000,
    });
  });

  test("rejects multiple ATTACHED assets with the same entity and purpose", async () => {
    const recipeId = new mongoose.Types.ObjectId();

    const firstAsset = buildValidMediaAsset({
      fileKey: "first-recipe-image",
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    });

    await firstAsset.save();

    const secondAsset = buildValidMediaAsset({
      fileKey: "second-recipe-image",
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    });

    await expect(secondAsset.save()).rejects.toMatchObject({
      code: 11000,
    });
  });

  test.each([MEDIA_STATUSES.DELETE_PENDING, MEDIA_STATUSES.DELETED])(
    "allows a %s asset alongside an ATTACHED asset with the same target",
    async (nonAttachedStatus) => {
      const recipeId = new mongoose.Types.ObjectId();

      const attachedAsset = buildValidMediaAsset({
        fileKey: "attached-recipe-image",
        purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
        status: MEDIA_STATUSES.ATTACHED,
        attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
        attachedToId: recipeId,
      });

      await attachedAsset.save();

      const nonAttachedAsset = buildValidMediaAsset({
        fileKey: `non-attached-${nonAttachedStatus.toLowerCase()}-image`,
        purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
        status: nonAttachedStatus,
        attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
        attachedToId: recipeId,
      });

      await expect(nonAttachedAsset.save()).resolves.toBeDefined();
    }
  );
});
