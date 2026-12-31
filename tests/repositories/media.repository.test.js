import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import MediaAsset from "@/models/MediaAsset";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

import {
  attachUploadedMediaAsset,
  createMediaAsset,
  findAttachedMediaAsset,
  findAttachedRecipeImageMediaAssets,
  findAttachedUserAvatarMediaAssets,
  findExpiredUploadedMediaAssets,
  findMediaAssetByFileKey,
  findMediaAssetById,
  findMediaAssetsPendingDeletion,
  findOwnedUploadedMediaAsset,
  markExpiredUploadedMediaAssetDeletePending,
  markMediaAssetDeletePending,
  markMediaAssetDeleted,
} from "@/repositories/media.repository";

/**
 * ============================================================================
 * Constants
 * ============================================================================
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const EXPECTED_ENTITY_TYPES = Object.freeze({
  [MEDIA_PURPOSES.USER_AVATAR]: MEDIA_ENTITY_TYPES.USER,
  [MEDIA_PURPOSES.RECIPE_IMAGE]: MEDIA_ENTITY_TYPES.RECIPE,
  [MEDIA_PURPOSES.CATEGORY_ICON]: MEDIA_ENTITY_TYPES.CATEGORY,
});

const ATTACHMENT_CASES = [
  {
    purpose: MEDIA_PURPOSES.USER_AVATAR,
    attachedToType: MEDIA_ENTITY_TYPES.USER,
  },
  {
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
  },
  {
    purpose: MEDIA_PURPOSES.CATEGORY_ICON,
    attachedToType: MEDIA_ENTITY_TYPES.CATEGORY,
  },
];

/**
 * ============================================================================
 * Test State
 * ============================================================================
 */

let mongoServer;

let fileKeySequence = 0;

/**
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Generate a unique UploadThing file key for each test document.
 */
function nextFileKey() {
  fileKeySequence += 1;

  return `media-file-${fileKeySequence}`;
}

/**
 * Build valid MediaAsset creation data.
 *
 * The default UFS URL is generated from fileKey to keep both values
 * consistent unless ufsUrl is explicitly overridden.
 */
function buildValidMediaAssetData(overrides = {}) {
  const hasFileKey = Object.prototype.hasOwnProperty.call(overrides, "fileKey");

  const fileKey = hasFileKey ? overrides.fileKey : nextFileKey();

  const data = {
    fileKey,
    ufsUrl: `https://test-app.ufs.sh/f/${encodeURIComponent(fileKey)}`,
    ownerId: new mongoose.Types.ObjectId(),
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    mimeType: "image/webp",
    size: 250000,
    ...overrides,
  };

  if (!Object.prototype.hasOwnProperty.call(overrides, "ufsUrl")) {
    data.ufsUrl = `https://test-app.ufs.sh/f/${encodeURIComponent(fileKey)}`;
  }

  return data;
}

/**
 * Persist a valid MediaAsset through Mongoose.
 *
 * Document validation and schema defaults are applied.
 */
async function createStoredMediaAsset(overrides = {}) {
  return MediaAsset.create(buildValidMediaAssetData(overrides));
}

/**
 * Build valid attachment references for the specified purpose.
 */
function buildAttachmentData(
  purpose = MEDIA_PURPOSES.RECIPE_IMAGE,
  attachedToId = new mongoose.Types.ObjectId()
) {
  return {
    attachedToType: EXPECTED_ENTITY_TYPES[purpose],
    attachedToId,
  };
}

/**
 * Build a valid MediaAsset with ATTACHED status.
 */
async function createAttachedMediaAsset(overrides = {}) {
  const purpose = overrides.purpose ?? MEDIA_PURPOSES.RECIPE_IMAGE;

  return createStoredMediaAsset({
    status: MEDIA_STATUSES.ATTACHED,
    purpose,
    ...buildAttachmentData(purpose),
    ...overrides,
  });
}

/**
 * Build a valid attached User avatar MediaAsset.
 *
 * The uploader and attachment target are the same User.
 */
async function createAttachedUserAvatar(userId, overrides = {}) {
  return createAttachedMediaAsset({
    ownerId: userId,
    purpose: MEDIA_PURPOSES.USER_AVATAR,
    attachedToType: MEDIA_ENTITY_TYPES.USER,
    attachedToId: userId,
    ...overrides,
  });
}

/**
 * Build the input expected by attachUploadedMediaAsset().
 */
function buildAttachmentInput(mediaAsset, overrides = {}) {
  return {
    fileKey: mediaAsset.fileKey,
    ownerId: mediaAsset.ownerId,
    purpose: mediaAsset.purpose,
    attachedToType: EXPECTED_ENTITY_TYPES[mediaAsset.purpose],
    attachedToId: new mongoose.Types.ObjectId(),
    ...overrides,
  };
}

/**
 * Change createdAt directly in MongoDB.
 *
 * Using the native collection avoids Mongoose timestamps middleware
 * replacing the requested date.
 */
async function setCreatedAt(mediaAsset, createdAt) {
  await MediaAsset.collection.updateOne(
    {
      _id: mediaAsset._id,
    },
    {
      $set: {
        createdAt,
      },
    }
  );
}

/**
 * Insert a MediaAsset directly into MongoDB.
 *
 * This intentionally bypasses Mongoose validation middleware.
 * It is only used to test repository filters against inconsistent
 * records that should not normally be created through the Model.
 */
async function insertRawMediaAsset(overrides = {}) {
  const now = new Date();

  const document = {
    ...buildValidMediaAssetData(overrides),
    _id: new mongoose.Types.ObjectId(),
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };

  await MediaAsset.collection.insertOne(document);

  return document;
}

/**
 * ============================================================================
 * MongoDB Test Lifecycle
 * ============================================================================
 */

beforeAll(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: "wiredTiger",
    },
  });

  await mongoose.connect(mongoServer.getUri());

  // Ensure all MediaAsset indexes exist before database tests run.
  await MediaAsset.init();
});

beforeEach(async () => {
  await MediaAsset.deleteMany({});

  fileKeySequence = 0;
});

afterAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  if (mongoServer) {
    await mongoServer.stop();
  }
});

/**
 * ============================================================================
 * findMediaAssetById()
 * ============================================================================
 */

describe("findMediaAssetById()", () => {
  it.each(Object.values(MEDIA_STATUSES))(
    "finds a MediaAsset with %s status",
    async (status) => {
      const overrides =
        status === MEDIA_STATUSES.ATTACHED
          ? {
              status,
              ...buildAttachmentData(),
            }
          : {
              status,
            };

      const mediaAsset = await createStoredMediaAsset(overrides);

      const result = await findMediaAssetById(mediaAsset._id);

      expect(result).not.toBeNull();
      expect(result._id.toString()).toBe(mediaAsset._id.toString());
      expect(result.status).toBe(status);
    }
  );

  it("returns null when the MediaAsset does not exist", async () => {
    const mediaAssetId = new mongoose.Types.ObjectId();

    const result = await findMediaAssetById(mediaAssetId);

    expect(result).toBeNull();
  });
});

/**
 * ============================================================================
 * findMediaAssetByFileKey()
 * ============================================================================
 */

describe("findMediaAssetByFileKey()", () => {
  it("finds a MediaAsset by its UploadThing file key", async () => {
    const mediaAsset = await createStoredMediaAsset();

    const result = await findMediaAssetByFileKey(mediaAsset.fileKey);

    expect(result).not.toBeNull();
    expect(result._id.toString()).toBe(mediaAsset._id.toString());
    expect(result.fileKey).toBe(mediaAsset.fileKey);
  });

  it("returns null when the file key does not exist", async () => {
    const result = await findMediaAssetByFileKey("non-existing-file-key");

    expect(result).toBeNull();
  });
});

/**
 * ============================================================================
 * findOwnedUploadedMediaAsset()
 * ============================================================================
 */

describe("findOwnedUploadedMediaAsset()", () => {
  it("finds an uploaded MediaAsset belonging to the specified owner", async () => {
    const ownerId = new mongoose.Types.ObjectId();

    const mediaAsset = await createStoredMediaAsset({
      ownerId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      status: MEDIA_STATUSES.UPLOADED,
    });

    const result = await findOwnedUploadedMediaAsset({
      fileKey: mediaAsset.fileKey,
      ownerId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    expect(result).not.toBeNull();
    expect(result._id.toString()).toBe(mediaAsset._id.toString());
    expect(result.ownerId.toString()).toBe(ownerId.toString());
    expect(result.status).toBe(MEDIA_STATUSES.UPLOADED);
  });

  it("returns null when the owner does not match", async () => {
    const mediaAsset = await createStoredMediaAsset();

    const result = await findOwnedUploadedMediaAsset({
      fileKey: mediaAsset.fileKey,
      ownerId: new mongoose.Types.ObjectId(),
      purpose: mediaAsset.purpose,
    });

    expect(result).toBeNull();
  });

  it("returns null when the purpose does not match", async () => {
    const mediaAsset = await createStoredMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    const result = await findOwnedUploadedMediaAsset({
      fileKey: mediaAsset.fileKey,
      ownerId: mediaAsset.ownerId,
      purpose: MEDIA_PURPOSES.USER_AVATAR,
    });

    expect(result).toBeNull();
  });

  it("returns null when the asset is not UPLOADED", async () => {
    const mediaAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const result = await findOwnedUploadedMediaAsset({
      fileKey: mediaAsset.fileKey,
      ownerId: mediaAsset.ownerId,
      purpose: mediaAsset.purpose,
    });

    expect(result).toBeNull();
  });

  it("returns null when the file key does not match", async () => {
    const mediaAsset = await createStoredMediaAsset();

    const result = await findOwnedUploadedMediaAsset({
      fileKey: "another-file-key",
      ownerId: mediaAsset.ownerId,
      purpose: mediaAsset.purpose,
    });

    expect(result).toBeNull();
  });
});

/**
 * ============================================================================
 * findAttachedMediaAsset()
 * ============================================================================
 */

describe("findAttachedMediaAsset()", () => {
  it("finds the attached MediaAsset for the specified entity and purpose", async () => {
    const attachedToId = new mongoose.Types.ObjectId();

    const mediaAsset = await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId,
    });

    const result = await findAttachedMediaAsset({
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    expect(result).not.toBeNull();
    expect(result._id.toString()).toBe(mediaAsset._id.toString());
    expect(result.status).toBe(MEDIA_STATUSES.ATTACHED);
  });

  it("returns null when the entity ID does not match", async () => {
    const mediaAsset = await createAttachedMediaAsset();

    const result = await findAttachedMediaAsset({
      attachedToType: mediaAsset.attachedToType,
      attachedToId: new mongoose.Types.ObjectId(),
      purpose: mediaAsset.purpose,
    });

    expect(result).toBeNull();
  });

  it("returns null when the purpose does not match", async () => {
    const mediaAsset = await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    const result = await findAttachedMediaAsset({
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: mediaAsset.attachedToId,
      purpose: MEDIA_PURPOSES.USER_AVATAR,
    });

    expect(result).toBeNull();
  });

  it("does not return assets whose status is not ATTACHED", async () => {
    const attachedToId = new mongoose.Types.ObjectId();

    await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
      ...buildAttachmentData(MEDIA_PURPOSES.RECIPE_IMAGE, attachedToId),
    });

    const result = await findAttachedMediaAsset({
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    expect(result).toBeNull();
  });
});

/**
 * ============================================================================
 * findAttachedUserAvatarMediaAssets()
 * ============================================================================
 */

describe("findAttachedUserAvatarMediaAssets()", () => {
  it("finds attached avatar assets for multiple Users", async () => {
    const firstUserId = new mongoose.Types.ObjectId();
    const secondUserId = new mongoose.Types.ObjectId();
    const unrelatedUserId = new mongoose.Types.ObjectId();

    const firstAvatar = await createAttachedUserAvatar(firstUserId);
    const secondAvatar = await createAttachedUserAvatar(secondUserId);

    // This avatar must not be returned because it was not requested.
    await createAttachedUserAvatar(unrelatedUserId);

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId: firstUserId,
        avatarKey: firstAvatar.fileKey,
      },
      {
        userId: secondUserId,
        avatarKey: secondAvatar.fileKey,
      },
    ]);

    expect(result).toHaveLength(2);

    expect(result.map((asset) => asset._id.toString())).toEqual(
      expect.arrayContaining([
        firstAvatar._id.toString(),
        secondAvatar._id.toString(),
      ])
    );
  });

  it("returns an empty array when no avatar references are provided", async () => {
    const result = await findAttachedUserAvatarMediaAssets([]);

    expect(result).toEqual([]);
  });

  it("returns no asset when the file key does not match", async () => {
    const userId = new mongoose.Types.ObjectId();

    await createAttachedUserAvatar(userId);

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey: "another-file-key",
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the owner does not match", async () => {
    const userId = new mongoose.Types.ObjectId();
    const anotherOwnerId = new mongoose.Types.ObjectId();

    const mediaAsset = await createAttachedUserAvatar(userId, {
      ownerId: anotherOwnerId,
    });

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the attachment target does not match", async () => {
    const userId = new mongoose.Types.ObjectId();
    const anotherUserId = new mongoose.Types.ObjectId();

    const mediaAsset = await createAttachedUserAvatar(userId, {
      attachedToId: anotherUserId,
    });

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the purpose is not USER_AVATAR", async () => {
    const userId = new mongoose.Types.ObjectId();

    const mediaAsset = await insertRawMediaAsset({
      ownerId: userId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.USER,
      attachedToId: userId,
    });

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the status is not ATTACHED", async () => {
    const userId = new mongoose.Types.ObjectId();

    const mediaAsset = await createAttachedUserAvatar(userId, {
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the attachment entity type does not match", async () => {
    const userId = new mongoose.Types.ObjectId();

    // Deliberately insert an inconsistent record to test the repository filter.
    const mediaAsset = await insertRawMediaAsset({
      ownerId: userId,
      purpose: MEDIA_PURPOSES.USER_AVATAR,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: userId,
    });

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("throws when avatar references are not an array", () => {
    expect(() => findAttachedUserAvatarMediaAssets(null)).toThrow(TypeError);
    expect(() => findAttachedUserAvatarMediaAssets({})).toThrow(TypeError);
  });

  it.each([
    {
      userId: null,
      avatarKey: "avatar-file",
    },
    {
      userId: undefined,
      avatarKey: "avatar-file",
    },
    {
      userId: new mongoose.Types.ObjectId(),
      avatarKey: null,
    },
    {
      userId: new mongoose.Types.ObjectId(),
      avatarKey: undefined,
    },
    {
      userId: new mongoose.Types.ObjectId(),
      avatarKey: "",
    },
    {
      userId: new mongoose.Types.ObjectId(),
      avatarKey: "   ",
    },
    {
      userId: new mongoose.Types.ObjectId(),
      avatarKey: 123,
    },
  ])("throws when an avatar reference is invalid: $avatarKey", (reference) => {
    expect(() => findAttachedUserAvatarMediaAssets([reference])).toThrow(
      TypeError
    );
  });

  it("does not combine User IDs and avatar keys across different references", async () => {
    const firstUserId = new mongoose.Types.ObjectId();
    const secondUserId = new mongoose.Types.ObjectId();

    const secondAvatar = await createAttachedUserAvatar(secondUserId);

    const result = await findAttachedUserAvatarMediaAssets([
      {
        userId: firstUserId,
        avatarKey: secondAvatar.fileKey,
      },
      {
        userId: secondUserId,
        avatarKey: "non-existing-file-key",
      },
    ]);

    expect(result).toHaveLength(0);
  });
});

/**
 * ============================================================================
 * findAttachedRecipeImageMediaAssets()
 * ============================================================================
 */

describe("findAttachedRecipeImageMediaAssets()", () => {
  it("finds attached Recipe image assets for multiple Recipes in a single query", async () => {
    const firstRecipeId = new mongoose.Types.ObjectId();
    const secondRecipeId = new mongoose.Types.ObjectId();
    const unrelatedRecipeId = new mongoose.Types.ObjectId();

    const firstImage = await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: firstRecipeId,
    });

    const secondImage = await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: secondRecipeId,
    });

    // This image must not be returned because it was not requested.
    await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: unrelatedRecipeId,
    });

    const findSpy = vi.spyOn(MediaAsset, "find");

    let result;

    try {
      result = await findAttachedRecipeImageMediaAssets([
        {
          recipeId: firstRecipeId,
          imageKey: firstImage.fileKey,
        },
        {
          recipeId: secondRecipeId,
          imageKey: secondImage.fileKey,
        },
      ]);

      // All requested references must be resolved by one database query.
      expect(findSpy).toHaveBeenCalledTimes(1);
    } finally {
      findSpy.mockRestore();
    }

    expect(result).toHaveLength(2);

    expect(result.map((asset) => asset._id.toString())).toEqual(
      expect.arrayContaining([
        firstImage._id.toString(),
        secondImage._id.toString(),
      ])
    );
  });

  it("returns an empty array when no Recipe image references are provided", async () => {
    const findSpy = vi.spyOn(MediaAsset, "find");

    try {
      const result = await findAttachedRecipeImageMediaAssets([]);

      expect(result).toEqual([]);
      expect(findSpy).not.toHaveBeenCalled();
    } finally {
      findSpy.mockRestore();
    }
  });

  it("returns no asset when the file key does not match", async () => {
    const recipeId = new mongoose.Types.ObjectId();

    await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    });

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId,
        imageKey: "another-file-key",
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the attachment target does not match", async () => {
    const requestedRecipeId = new mongoose.Types.ObjectId();
    const actualRecipeId = new mongoose.Types.ObjectId();

    const mediaAsset = await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: actualRecipeId,
    });

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId: requestedRecipeId,
        imageKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the purpose is not RECIPE_IMAGE", async () => {
    const recipeId = new mongoose.Types.ObjectId();

    const mediaAsset = await insertRawMediaAsset({
      purpose: MEDIA_PURPOSES.CATEGORY_ICON,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    });

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId,
        imageKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the status is not ATTACHED", async () => {
    const recipeId = new mongoose.Types.ObjectId();

    const mediaAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    });

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId,
        imageKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("returns no asset when the attachment entity type does not match", async () => {
    const recipeId = new mongoose.Types.ObjectId();

    // Deliberately insert an inconsistent record to test the repository filter.
    const mediaAsset = await insertRawMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      status: MEDIA_STATUSES.ATTACHED,
      attachedToType: MEDIA_ENTITY_TYPES.CATEGORY,
      attachedToId: recipeId,
    });

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId,
        imageKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("does not restrict the original uploader to the Recipe author", async () => {
    const recipeId = new mongoose.Types.ObjectId();
    const recipeAuthorId = new mongoose.Types.ObjectId();
    const uploaderId = new mongoose.Types.ObjectId();

    const mediaAsset = await createAttachedMediaAsset({
      ownerId: uploaderId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: recipeId,
    });

    expect(uploaderId.toString()).not.toBe(recipeAuthorId.toString());

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId,
        imageKey: mediaAsset.fileKey,
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]._id.toString()).toBe(mediaAsset._id.toString());
    expect(result[0].ownerId.toString()).toBe(uploaderId.toString());
  });

  it("does not combine Recipe IDs and image keys across different references", async () => {
    const firstRecipeId = new mongoose.Types.ObjectId();
    const secondRecipeId = new mongoose.Types.ObjectId();

    const secondImage = await createAttachedMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: secondRecipeId,
    });

    const result = await findAttachedRecipeImageMediaAssets([
      {
        recipeId: firstRecipeId,
        imageKey: secondImage.fileKey,
      },
      {
        recipeId: secondRecipeId,
        imageKey: "non-existing-file-key",
      },
    ]);

    expect(result).toHaveLength(0);
  });

  it("throws when Recipe references are not an array", () => {
    expect(() => findAttachedRecipeImageMediaAssets(null)).toThrow(TypeError);
    expect(() => findAttachedRecipeImageMediaAssets({})).toThrow(TypeError);
  });

  it("throws when a Recipe image reference is null", () => {
    expect(() => findAttachedRecipeImageMediaAssets([null])).toThrow(TypeError);
  });

  it.each([
    {
      recipeId: null,
      imageKey: "recipe-image-file",
    },
    {
      recipeId: undefined,
      imageKey: "recipe-image-file",
    },
    {
      recipeId: new mongoose.Types.ObjectId(),
      imageKey: null,
    },
    {
      recipeId: new mongoose.Types.ObjectId(),
      imageKey: undefined,
    },
    {
      recipeId: new mongoose.Types.ObjectId(),
      imageKey: "",
    },
    {
      recipeId: new mongoose.Types.ObjectId(),
      imageKey: "   ",
    },
    {
      recipeId: new mongoose.Types.ObjectId(),
      imageKey: 123,
    },
  ])(
    "throws when a Recipe image reference is invalid: $imageKey",
    (reference) => {
      expect(() => findAttachedRecipeImageMediaAssets([reference])).toThrow(
        TypeError
      );
    }
  );
});

/**
 * ============================================================================
 * createMediaAsset()
 * ============================================================================
 */

describe("createMediaAsset()", () => {
  it("creates and returns a MediaAsset document", async () => {
    const mediaAssetData = buildValidMediaAssetData();

    const result = await createMediaAsset(mediaAssetData);

    expect(result).toBeInstanceOf(MediaAsset);
    expect(result._id).toBeDefined();
    expect(result.fileKey).toBe(mediaAssetData.fileKey);
    expect(result.ufsUrl).toBe(mediaAssetData.ufsUrl);
    expect(result.ownerId.toString()).toBe(mediaAssetData.ownerId.toString());
    expect(result.purpose).toBe(mediaAssetData.purpose);

    expect(result.status).toBe(MEDIA_STATUSES.UPLOADED);
    expect(result.attachedToType).toBeNull();
    expect(result.attachedToId).toBeNull();
  });

  it("persists the created MediaAsset", async () => {
    const mediaAssetData = buildValidMediaAssetData();

    const createdMediaAsset = await createMediaAsset(mediaAssetData);

    const storedMediaAsset = await MediaAsset.findById(createdMediaAsset._id);

    expect(storedMediaAsset).not.toBeNull();
    expect(storedMediaAsset.fileKey).toBe(mediaAssetData.fileKey);
  });
});

/**
 * ============================================================================
 * attachUploadedMediaAsset()
 * ============================================================================
 */

describe("attachUploadedMediaAsset()", () => {
  it.each(ATTACHMENT_CASES)(
    "attaches a $purpose asset to its expected $attachedToType entity",
    async ({ purpose, attachedToType }) => {
      const mediaAsset = await createStoredMediaAsset({
        purpose,
        status: MEDIA_STATUSES.UPLOADED,
      });

      const attachedToId = new mongoose.Types.ObjectId();

      const result = await attachUploadedMediaAsset({
        fileKey: mediaAsset.fileKey,
        ownerId: mediaAsset.ownerId,
        purpose,
        attachedToType,
        attachedToId,
      });

      expect(result).not.toBeNull();
      expect(result._id.toString()).toBe(mediaAsset._id.toString());
      expect(result.status).toBe(MEDIA_STATUSES.ATTACHED);
      expect(result.attachedToType).toBe(attachedToType);
      expect(result.attachedToId.toString()).toBe(attachedToId.toString());

      const storedMediaAsset = await MediaAsset.findById(mediaAsset._id);

      expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.ATTACHED);
      expect(storedMediaAsset.attachedToType).toBe(attachedToType);
      expect(storedMediaAsset.attachedToId.toString()).toBe(
        attachedToId.toString()
      );
    }
  );

  it("throws when the entity type does not match the media purpose", () => {
    const input = {
      fileKey: "media-file",
      ownerId: new mongoose.Types.ObjectId(),
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.USER,
      attachedToId: new mongoose.Types.ObjectId(),
    };

    expect(() => attachUploadedMediaAsset(input)).toThrow(TypeError);
  });

  it("throws when the media purpose is invalid", () => {
    const input = {
      fileKey: "media-file",
      ownerId: new mongoose.Types.ObjectId(),
      purpose: "__INVALID_PURPOSE__",
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: new mongoose.Types.ObjectId(),
    };

    expect(() => attachUploadedMediaAsset(input)).toThrow(TypeError);
  });

  it("throws when the attachment target ID is null", () => {
    const input = {
      fileKey: "media-file",
      ownerId: new mongoose.Types.ObjectId(),
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: null,
    };

    expect(() => attachUploadedMediaAsset(input)).toThrow(TypeError);
  });

  it("throws when the attachment target ID is undefined", () => {
    const input = {
      fileKey: "media-file",
      ownerId: new mongoose.Types.ObjectId(),
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: undefined,
    };

    expect(() => attachUploadedMediaAsset(input)).toThrow(TypeError);
  });

  it("returns null when the file belongs to another owner", async () => {
    const mediaAsset = await createStoredMediaAsset();

    const result = await attachUploadedMediaAsset(
      buildAttachmentInput(mediaAsset, {
        ownerId: new mongoose.Types.ObjectId(),
      })
    );

    expect(result).toBeNull();
  });

  it("returns null when the file key does not match", async () => {
    const mediaAsset = await createStoredMediaAsset();

    const result = await attachUploadedMediaAsset(
      buildAttachmentInput(mediaAsset, {
        fileKey: "another-file-key",
      })
    );

    expect(result).toBeNull();
  });

  it("returns null when the purpose does not match", async () => {
    const mediaAsset = await createStoredMediaAsset({
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    const result = await attachUploadedMediaAsset(
      buildAttachmentInput(mediaAsset, {
        purpose: MEDIA_PURPOSES.USER_AVATAR,
        attachedToType: MEDIA_ENTITY_TYPES.USER,
      })
    );

    expect(result).toBeNull();
  });

  it.each([
    MEDIA_STATUSES.DELETE_PENDING,
    MEDIA_STATUSES.ATTACHED,
    MEDIA_STATUSES.DELETED,
  ])("returns null when the asset status is %s", async (status) => {
    const mediaAsset =
      status === MEDIA_STATUSES.ATTACHED
        ? await createAttachedMediaAsset()
        : await createStoredMediaAsset({ status });

    const result = await attachUploadedMediaAsset(
      buildAttachmentInput(mediaAsset)
    );

    expect(result).toBeNull();
  });

  it("does not allow two assets of the same purpose to be attached to the same entity", async () => {
    const attachedToId = new mongoose.Types.ObjectId();
    const ownerId = new mongoose.Types.ObjectId();

    const firstAsset = await createStoredMediaAsset({
      ownerId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    const secondAsset = await createStoredMediaAsset({
      ownerId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    const attachmentInput = {
      ownerId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId,
    };

    const firstResult = await attachUploadedMediaAsset({
      ...attachmentInput,
      fileKey: firstAsset.fileKey,
    });

    expect(firstResult).not.toBeNull();

    await expect(
      attachUploadedMediaAsset({
        ...attachmentInput,
        fileKey: secondAsset.fileKey,
      })
    ).rejects.toMatchObject({
      code: 11000,
    });

    const storedSecondAsset = await MediaAsset.findById(secondAsset._id);

    expect(storedSecondAsset.status).toBe(MEDIA_STATUSES.UPLOADED);
    expect(storedSecondAsset.attachedToType).toBeNull();
    expect(storedSecondAsset.attachedToId).toBeNull();
  });
});

/**
 * ============================================================================
 * markMediaAssetDeletePending()
 * ============================================================================
 */

describe("markMediaAssetDeletePending()", () => {
  it.each([
    MEDIA_STATUSES.UPLOADED,
    MEDIA_STATUSES.ATTACHED,
    MEDIA_STATUSES.DELETE_PENDING,
  ])("transitions a %s asset to DELETE_PENDING", async (status) => {
    const isAttached = status === MEDIA_STATUSES.ATTACHED;

    const attachmentData = isAttached ? buildAttachmentData() : {};

    const mediaAsset = await createStoredMediaAsset({
      status,
      ...attachmentData,
    });

    const result = await markMediaAssetDeletePending(mediaAsset._id);

    expect(result).not.toBeNull();
    expect(result.status).toBe(MEDIA_STATUSES.DELETE_PENDING);

    if (isAttached) {
      expect(result.attachedToType).toBe(attachmentData.attachedToType);
      expect(result.attachedToId.toString()).toBe(
        attachmentData.attachedToId.toString()
      );
    }

    const storedMediaAsset = await MediaAsset.findById(mediaAsset._id);

    expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.DELETE_PENDING);
  });

  it("returns null when the asset is already DELETED", async () => {
    const mediaAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETED,
    });

    const result = await markMediaAssetDeletePending(mediaAsset._id);

    expect(result).toBeNull();
  });

  it("returns null when the MediaAsset does not exist", async () => {
    const result = await markMediaAssetDeletePending(
      new mongoose.Types.ObjectId()
    );

    expect(result).toBeNull();
  });
});

/**
 * ============================================================================
 * markMediaAssetDeleted()
 * ============================================================================
 */

describe("markMediaAssetDeleted()", () => {
  it("transitions a DELETE_PENDING asset to DELETED", async () => {
    const mediaAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const result = await markMediaAssetDeleted(mediaAsset._id);

    expect(result).not.toBeNull();
    expect(result.status).toBe(MEDIA_STATUSES.DELETED);

    const storedMediaAsset = await MediaAsset.findById(mediaAsset._id);

    expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.DELETED);
  });

  it("preserves previous attachment references", async () => {
    const attachedToId = new mongoose.Types.ObjectId();

    const mediaAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
      ...buildAttachmentData(MEDIA_PURPOSES.RECIPE_IMAGE, attachedToId),
    });

    const result = await markMediaAssetDeleted(mediaAsset._id);

    expect(result).not.toBeNull();
    expect(result.status).toBe(MEDIA_STATUSES.DELETED);
    expect(result.attachedToType).toBe(MEDIA_ENTITY_TYPES.RECIPE);
    expect(result.attachedToId.toString()).toBe(attachedToId.toString());
  });

  it.each([
    MEDIA_STATUSES.UPLOADED,
    MEDIA_STATUSES.ATTACHED,
    MEDIA_STATUSES.DELETED,
  ])("returns null when the current status is %s", async (status) => {
    const overrides =
      status === MEDIA_STATUSES.ATTACHED
        ? {
            status,
            ...buildAttachmentData(),
          }
        : {
            status,
          };

    const mediaAsset = await createStoredMediaAsset(overrides);

    const result = await markMediaAssetDeleted(mediaAsset._id);

    expect(result).toBeNull();
  });

  it("returns null when the MediaAsset does not exist", async () => {
    const result = await markMediaAssetDeleted(new mongoose.Types.ObjectId());

    expect(result).toBeNull();
  });
});

/**
 * ============================================================================
 * markExpiredUploadedMediaAssetDeletePending()
 * ============================================================================
 */

describe("markExpiredUploadedMediaAssetDeletePending()", () => {
  it("marks an expired, unattached upload as DELETE_PENDING", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);

    const mediaAsset = await createStoredMediaAsset();

    // Make the asset older than the cleanup threshold.
    await setCreatedAt(mediaAsset, new Date(createdBefore.getTime() - DAY_MS));

    const result = await markExpiredUploadedMediaAssetDeletePending(
      mediaAsset._id,
      createdBefore
    );

    expect(result).not.toBeNull();
    expect(result.status).toBe(MEDIA_STATUSES.DELETE_PENDING);
    expect(result.attachedToType).toBeNull();
    expect(result.attachedToId).toBeNull();
  });

  it("accepts an asset created exactly at the expiration threshold", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);

    const mediaAsset = await createStoredMediaAsset();

    await setCreatedAt(mediaAsset, createdBefore);

    const result = await markExpiredUploadedMediaAssetDeletePending(
      mediaAsset._id,
      createdBefore
    );

    expect(result).not.toBeNull();
    expect(result.status).toBe(MEDIA_STATUSES.DELETE_PENDING);
  });

  it.each([null, undefined, "not-a-date", new Date(NaN)])(
    "rejects an invalid createdBefore value: %s",
    (createdBefore) => {
      expect(() =>
        markExpiredUploadedMediaAssetDeletePending(
          new mongoose.Types.ObjectId(),
          createdBefore
        )
      ).toThrow(TypeError);
    }
  );

  it("returns null when the asset is newer than the expiration threshold", async () => {
    const mediaAsset = await createStoredMediaAsset();

    const createdBefore = new Date(Date.now() - DAY_MS);

    const result = await markExpiredUploadedMediaAssetDeletePending(
      mediaAsset._id,
      createdBefore
    );

    expect(result).toBeNull();

    const storedMediaAsset = await MediaAsset.findById(mediaAsset._id);

    expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.UPLOADED);
  });

  it("returns null when the asset is not UPLOADED", async () => {
    const mediaAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const createdBefore = new Date(Date.now() + DAY_MS);

    const result = await markExpiredUploadedMediaAssetDeletePending(
      mediaAsset._id,
      createdBefore
    );

    expect(result).toBeNull();
  });

  it("does not mark an asset with attachment references for deletion", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);

    const mediaAsset = await insertRawMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: new mongoose.Types.ObjectId(),
      createdAt: new Date(createdBefore.getTime() - DAY_MS),
    });

    const result = await markExpiredUploadedMediaAssetDeletePending(
      mediaAsset._id,
      createdBefore
    );

    expect(result).toBeNull();

    const storedMediaAsset = await MediaAsset.findById(mediaAsset._id);

    expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.UPLOADED);
  });

  it("does not mark an asset that becomes attached after the cleanup query", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);
    const mediaAsset = await createStoredMediaAsset();

    const expiredCreatedAt = new Date(createdBefore.getTime() - DAY_MS);
    await setCreatedAt(mediaAsset, expiredCreatedAt);

    // First, the cleanup query identifies the expired upload.
    const expiredAssets = await findExpiredUploadedMediaAssets({
      createdBefore,
    });

    expect(expiredAssets).toHaveLength(1);
    expect(expiredAssets[0]._id.toString()).toBe(mediaAsset._id.toString());

    // Before the cleanup update, the file is attached to a Recipe.
    const attachedToId = new mongoose.Types.ObjectId();

    const attachedAsset = await attachUploadedMediaAsset(
      buildAttachmentInput(mediaAsset, {
        attachedToId,
      })
    );

    expect(attachedAsset).not.toBeNull();
    expect(attachedAsset.status).toBe(MEDIA_STATUSES.ATTACHED);

    // The cleanup update must now fail its atomic conditions.
    const deletionResult = await markExpiredUploadedMediaAssetDeletePending(
      mediaAsset._id,
      createdBefore
    );

    expect(deletionResult).toBeNull();

    const storedMediaAsset = await MediaAsset.findById(mediaAsset._id);

    expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.ATTACHED);
    expect(storedMediaAsset.attachedToId.toString()).toBe(
      attachedToId.toString()
    );
  });
});

/**
 * ============================================================================
 * findExpiredUploadedMediaAssets()
 * ============================================================================
 */

describe("findExpiredUploadedMediaAssets()", () => {
  it("returns expired, unattached uploads ordered from oldest to newest", async () => {
    const now = Date.now();

    const createdBefore = new Date(now - DAY_MS);

    const oldestAsset = await createStoredMediaAsset();
    const newerAsset = await createStoredMediaAsset();
    const recentAsset = await createStoredMediaAsset();

    const pendingAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const attachedAsset = await createAttachedMediaAsset();

    await setCreatedAt(oldestAsset, new Date(now - 4 * DAY_MS));
    await setCreatedAt(newerAsset, new Date(now - 3 * DAY_MS));
    await setCreatedAt(recentAsset, new Date(now - 2 * 60 * 60 * 1000));
    await setCreatedAt(pendingAsset, new Date(now - 5 * DAY_MS));
    await setCreatedAt(attachedAsset, new Date(now - 6 * DAY_MS));

    const result = await findExpiredUploadedMediaAssets({
      createdBefore,
    });

    expect(result).toHaveLength(2);

    expect(result.map((asset) => asset._id.toString())).toEqual([
      oldestAsset._id.toString(),
      newerAsset._id.toString(),
    ]);
  });

  it("respects the requested result limit", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);

    const oldestAsset = await createStoredMediaAsset();
    const secondAsset = await createStoredMediaAsset();
    const thirdAsset = await createStoredMediaAsset();

    await setCreatedAt(oldestAsset, new Date(Date.now() - 4 * DAY_MS));
    await setCreatedAt(secondAsset, new Date(Date.now() - 3 * DAY_MS));
    await setCreatedAt(thirdAsset, new Date(Date.now() - 2 * DAY_MS));

    const result = await findExpiredUploadedMediaAssets({
      createdBefore,
      limit: 2,
    });

    expect(result).toHaveLength(2);

    expect(result.map((asset) => asset._id.toString())).toEqual([
      oldestAsset._id.toString(),
      secondAsset._id.toString(),
    ]);
  });

  it("excludes UPLOADED records that have attachment references", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);

    const validAsset = await createStoredMediaAsset();

    await setCreatedAt(validAsset, new Date(createdBefore.getTime() - DAY_MS));

    const inconsistentAsset = await insertRawMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      attachedToId: new mongoose.Types.ObjectId(),
      createdAt: new Date(createdBefore.getTime() - 2 * DAY_MS),
    });

    const result = await findExpiredUploadedMediaAssets({
      createdBefore,
    });

    expect(result).toHaveLength(1);
    expect(result[0]._id.toString()).toBe(validAsset._id.toString());

    expect(
      result.some(
        (asset) => asset._id.toString() === inconsistentAsset._id.toString()
      )
    ).toBe(false);
  });

  it("throws when createdBefore is invalid", () => {
    expect(() =>
      findExpiredUploadedMediaAssets({
        createdBefore: "not-a-date",
      })
    ).toThrow(TypeError);
  });

  it.each([0, -1, 1.5, Infinity, -Infinity, NaN])(
    "throws when the cleanup limit is invalid: %s",
    (limit) => {
      expect(() =>
        findExpiredUploadedMediaAssets({
          createdBefore: new Date(),
          limit,
        })
      ).toThrow(TypeError);
    }
  );

  it("includes an upload created exactly at the expiration threshold", async () => {
    const createdBefore = new Date(Date.now() - DAY_MS);

    const mediaAsset = await createStoredMediaAsset();

    await setCreatedAt(mediaAsset, createdBefore);

    const result = await findExpiredUploadedMediaAssets({
      createdBefore,
    });

    expect(result).toHaveLength(1);
    expect(result[0]._id.toString()).toBe(mediaAsset._id.toString());
  });
});

/**
 * ============================================================================
 * findMediaAssetsPendingDeletion()
 * ============================================================================
 */

describe("findMediaAssetsPendingDeletion()", () => {
  it("returns only assets waiting for physical deletion", async () => {
    const oldestAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const newerAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const attachedToId = new mongoose.Types.ObjectId();

    const attachedPendingAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
      ...buildAttachmentData(MEDIA_PURPOSES.RECIPE_IMAGE, attachedToId),
    });

    await createStoredMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
    });

    await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETED,
    });

    await setCreatedAt(oldestAsset, new Date(Date.now() - 2 * DAY_MS));
    await setCreatedAt(newerAsset, new Date(Date.now() - DAY_MS));
    await setCreatedAt(attachedPendingAsset, new Date(Date.now() - 3 * DAY_MS));

    const result = await findMediaAssetsPendingDeletion();

    expect(result).toHaveLength(3);

    expect(result.map((asset) => asset._id.toString())).toEqual([
      attachedPendingAsset._id.toString(),
      oldestAsset._id.toString(),
      newerAsset._id.toString(),
    ]);

    expect(result[0].attachedToType).toBe(MEDIA_ENTITY_TYPES.RECIPE);
    expect(result[0].attachedToId.toString()).toBe(attachedToId.toString());
  });

  it("respects the requested result limit", async () => {
    const oldestAsset = await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    await createStoredMediaAsset({
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    await setCreatedAt(oldestAsset, new Date(Date.now() - DAY_MS));

    const result = await findMediaAssetsPendingDeletion({
      limit: 1,
    });

    expect(result).toHaveLength(1);
    expect(result[0]._id.toString()).toBe(oldestAsset._id.toString());
  });

  it.each([0, -1, 1.5, Infinity, -Infinity, NaN])(
    "throws when the cleanup limit is invalid: %s",
    (limit) => {
      expect(() =>
        findMediaAssetsPendingDeletion({
          limit,
        })
      ).toThrow(TypeError);
    }
  );
});

/**
 * ============================================================================
 * MongoDB Session Support
 * ============================================================================
 */

describe("Media Repository - MongoDB transactions", () => {
  it("uses the provided session for creation, lookup, and attachment", async () => {
    const session = await mongoose.startSession();

    const mediaAssetData = buildValidMediaAssetData();

    const attachedToId = new mongoose.Types.ObjectId();

    let createdMediaAssetId;

    try {
      await session.withTransaction(async () => {
        const createdMediaAsset = await createMediaAsset(
          mediaAssetData,
          session
        );

        createdMediaAssetId = createdMediaAsset._id;

        const foundMediaAsset = await findMediaAssetById(
          createdMediaAssetId,
          session
        );

        expect(foundMediaAsset).not.toBeNull();
        expect(foundMediaAsset.status).toBe(MEDIA_STATUSES.UPLOADED);

        const attachedMediaAsset = await attachUploadedMediaAsset(
          {
            fileKey: createdMediaAsset.fileKey,
            ownerId: createdMediaAsset.ownerId,
            purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
            attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
            attachedToId,
          },
          session
        );

        expect(attachedMediaAsset).not.toBeNull();
        expect(attachedMediaAsset.status).toBe(MEDIA_STATUSES.ATTACHED);
        expect(attachedMediaAsset.attachedToId.toString()).toBe(
          attachedToId.toString()
        );
      });
    } finally {
      await session.endSession();
    }

    const storedMediaAsset = await findMediaAssetById(createdMediaAssetId);

    expect(storedMediaAsset).not.toBeNull();
    expect(storedMediaAsset.status).toBe(MEDIA_STATUSES.ATTACHED);
    expect(storedMediaAsset.attachedToId.toString()).toBe(
      attachedToId.toString()
    );
  });

  it("rolls back repository writes when the transaction is aborted", async () => {
    const session = await mongoose.startSession();

    const mediaAssetData = buildValidMediaAssetData();

    let createdMediaAssetId;

    try {
      await expect(
        session.withTransaction(async () => {
          const createdMediaAsset = await createMediaAsset(
            mediaAssetData,
            session
          );

          createdMediaAssetId = createdMediaAsset._id;

          const pendingMediaAsset = await markMediaAssetDeletePending(
            createdMediaAssetId,
            session
          );

          // Ensure the status update actually succeeded inside the transaction.
          expect(pendingMediaAsset).not.toBeNull();
          expect(pendingMediaAsset.status).toBe(MEDIA_STATUSES.DELETE_PENDING);

          // Abort the transaction intentionally.
          throw new Error("Abort transaction for test.");
        })
      ).rejects.toThrow("Abort transaction for test.");
    } finally {
      await session.endSession();
    }

    // The creation and status update must both be rolled back.
    const storedMediaAsset = await findMediaAssetById(createdMediaAssetId);

    expect(storedMediaAsset).toBeNull();
  });

  it("uses the provided session when finding attached User avatar MediaAssets", async () => {
    const session = await mongoose.startSession();

    const userId = new mongoose.Types.ObjectId();

    const mediaAssetData = buildValidMediaAssetData({
      ownerId: userId,
      purpose: MEDIA_PURPOSES.USER_AVATAR,
    });

    let avatarKey;

    try {
      await session.withTransaction(async () => {
        const mediaAsset = await createMediaAsset(mediaAssetData, session);

        avatarKey = mediaAsset.fileKey;

        const attachedMediaAsset = await attachUploadedMediaAsset(
          {
            fileKey: avatarKey,
            ownerId: userId,
            purpose: MEDIA_PURPOSES.USER_AVATAR,
            attachedToType: MEDIA_ENTITY_TYPES.USER,
            attachedToId: userId,
          },
          session
        );

        expect(attachedMediaAsset).not.toBeNull();
        expect(attachedMediaAsset.status).toBe(MEDIA_STATUSES.ATTACHED);

        const result = await findAttachedUserAvatarMediaAssets(
          [
            {
              userId,
              avatarKey,
            },
          ],
          session
        );

        expect(result).toHaveLength(1);
        expect(result[0]._id.toString()).toBe(
          attachedMediaAsset._id.toString()
        );
      });
    } finally {
      await session.endSession();
    }

    // The asset must remain available after the transaction commits.
    const storedAssets = await findAttachedUserAvatarMediaAssets([
      {
        userId,
        avatarKey,
      },
    ]);

    expect(storedAssets).toHaveLength(1);
    expect(storedAssets[0].status).toBe(MEDIA_STATUSES.ATTACHED);
  });

  it("uses the provided session when finding attached Recipe image MediaAssets", async () => {
    const session = await mongoose.startSession();

    const recipeId = new mongoose.Types.ObjectId();
    const ownerId = new mongoose.Types.ObjectId();

    const mediaAssetData = buildValidMediaAssetData({
      ownerId,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    let imageKey;

    try {
      await session.withTransaction(async () => {
        const mediaAsset = await createMediaAsset(mediaAssetData, session);

        imageKey = mediaAsset.fileKey;

        const attachedMediaAsset = await attachUploadedMediaAsset(
          {
            fileKey: imageKey,
            ownerId,
            purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
            attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
            attachedToId: recipeId,
          },
          session
        );

        expect(attachedMediaAsset).not.toBeNull();
        expect(attachedMediaAsset.status).toBe(MEDIA_STATUSES.ATTACHED);

        const result = await findAttachedRecipeImageMediaAssets(
          [
            {
              recipeId,
              imageKey,
            },
          ],
          session
        );

        expect(result).toHaveLength(1);
        expect(result[0]._id.toString()).toBe(
          attachedMediaAsset._id.toString()
        );
      });
    } finally {
      await session.endSession();
    }

    // The image must remain available after the transaction commits.
    const storedAssets = await findAttachedRecipeImageMediaAssets([
      {
        recipeId,
        imageKey,
      },
    ]);

    expect(storedAssets).toHaveLength(1);
    expect(storedAssets[0].status).toBe(MEDIA_STATUSES.ATTACHED);
  });
});
