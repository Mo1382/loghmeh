import mongoose from "mongoose";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";

import {
  MEDIA_ENTITY_TYPES,
  MEDIA_LIMITS,
  MEDIA_MIME_TYPES,
  MEDIA_PURPOSES,
  MEDIA_STATUSES,
} from "@/constants/media";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

/**
 * ============================================================================
 * Module Mocks
 * ============================================================================
 */

/**
 * All external dependencies are mocked because this file tests Service
 * behavior rather than MongoDB queries, Mongoose validation, authentication
 * internals, or UploadThing SDK behavior.
 *
 * Repository, Model, and UploadThing contracts are tested separately.
 */
vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  // User Repository
  findActiveUserById: vi.fn(),

  // Media Repository
  attachUploadedMediaAsset: vi.fn(),
  createMediaAsset: vi.fn(),
  findMediaAssetByFileKey: vi.fn(),
  findAttachedUserAvatarMediaAssets: vi.fn(),
  findAttachedRecipeImageMediaAssets: vi.fn(),
  findMediaAssetById: vi.fn(),
  findExpiredUploadedMediaAssets: vi.fn(),
  findMediaAssetsPendingDeletion: vi.fn(),
  markExpiredUploadedMediaAssetDeletePending: vi.fn(),
  markMediaAssetDeletePending: vi.fn(),
  markMediaAssetDeleted: vi.fn(),

  // Authentication
  requireActiveAuthenticatedUser: vi.fn(),

  // UploadThing
  deleteFiles: vi.fn(),
}));

vi.mock("@/repositories/media.repository", () => ({
  attachUploadedMediaAsset: mocks.attachUploadedMediaAsset,
  createMediaAsset: mocks.createMediaAsset,
  findAttachedUserAvatarMediaAssets: mocks.findAttachedUserAvatarMediaAssets,
  findAttachedRecipeImageMediaAssets: mocks.findAttachedRecipeImageMediaAssets,
  findMediaAssetByFileKey: mocks.findMediaAssetByFileKey,
  findMediaAssetById: mocks.findMediaAssetById,
  findExpiredUploadedMediaAssets: mocks.findExpiredUploadedMediaAssets,
  findMediaAssetsPendingDeletion: mocks.findMediaAssetsPendingDeletion,
  markExpiredUploadedMediaAssetDeletePending:
    mocks.markExpiredUploadedMediaAssetDeletePending,
  markMediaAssetDeletePending: mocks.markMediaAssetDeletePending,
  markMediaAssetDeleted: mocks.markMediaAssetDeleted,
}));

vi.mock("@/repositories/user.repository", () => ({
  findActiveUserById: mocks.findActiveUserById,
}));

vi.mock("@/lib/auth/guards", () => ({
  requireActiveAuthenticatedUser: mocks.requireActiveAuthenticatedUser,
}));

vi.mock("@/lib/uploadthing/utapi", () => ({
  utapi: {
    deleteFiles: mocks.deleteFiles,
  },
}));

import {
  attachUploadedMediaAssetToEntity,
  cleanupExpiredUploadedMediaAssets,
  getAttachedRecipeImageMediaAsset,
  getAttachedRecipeImageMediaAssets,
  getAttachedUserAvatarMediaAsset,
  getAttachedUserAvatarMediaAssets,
  processPendingMediaAssetDeletion,
  registerUploadedMediaAsset,
  retryPendingMediaAssetDeletions,
  scheduleMediaAssetDeletion,
} from "@/services/media.service";

/**
 * ============================================================================
 * Constants
 * ============================================================================
 */

const EXPECTED_ENTITY_TYPES = Object.freeze({
  [MEDIA_PURPOSES.USER_AVATAR]: MEDIA_ENTITY_TYPES.USER,
  [MEDIA_PURPOSES.RECIPE_IMAGE]: MEDIA_ENTITY_TYPES.RECIPE,
  [MEDIA_PURPOSES.CATEGORY_ICON]: MEDIA_ENTITY_TYPES.CATEGORY,
});

const ATTACHMENT_CASES = Object.entries(EXPECTED_ENTITY_TYPES).map(
  ([purpose, attachedToType]) => ({
    purpose,
    attachedToType,
  })
);

/**
 * ============================================================================
 * Test State
 * ============================================================================
 */

let activeUser;

/**
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Create a MongoDB ObjectId.
 */
const objectId = () => new mongoose.Types.ObjectId();

/**
 * Create a minimal User fixture.
 */
function makeUser(overrides = {}) {
  return {
    _id: objectId(),
    ...overrides,
  };
}

/**
 * Build valid metadata received from UploadThing.
 */
function buildUploadMetadata(overrides = {}) {
  return {
    ownerId: activeUser._id.toString(),
    fileKey: "media-file-123",
    ufsUrl: "https://test-app.ufs.sh/f/media-file-123",
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    mimeType: "image/webp",
    size: 250000,
    ...overrides,
  };
}

/**
 * Build an existing MediaAsset fixture.
 */
function makeMediaAsset(uploadMetadata, overrides = {}) {
  return {
    _id: objectId(),
    fileKey: uploadMetadata.fileKey,
    ufsUrl: uploadMetadata.ufsUrl,
    ownerId: new mongoose.Types.ObjectId(uploadMetadata.ownerId),
    purpose: uploadMetadata.purpose,
    mimeType: uploadMetadata.mimeType,
    size: uploadMetadata.size,
    status: MEDIA_STATUSES.UPLOADED,
    ...overrides,
  };
}

/**
 * Build a valid attached User avatar MediaAsset fixture.
 *
 * The asset belongs to the specified User and is attached
 * to the same User.
 */
function makeAttachedUserAvatarMediaAsset(userId, avatarKey, overrides = {}) {
  return {
    _id: objectId(),
    fileKey: avatarKey,
    ufsUrl: `https://test-app.ufs.sh/f/${avatarKey}`,
    ownerId: userId,
    purpose: MEDIA_PURPOSES.USER_AVATAR,
    mimeType: "image/webp",
    size: 250000,
    status: MEDIA_STATUSES.ATTACHED,
    attachedToType: MEDIA_ENTITY_TYPES.USER,
    attachedToId: userId,
    ...overrides,
  };
}

/**
 * Build a valid attached Recipe image MediaAsset fixture.
 *
 * The uploader is intentionally independent from the Recipe author.
 */
function makeAttachedRecipeImageMediaAsset(recipeId, imageKey, overrides = {}) {
  return {
    _id: objectId(),
    fileKey: imageKey,
    ufsUrl: `https://test-app.ufs.sh/f/${imageKey}`,
    ownerId: objectId(),
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    mimeType: "image/webp",
    size: 250000,
    status: MEDIA_STATUSES.ATTACHED,
    attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
    attachedToId: recipeId,
    ...overrides,
  };
}

/**
 * Build a MediaAsset waiting for physical deletion.
 */
function makePendingMediaAsset(overrides = {}) {
  const id = overrides._id ?? objectId();
  const fileKey = overrides.fileKey ?? `pending-media-file-${id.toString()}`;

  return {
    _id: id,
    fileKey,
    ufsUrl: overrides.ufsUrl ?? `https://test-app.ufs.sh/f/${fileKey}`,
    ownerId: objectId(),
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    mimeType: "image/webp",
    size: 250000,
    status: MEDIA_STATUSES.DELETE_PENDING,
    ...overrides,
  };
}

/**
 * Build input for attachUploadedMediaAssetToEntity().
 */
function buildAttachmentInput(overrides = {}) {
  return {
    fileKey: "media-file-123",
    purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
    attachedToId: objectId(),
    ...overrides,
  };
}

/**
 * Assert the public AppError contract.
 */
async function expectAppError(promise, code, statusCode) {
  await expect(promise).rejects.toMatchObject({
    name: "AppError",
    code,
    statusCode,
  });
}

/**
 * ============================================================================
 * Default Mock Behavior
 * ============================================================================
 */

/**
 * Each test starts with independent mocks and predictable responses.
 */
beforeEach(() => {
  vi.resetAllMocks();

  activeUser = makeUser();

  // User Repository
  mocks.findActiveUserById.mockResolvedValue(activeUser);

  // Media Repository
  mocks.findMediaAssetByFileKey.mockResolvedValue(null);

  mocks.findAttachedUserAvatarMediaAssets.mockResolvedValue([]);
  mocks.findAttachedRecipeImageMediaAssets.mockResolvedValue([]);

  mocks.createMediaAsset.mockImplementation(async (data) => ({
    _id: objectId(),
    ...data,
    status: MEDIA_STATUSES.UPLOADED,
  }));

  mocks.attachUploadedMediaAsset.mockImplementation(async (data) => ({
    _id: objectId(),
    ...data,
    status: MEDIA_STATUSES.ATTACHED,
  }));

  mocks.findMediaAssetById.mockResolvedValue(null);

  mocks.findExpiredUploadedMediaAssets.mockResolvedValue([]);

  mocks.findMediaAssetsPendingDeletion.mockResolvedValue([]);

  mocks.markExpiredUploadedMediaAssetDeletePending.mockResolvedValue(null);

  mocks.markMediaAssetDeletePending.mockResolvedValue(null);

  mocks.markMediaAssetDeleted.mockImplementation(async (mediaAssetId) => ({
    _id: mediaAssetId,
    status: MEDIA_STATUSES.DELETED,
  }));

  // Authentication
  mocks.requireActiveAuthenticatedUser.mockResolvedValue(activeUser);

  // UploadThing
  mocks.deleteFiles.mockResolvedValue({
    success: true,
    deletedCount: 1,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * ============================================================================
 * registerUploadedMediaAsset()
 * ============================================================================
 */

describe("registerUploadedMediaAsset()", () => {
  describe("Metadata validation", () => {
    it.each([null, undefined, [], "invalid-metadata", 123])(
      "rejects non-object upload metadata (%s)",
      async (uploadMetadata) => {
        await expectAppError(
          registerUploadedMediaAsset(uploadMetadata),
          ERROR_CODES.INVALID_REQUEST,
          400
        );

        expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
        expect(mocks.findActiveUserById).not.toHaveBeenCalled();
        expect(mocks.createMediaAsset).not.toHaveBeenCalled();
      }
    );

    it("rejects an invalid owner ID", async () => {
      const metadata = buildUploadMetadata({
        ownerId: "invalid-object-id",
      });

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    });

    it.each([
      null,
      undefined,
      123,
      "",
      "   ",
      "x".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1),
    ])("rejects an invalid file key (%s)", async (fileKey) => {
      const metadata = buildUploadMetadata({ fileKey });

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    });

    it.each([null, undefined, 123, "", "   "])(
      "rejects an invalid UploadThing URL (%s)",
      async (ufsUrl) => {
        const metadata = buildUploadMetadata({ ufsUrl });

        await expectAppError(
          registerUploadedMediaAsset(metadata),
          ERROR_CODES.INVALID_REQUEST,
          400
        );

        expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
      }
    );

    it("rejects an unsupported media purpose", async () => {
      const metadata = buildUploadMetadata({
        purpose: "UNKNOWN_PURPOSE",
      });

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    });

    it("rejects an unsupported MIME type", async () => {
      const metadata = buildUploadMetadata({
        mimeType: "image/bmp",
      });

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    });

    it.each(MEDIA_MIME_TYPES)(
      "accepts the supported MIME type %s",
      async (mimeType) => {
        const metadata = buildUploadMetadata({ mimeType });

        await registerUploadedMediaAsset(metadata);

        expect(mocks.createMediaAsset).toHaveBeenCalledWith(
          expect.objectContaining({
            mimeType,
          })
        );
      }
    );

    it.each([
      0,
      -1,
      1.5,
      NaN,
      Infinity,
      -Infinity,
      Number.MAX_SAFE_INTEGER + 1,
      MEDIA_LIMITS.MAX_FILE_SIZE_BYTES + 1,
      "250000",
    ])("rejects an invalid file size (%s)", async (size) => {
      const metadata = buildUploadMetadata({ size });

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    });

    it("accepts and normalizes valid upload metadata", async () => {
      const metadata = buildUploadMetadata({
        fileKey: "  normalized-file-key  ",
        ufsUrl: "  https://test-app.ufs.sh/f/normalized-file-key  ",
        mimeType: " IMAGE/WEBP ",
        size: MEDIA_LIMITS.MAX_FILE_SIZE_BYTES,
      });

      const result = await registerUploadedMediaAsset(metadata);

      expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledWith(
        "normalized-file-key"
      );

      expect(mocks.findActiveUserById).toHaveBeenCalledWith(metadata.ownerId);

      expect(mocks.createMediaAsset).toHaveBeenCalledWith({
        fileKey: "normalized-file-key",
        ufsUrl: "https://test-app.ufs.sh/f/normalized-file-key",
        ownerId: activeUser._id,
        purpose: metadata.purpose,
        mimeType: "image/webp",
        size: MEDIA_LIMITS.MAX_FILE_SIZE_BYTES,
      });

      expect(result).toMatchObject({
        fileKey: "normalized-file-key",
        ufsUrl: "https://test-app.ufs.sh/f/normalized-file-key",
        ownerId: activeUser._id,
        purpose: metadata.purpose,
        mimeType: "image/webp",
        size: MEDIA_LIMITS.MAX_FILE_SIZE_BYTES,
        status: MEDIA_STATUSES.UPLOADED,
      });
    });
  });

  describe("Existing MediaAsset resolution", () => {
    it.each([MEDIA_STATUSES.UPLOADED, MEDIA_STATUSES.ATTACHED])(
      "returns an existing asset with reusable status %s",
      async (status) => {
        const metadata = buildUploadMetadata();
        const existingAsset = makeMediaAsset(metadata, { status });

        mocks.findMediaAssetByFileKey.mockResolvedValue(existingAsset);

        const result = await registerUploadedMediaAsset(metadata);

        expect(result).toBe(existingAsset);

        expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledWith(
          metadata.fileKey
        );

        expect(mocks.findActiveUserById).not.toHaveBeenCalled();
        expect(mocks.createMediaAsset).not.toHaveBeenCalled();
      }
    );

    it("rejects reuse of an existing file key by another User", async () => {
      const metadata = buildUploadMetadata();

      const existingAsset = makeMediaAsset(metadata, {
        ownerId: objectId(),
      });

      mocks.findMediaAssetByFileKey.mockResolvedValue(existingAsset);

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        409
      );

      expect(mocks.findActiveUserById).not.toHaveBeenCalled();
      expect(mocks.createMediaAsset).not.toHaveBeenCalled();
    });

    it.each([
      {
        field: "ufsUrl",
        overrides: {
          ufsUrl: "https://test-app.ufs.sh/f/another-file",
        },
      },
      {
        field: "purpose",
        overrides: {
          purpose: MEDIA_PURPOSES.USER_AVATAR,
        },
      },
      {
        field: "mimeType",
        overrides: {
          mimeType: "image/png",
        },
      },
      {
        field: "size",
        overrides: {
          size: 250001,
        },
      },
    ])(
      "rejects existing assets with different $field metadata",
      async ({ overrides }) => {
        const existingMetadata = buildUploadMetadata();
        const incomingMetadata = buildUploadMetadata(overrides);

        const existingAsset = makeMediaAsset(existingMetadata);

        mocks.findMediaAssetByFileKey.mockResolvedValue(existingAsset);

        await expectAppError(
          registerUploadedMediaAsset(incomingMetadata),
          ERROR_CODES.INVALID_REQUEST,
          409
        );

        expect(mocks.findActiveUserById).not.toHaveBeenCalled();
        expect(mocks.createMediaAsset).not.toHaveBeenCalled();
      }
    );

    it.each([MEDIA_STATUSES.DELETE_PENDING, MEDIA_STATUSES.DELETED])(
      "rejects an existing asset with non-reusable status %s",
      async (status) => {
        const metadata = buildUploadMetadata();
        const existingAsset = makeMediaAsset(metadata, { status });

        mocks.findMediaAssetByFileKey.mockResolvedValue(existingAsset);

        await expectAppError(
          registerUploadedMediaAsset(metadata),
          ERROR_CODES.INVALID_REQUEST,
          409
        );

        expect(mocks.findActiveUserById).not.toHaveBeenCalled();
        expect(mocks.createMediaAsset).not.toHaveBeenCalled();
      }
    );
  });

  describe("New MediaAsset registration", () => {
    it("creates a new MediaAsset for an active User", async () => {
      const metadata = buildUploadMetadata();

      const result = await registerUploadedMediaAsset(metadata);

      expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledTimes(1);

      expect(mocks.findActiveUserById).toHaveBeenCalledWith(metadata.ownerId);

      expect(mocks.createMediaAsset).toHaveBeenCalledWith({
        fileKey: metadata.fileKey,
        ufsUrl: metadata.ufsUrl,
        ownerId: activeUser._id,
        purpose: metadata.purpose,
        mimeType: metadata.mimeType,
        size: metadata.size,
      });

      expect(result.status).toBe(MEDIA_STATUSES.UPLOADED);
    });

    it("rejects registration when the owner is inactive", async () => {
      const metadata = buildUploadMetadata();

      mocks.findActiveUserById.mockResolvedValue(null);

      mocks.findMediaAssetByFileKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.FORBIDDEN,
        403
      );

      expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledTimes(2);
      expect(mocks.findActiveUserById).toHaveBeenCalledWith(metadata.ownerId);

      expect(mocks.createMediaAsset).not.toHaveBeenCalled();
      expect(mocks.deleteFiles).not.toHaveBeenCalled();
    });

    it("returns an asset found by the second lookup when the owner is inactive", async () => {
      const metadata = buildUploadMetadata();
      const existingAsset = makeMediaAsset(metadata);

      mocks.findActiveUserById.mockResolvedValue(null);

      mocks.findMediaAssetByFileKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existingAsset);

      const result = await registerUploadedMediaAsset(metadata);

      expect(result).toBe(existingAsset);

      expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledTimes(2);
      expect(mocks.createMediaAsset).not.toHaveBeenCalled();
    });
  });

  describe("Registration failure handling", () => {
    it("returns an existing matching asset when creation fails but the follow-up lookup finds it", async () => {
      const metadata = buildUploadMetadata();
      const existingAsset = makeMediaAsset(metadata);
      const creationError = Object.assign(new Error("Duplicate key"), {
        code: 11000,
      });

      mocks.findMediaAssetByFileKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existingAsset);

      mocks.createMediaAsset.mockRejectedValue(creationError);

      const result = await registerUploadedMediaAsset(metadata);

      expect(result).toBe(existingAsset);

      expect(mocks.createMediaAsset).toHaveBeenCalledTimes(1);
      expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledTimes(2);
    });

    it("throws the original creation error when no matching record is found", async () => {
      const metadata = buildUploadMetadata();
      const creationError = new Error("MongoDB write failed");

      mocks.findMediaAssetByFileKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);

      mocks.createMediaAsset.mockRejectedValue(creationError);

      await expect(registerUploadedMediaAsset(metadata)).rejects.toBe(
        creationError
      );

      expect(mocks.deleteFiles).not.toHaveBeenCalled();
    });

    it("throws the original creation error when the follow-up lookup also fails", async () => {
      const metadata = buildUploadMetadata();

      const creationError = new Error("MongoDB write failed");
      const lookupError = new Error("MongoDB lookup failed");

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      mocks.findMediaAssetByFileKey
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(lookupError);

      mocks.createMediaAsset.mockRejectedValue(creationError);

      await expect(registerUploadedMediaAsset(metadata)).rejects.toBe(
        creationError
      );

      expect(errorSpy).toHaveBeenCalledWith(
        "Could not determine MediaAsset registration status after failure.",
        expect.objectContaining({
          fileKey: metadata.fileKey,
          registrationError: creationError,
          lookupError,
        })
      );

      expect(mocks.deleteFiles).not.toHaveBeenCalled();
    });

    it("rejects a conflicting record found after creation fails", async () => {
      const metadata = buildUploadMetadata();

      const conflictingAsset = makeMediaAsset(metadata, {
        ownerId: objectId(),
      });

      mocks.findMediaAssetByFileKey
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(conflictingAsset);

      mocks.createMediaAsset.mockRejectedValue(new Error("Duplicate key"));

      await expectAppError(
        registerUploadedMediaAsset(metadata),
        ERROR_CODES.INVALID_REQUEST,
        409
      );
    });
  });
});

/**
 * ============================================================================
 * attachUploadedMediaAssetToEntity()
 * ============================================================================
 */

describe("attachUploadedMediaAssetToEntity()", () => {
  it("attaches an uploaded asset using the freshly authenticated User", async () => {
    const currentUser = makeUser();
    const freshUser = makeUser();
    const session = { id: "mongo-session" };

    const input = buildAttachmentInput({
      fileKey: "  normalized-file-key  ",
    });

    const attachedAsset = {
      _id: objectId(),
      fileKey: "normalized-file-key",
      ownerId: freshUser._id,
      purpose: input.purpose,
      attachedToType: input.attachedToType,
      attachedToId: input.attachedToId,
      status: MEDIA_STATUSES.ATTACHED,
    };

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(freshUser);
    mocks.attachUploadedMediaAsset.mockResolvedValue(attachedAsset);

    const result = await attachUploadedMediaAssetToEntity(
      currentUser,
      input,
      session
    );

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenCalledWith(
      currentUser,
      session
    );

    expect(mocks.attachUploadedMediaAsset).toHaveBeenCalledWith(
      {
        fileKey: "normalized-file-key",
        ownerId: freshUser._id,
        purpose: input.purpose,
        attachedToType: input.attachedToType,
        attachedToId: input.attachedToId,
      },
      session
    );

    expect(result).toBe(attachedAsset);
  });

  it.each(ATTACHMENT_CASES)(
    "supports $purpose attachment to $attachedToType",
    async ({ purpose, attachedToType }) => {
      const input = buildAttachmentInput({
        purpose,
        attachedToType,
      });

      const attachedAsset = {
        _id: objectId(),
        ...input,
        status: MEDIA_STATUSES.ATTACHED,
      };

      mocks.attachUploadedMediaAsset.mockResolvedValue(attachedAsset);

      const result = await attachUploadedMediaAssetToEntity(activeUser, input);

      expect(result).toBe(attachedAsset);

      expect(mocks.attachUploadedMediaAsset).toHaveBeenCalledWith(
        expect.objectContaining({
          purpose,
          attachedToType,
          ownerId: activeUser._id,
        }),
        undefined
      );
    }
  );

  it.each([
    null,
    undefined,
    123,
    "",
    "   ",
    "x".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1),
  ])("rejects an invalid file key (%s)", async (fileKey) => {
    const input = buildAttachmentInput({ fileKey });

    await expectAppError(
      attachUploadedMediaAssetToEntity(activeUser, input),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.attachUploadedMediaAsset).not.toHaveBeenCalled();
  });

  it("rejects an unsupported purpose", async () => {
    const input = buildAttachmentInput({
      purpose: "UNKNOWN_PURPOSE",
    });

    await expectAppError(
      attachUploadedMediaAssetToEntity(activeUser, input),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.attachUploadedMediaAsset).not.toHaveBeenCalled();
  });

  it("rejects an unsupported attachment entity type", async () => {
    const input = buildAttachmentInput({
      attachedToType: "UNKNOWN_ENTITY",
    });

    await expectAppError(
      attachUploadedMediaAssetToEntity(activeUser, input),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.attachUploadedMediaAsset).not.toHaveBeenCalled();
  });

  it.each(["invalid-id", null, undefined, 123])(
    "rejects an invalid attachment target ID (%s)",
    async (attachedToId) => {
      const input = buildAttachmentInput({ attachedToId });

      await expectAppError(
        attachUploadedMediaAssetToEntity(activeUser, input),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.attachUploadedMediaAsset).not.toHaveBeenCalled();
    }
  );

  it.each([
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
    "rejects a purpose/entity mismatch ($purpose -> $attachedToType)",
    async ({ purpose, attachedToType }) => {
      const input = buildAttachmentInput({
        purpose,
        attachedToType,
      });

      await expectAppError(
        attachUploadedMediaAssetToEntity(activeUser, input),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.attachUploadedMediaAsset).not.toHaveBeenCalled();
    }
  );

  it("does not attach a file when the authentication guard rejects access", async () => {
    const currentUser = makeUser();

    const authError = new AppError(ERROR_CODES.FORBIDDEN, "Inactive account", {
      statusCode: 403,
    });

    mocks.requireActiveAuthenticatedUser.mockRejectedValue(authError);

    await expect(
      attachUploadedMediaAssetToEntity(currentUser, buildAttachmentInput())
    ).rejects.toBe(authError);

    expect(mocks.attachUploadedMediaAsset).not.toHaveBeenCalled();
  });

  it("throws a conflict when the Repository cannot attach the asset", async () => {
    mocks.attachUploadedMediaAsset.mockResolvedValue(null);

    await expectAppError(
      attachUploadedMediaAssetToEntity(activeUser, buildAttachmentInput()),
      ERROR_CODES.INVALID_REQUEST,
      409
    );
  });

  it("maps a duplicate attachment key error to a conflict", async () => {
    const duplicateError = Object.assign(new Error("Duplicate key"), {
      code: 11000,
    });

    mocks.attachUploadedMediaAsset.mockRejectedValue(duplicateError);

    await expectAppError(
      attachUploadedMediaAssetToEntity(activeUser, buildAttachmentInput()),
      ERROR_CODES.INVALID_REQUEST,
      409
    );
  });

  it("propagates other Repository errors unchanged", async () => {
    const repositoryError = new Error("MongoDB update failed");

    mocks.attachUploadedMediaAsset.mockRejectedValue(repositoryError);

    await expect(
      attachUploadedMediaAssetToEntity(activeUser, buildAttachmentInput())
    ).rejects.toBe(repositoryError);
  });
});

/**
 * ============================================================================
 * getAttachedUserAvatarMediaAsset()
 * ============================================================================
 */

describe("getAttachedUserAvatarMediaAsset()", () => {
  it("returns the valid attached avatar and forwards the session", async () => {
    const userId = objectId();
    const avatarKey = "avatar-file-123";
    const session = { id: "mongo-session" };

    const mediaAsset = makeAttachedUserAvatarMediaAsset(userId, avatarKey);

    mocks.findMediaAssetByFileKey.mockResolvedValue(mediaAsset);

    const result = await getAttachedUserAvatarMediaAsset(
      userId,
      `  ${avatarKey}  `,
      session
    );

    expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledWith(
      avatarKey,
      session
    );

    expect(result).toBe(mediaAsset);
  });

  it.each([null, undefined])(
    "returns null without querying when avatarKey is %s",
    async (avatarKey) => {
      const result = await getAttachedUserAvatarMediaAsset(
        objectId(),
        avatarKey
      );

      expect(result).toBeNull();
      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    }
  );

  it("returns null when the MediaAsset does not exist", async () => {
    mocks.findMediaAssetByFileKey.mockResolvedValue(null);

    const result = await getAttachedUserAvatarMediaAsset(
      objectId(),
      "avatar-file-123"
    );

    expect(result).toBeNull();

    expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledWith(
      "avatar-file-123",
      undefined
    );
  });

  it.each([
    {
      field: "file key",
      overrides: { fileKey: "another-file-key" },
    },
    {
      field: "owner",
      overrides: { ownerId: objectId() },
    },
    {
      field: "purpose",
      overrides: { purpose: MEDIA_PURPOSES.RECIPE_IMAGE },
    },
    {
      field: "status",
      overrides: { status: MEDIA_STATUSES.DELETE_PENDING },
    },
    {
      field: "attachment entity type",
      overrides: { attachedToType: MEDIA_ENTITY_TYPES.RECIPE },
    },
    {
      field: "attachment target",
      overrides: { attachedToId: objectId() },
    },
  ])(
    "returns null when the MediaAsset $field does not match",
    async ({ overrides }) => {
      const userId = objectId();
      const avatarKey = "avatar-file-123";

      const mediaAsset = makeAttachedUserAvatarMediaAsset(
        userId,
        avatarKey,
        overrides
      );

      mocks.findMediaAssetByFileKey.mockResolvedValue(mediaAsset);

      const result = await getAttachedUserAvatarMediaAsset(userId, avatarKey);

      expect(result).toBeNull();
    }
  );

  it("rejects an invalid User ID", async () => {
    await expectAppError(
      getAttachedUserAvatarMediaAsset("invalid-object-id", "avatar-file-123"),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
  });

  it.each([123, "", "   ", "x".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1)])(
    "rejects an invalid avatar key (%s)",
    async (avatarKey) => {
      await expectAppError(
        getAttachedUserAvatarMediaAsset(objectId(), avatarKey),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    }
  );
});

/**
 * ============================================================================
 * getAttachedUserAvatarMediaAssets()
 * ============================================================================
 */

describe("getAttachedUserAvatarMediaAssets()", () => {
  it("returns attached avatars mapped to their corresponding User IDs", async () => {
    const firstUser = makeUser({
      avatarKey: "  first-avatar-key  ",
    });

    const secondUser = makeUser({
      avatarKey: "second-avatar-key",
    });

    const firstAvatar = makeAttachedUserAvatarMediaAsset(
      firstUser._id,
      "first-avatar-key"
    );

    const secondAvatar = makeAttachedUserAvatarMediaAsset(
      secondUser._id,
      "second-avatar-key"
    );

    const session = { id: "mongo-session" };

    mocks.findAttachedUserAvatarMediaAssets.mockResolvedValue([
      firstAvatar,
      secondAvatar,
    ]);

    const result = await getAttachedUserAvatarMediaAssets(
      [firstUser, secondUser],
      session
    );

    expect(mocks.findAttachedUserAvatarMediaAssets).toHaveBeenCalledWith(
      [
        {
          userId: firstUser._id,
          avatarKey: "first-avatar-key",
        },
        {
          userId: secondUser._id,
          avatarKey: "second-avatar-key",
        },
      ],
      session
    );

    expect(mocks.findAttachedUserAvatarMediaAssets).toHaveBeenCalledTimes(1);

    expect(result).toEqual(
      new Map([
        [firstUser._id.toString(), firstAvatar],
        [secondUser._id.toString(), secondAvatar],
      ])
    );
  });

  it("returns an empty Map when the input array is empty", async () => {
    const result = await getAttachedUserAvatarMediaAssets([]);

    expect(result).toEqual(new Map());

    expect(mocks.findAttachedUserAvatarMediaAssets).not.toHaveBeenCalled();
  });

  it("does not query the Repository when no User has an avatar", async () => {
    const users = [
      makeUser({ avatarKey: null }),
      makeUser({ avatarKey: undefined }),
      makeUser(),
    ];

    const result = await getAttachedUserAvatarMediaAssets(users);

    expect(result).toEqual(new Map());

    expect(mocks.findAttachedUserAvatarMediaAssets).not.toHaveBeenCalled();
  });

  it("maps only valid assets returned by the Repository", async () => {
    const firstUser = makeUser({
      avatarKey: "first-avatar-key",
    });

    const secondUser = makeUser({
      avatarKey: "second-avatar-key",
    });

    const validAvatar = makeAttachedUserAvatarMediaAsset(
      firstUser._id,
      firstUser.avatarKey
    );

    const invalidAvatar = makeAttachedUserAvatarMediaAsset(
      secondUser._id,
      secondUser.avatarKey,
      {
        ownerId: objectId(),
      }
    );

    mocks.findAttachedUserAvatarMediaAssets.mockResolvedValue([
      validAvatar,
      invalidAvatar,
    ]);

    const result = await getAttachedUserAvatarMediaAssets([
      firstUser,
      secondUser,
    ]);

    expect(result).toEqual(new Map([[firstUser._id.toString(), validAvatar]]));
  });

  it("ignores assets that do not belong to a requested User", async () => {
    const user = makeUser({
      avatarKey: "avatar-file-123",
    });

    const unrelatedAvatar = makeAttachedUserAvatarMediaAsset(
      objectId(),
      "avatar-file-123"
    );

    mocks.findAttachedUserAvatarMediaAssets.mockResolvedValue([
      unrelatedAvatar,
    ]);

    const result = await getAttachedUserAvatarMediaAssets([user]);

    expect(result).toEqual(new Map());
  });

  it("throws when the input is not an array", async () => {
    await expect(getAttachedUserAvatarMediaAssets(null)).rejects.toThrow(
      TypeError
    );

    await expect(getAttachedUserAvatarMediaAssets({})).rejects.toThrow(
      TypeError
    );
  });

  it.each([null, undefined, {}, "invalid-user"])(
    "throws when a User entry is invalid (%s)",
    async (user) => {
      await expect(getAttachedUserAvatarMediaAssets([user])).rejects.toThrow(
        TypeError
      );

      expect(mocks.findAttachedUserAvatarMediaAssets).not.toHaveBeenCalled();
    }
  );

  it("rejects an invalid User ID", async () => {
    const user = makeUser({
      _id: "invalid-object-id",
      avatarKey: "avatar-file-123",
    });

    await expectAppError(
      getAttachedUserAvatarMediaAssets([user]),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findAttachedUserAvatarMediaAssets).not.toHaveBeenCalled();
  });

  it("rejects an invalid avatar key", async () => {
    const user = makeUser({
      avatarKey: "   ",
    });

    await expectAppError(
      getAttachedUserAvatarMediaAssets([user]),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findAttachedUserAvatarMediaAssets).not.toHaveBeenCalled();
  });

  it("propagates Repository errors unchanged", async () => {
    const user = makeUser({
      avatarKey: "avatar-file-123",
    });

    const repositoryError = new Error("MongoDB query failed");

    mocks.findAttachedUserAvatarMediaAssets.mockRejectedValue(repositoryError);

    await expect(getAttachedUserAvatarMediaAssets([user])).rejects.toBe(
      repositoryError
    );
  });
});

/**
 * ============================================================================
 * getAttachedRecipeImageMediaAsset()
 * ============================================================================
 */

describe("getAttachedRecipeImageMediaAsset()", () => {
  it("returns the valid attached Recipe image and forwards the session", async () => {
    const recipe = {
      _id: objectId(),
      authorId: objectId(),
      imageKey: "recipe-image-file-123",
    };

    const uploaderId = objectId();
    const session = { id: "mongo-session" };

    const mediaAsset = makeAttachedRecipeImageMediaAsset(
      recipe._id,
      recipe.imageKey,
      {
        ownerId: uploaderId,
      }
    );

    expect(uploaderId.toString()).not.toBe(recipe.authorId.toString());

    mocks.findMediaAssetByFileKey.mockResolvedValue(mediaAsset);

    const result = await getAttachedRecipeImageMediaAsset(
      recipe._id,
      `  ${recipe.imageKey}  `,
      session
    );

    expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledWith(
      recipe.imageKey,
      session
    );

    expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledTimes(1);

    expect(mocks.findAttachedRecipeImageMediaAssets).not.toHaveBeenCalled();

    expect(result).toBe(mediaAsset);
  });

  it.each([null, undefined])(
    "returns null without querying when imageKey is %s",
    async (imageKey) => {
      const result = await getAttachedRecipeImageMediaAsset(
        objectId(),
        imageKey
      );

      expect(result).toBeNull();

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    }
  );

  it("returns null when the MediaAsset does not exist", async () => {
    mocks.findMediaAssetByFileKey.mockResolvedValue(null);

    const result = await getAttachedRecipeImageMediaAsset(
      objectId(),
      "recipe-image-file-123"
    );

    expect(result).toBeNull();

    expect(mocks.findMediaAssetByFileKey).toHaveBeenCalledWith(
      "recipe-image-file-123",
      undefined
    );
  });

  it.each([
    {
      field: "file key",
      overrides: {
        fileKey: "another-file-key",
      },
    },
    {
      field: "purpose",
      overrides: {
        purpose: MEDIA_PURPOSES.CATEGORY_ICON,
      },
    },
    {
      field: "status",
      overrides: {
        status: MEDIA_STATUSES.DELETE_PENDING,
      },
    },
    {
      field: "attachment entity type",
      overrides: {
        attachedToType: MEDIA_ENTITY_TYPES.CATEGORY,
      },
    },
    {
      field: "attachment target",
      overrides: {
        attachedToId: objectId(),
      },
    },
  ])(
    "returns null when the MediaAsset $field does not match",
    async ({ overrides }) => {
      const recipeId = objectId();
      const imageKey = "recipe-image-file-123";

      const mediaAsset = makeAttachedRecipeImageMediaAsset(
        recipeId,
        imageKey,
        overrides
      );

      mocks.findMediaAssetByFileKey.mockResolvedValue(mediaAsset);

      const result = await getAttachedRecipeImageMediaAsset(recipeId, imageKey);

      expect(result).toBeNull();
    }
  );

  it("rejects an invalid Recipe ID", async () => {
    await expectAppError(
      getAttachedRecipeImageMediaAsset(
        "invalid-object-id",
        "recipe-image-file-123"
      ),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
  });

  it.each([123, "", "   ", "x".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1)])(
    "rejects an invalid image key (%s)",
    async (imageKey) => {
      await expectAppError(
        getAttachedRecipeImageMediaAsset(objectId(), imageKey),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();
    }
  );
});

/**
 * ============================================================================
 * getAttachedRecipeImageMediaAssets()
 * ============================================================================
 */

describe("getAttachedRecipeImageMediaAssets()", () => {
  it("returns attached images mapped to their corresponding Recipe IDs", async () => {
    const firstRecipe = {
      _id: objectId(),
      imageKey: "  first-recipe-image  ",
    };

    const secondRecipe = {
      _id: objectId(),
      imageKey: "second-recipe-image",
    };

    const firstImage = makeAttachedRecipeImageMediaAsset(
      firstRecipe._id,
      "first-recipe-image"
    );

    const secondImage = makeAttachedRecipeImageMediaAsset(
      secondRecipe._id,
      "second-recipe-image"
    );

    const session = { id: "mongo-session" };

    mocks.findAttachedRecipeImageMediaAssets.mockResolvedValue([
      firstImage,
      secondImage,
    ]);

    const result = await getAttachedRecipeImageMediaAssets(
      [firstRecipe, secondRecipe],
      session
    );

    expect(mocks.findAttachedRecipeImageMediaAssets).toHaveBeenCalledWith(
      [
        {
          recipeId: firstRecipe._id,
          imageKey: "first-recipe-image",
        },
        {
          recipeId: secondRecipe._id,
          imageKey: "second-recipe-image",
        },
      ],
      session
    );

    expect(mocks.findAttachedRecipeImageMediaAssets).toHaveBeenCalledTimes(1);

    expect(mocks.findMediaAssetByFileKey).not.toHaveBeenCalled();

    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(2);

    expect(result.get(firstRecipe._id.toString())).toBe(firstImage);
    expect(result.get(secondRecipe._id.toString())).toBe(secondImage);
  });

  it("returns an empty Map when the input array is empty", async () => {
    const result = await getAttachedRecipeImageMediaAssets([]);

    expect(result).toEqual(new Map());

    expect(mocks.findAttachedRecipeImageMediaAssets).not.toHaveBeenCalled();
  });

  it("does not query the Repository when no Recipe has an image key", async () => {
    const recipes = [
      {
        _id: objectId(),
        imageKey: null,
      },
      {
        _id: objectId(),
        imageKey: undefined,
      },
      {
        _id: objectId(),
      },
    ];

    const result = await getAttachedRecipeImageMediaAssets(recipes);

    expect(result).toEqual(new Map());

    expect(mocks.findAttachedRecipeImageMediaAssets).not.toHaveBeenCalled();
  });

  it("maps only valid assets returned by the Repository", async () => {
    const firstRecipe = {
      _id: objectId(),
      imageKey: "first-recipe-image",
    };

    const secondRecipe = {
      _id: objectId(),
      imageKey: "second-recipe-image",
    };

    const validImage = makeAttachedRecipeImageMediaAsset(
      firstRecipe._id,
      firstRecipe.imageKey
    );

    const invalidImage = makeAttachedRecipeImageMediaAsset(
      secondRecipe._id,
      secondRecipe.imageKey,
      {
        attachedToType: MEDIA_ENTITY_TYPES.CATEGORY,
      }
    );

    mocks.findAttachedRecipeImageMediaAssets.mockResolvedValue([
      validImage,
      invalidImage,
    ]);

    const result = await getAttachedRecipeImageMediaAssets([
      firstRecipe,
      secondRecipe,
    ]);

    expect(result).toEqual(new Map([[firstRecipe._id.toString(), validImage]]));
  });

  it.each([
    {
      field: "file key",
      overrides: {
        fileKey: "another-file-key",
      },
    },
    {
      field: "purpose",
      overrides: {
        purpose: MEDIA_PURPOSES.CATEGORY_ICON,
        attachedToType: MEDIA_ENTITY_TYPES.RECIPE,
      },
    },
    {
      field: "status",
      overrides: {
        status: MEDIA_STATUSES.DELETE_PENDING,
      },
    },
    {
      field: "attachment entity type",
      overrides: {
        attachedToType: MEDIA_ENTITY_TYPES.CATEGORY,
      },
    },
    {
      field: "attachment target",
      overrides: {
        attachedToId: objectId(),
      },
    },
  ])(
    "does not map a MediaAsset when its $field does not match",
    async ({ overrides }) => {
      const recipe = {
        _id: objectId(),
        imageKey: "recipe-image-file-123",
      };

      const invalidImage = makeAttachedRecipeImageMediaAsset(
        recipe._id,
        recipe.imageKey,
        overrides
      );

      mocks.findAttachedRecipeImageMediaAssets.mockResolvedValue([
        invalidImage,
      ]);

      const result = await getAttachedRecipeImageMediaAssets([recipe]);

      expect(result).toEqual(new Map());
    }
  );

  it("ignores assets that do not belong to a requested Recipe", async () => {
    const recipe = {
      _id: objectId(),
      imageKey: "recipe-image-file-123",
    };

    const unrelatedImage = makeAttachedRecipeImageMediaAsset(
      objectId(),
      recipe.imageKey
    );

    mocks.findAttachedRecipeImageMediaAssets.mockResolvedValue([
      unrelatedImage,
    ]);

    const result = await getAttachedRecipeImageMediaAssets([recipe]);

    expect(result).toEqual(new Map());
  });

  it("throws when the input is not an array", async () => {
    await expect(getAttachedRecipeImageMediaAssets(null)).rejects.toThrow(
      TypeError
    );

    await expect(getAttachedRecipeImageMediaAssets({})).rejects.toThrow(
      TypeError
    );
  });

  it.each([null, undefined, {}, "invalid-recipe"])(
    "throws when a Recipe entry is invalid (%s)",
    async (recipe) => {
      await expect(getAttachedRecipeImageMediaAssets([recipe])).rejects.toThrow(
        TypeError
      );

      expect(mocks.findAttachedRecipeImageMediaAssets).not.toHaveBeenCalled();
    }
  );

  it("rejects an invalid Recipe ID", async () => {
    const recipe = {
      _id: "invalid-object-id",
      imageKey: "recipe-image-file-123",
    };

    await expectAppError(
      getAttachedRecipeImageMediaAssets([recipe]),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findAttachedRecipeImageMediaAssets).not.toHaveBeenCalled();
  });

  it.each([123, "", "   ", "x".repeat(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH + 1)])(
    "rejects an invalid image key (%s)",
    async (imageKey) => {
      const recipe = {
        _id: objectId(),
        imageKey,
      };

      await expectAppError(
        getAttachedRecipeImageMediaAssets([recipe]),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findAttachedRecipeImageMediaAssets).not.toHaveBeenCalled();
    }
  );

  it("propagates Repository errors unchanged", async () => {
    const recipe = {
      _id: objectId(),
      imageKey: "recipe-image-file-123",
    };

    const repositoryError = new Error("MongoDB query failed");

    mocks.findAttachedRecipeImageMediaAssets.mockRejectedValue(repositoryError);

    await expect(getAttachedRecipeImageMediaAssets([recipe])).rejects.toBe(
      repositoryError
    );
  });
});

/**
 * ============================================================================
 * scheduleMediaAssetDeletion()
 * ============================================================================
 */

describe("scheduleMediaAssetDeletion()", () => {
  it("marks a valid MediaAsset as DELETE_PENDING and forwards the session", async () => {
    const mediaAssetId = objectId();
    const session = { id: "mongo-session" };

    const updatedAsset = {
      _id: mediaAssetId,
      status: MEDIA_STATUSES.DELETE_PENDING,
    };

    mocks.markMediaAssetDeletePending.mockResolvedValue(updatedAsset);

    const result = await scheduleMediaAssetDeletion(mediaAssetId, session);

    expect(mocks.markMediaAssetDeletePending).toHaveBeenCalledWith(
      mediaAssetId,
      session
    );

    expect(result).toBe(updatedAsset);
  });

  it.each(["invalid-id", null, undefined, 123])(
    "rejects an invalid MediaAsset ID (%s)",
    async (mediaAssetId) => {
      await expectAppError(
        scheduleMediaAssetDeletion(mediaAssetId),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.markMediaAssetDeletePending).not.toHaveBeenCalled();
    }
  );

  it("propagates Repository errors unchanged", async () => {
    const repositoryError = new Error("MongoDB update failed");

    mocks.markMediaAssetDeletePending.mockRejectedValue(repositoryError);

    await expect(scheduleMediaAssetDeletion(objectId())).rejects.toBe(
      repositoryError
    );
  });
});

/**
 * ============================================================================
 * processPendingMediaAssetDeletion()
 * ============================================================================
 */

describe("processPendingMediaAssetDeletion()", () => {
  it.each(["invalid-id", null, undefined, 123])(
    "rejects an invalid MediaAsset ID (%s)",
    async (mediaAssetId) => {
      await expectAppError(
        processPendingMediaAssetDeletion(mediaAssetId),
        ERROR_CODES.INVALID_REQUEST,
        400
      );

      expect(mocks.findMediaAssetById).not.toHaveBeenCalled();
      expect(mocks.deleteFiles).not.toHaveBeenCalled();
    }
  );

  it("skips deletion when the MediaAsset does not exist", async () => {
    const mediaAssetId = objectId();

    mocks.findMediaAssetById.mockResolvedValue(null);

    const result = await processPendingMediaAssetDeletion(mediaAssetId);

    expect(result).toEqual({
      attempted: 0,
      deleted: 0,
      pending: 0,
      skipped: true,
    });

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
  });

  it.each([
    MEDIA_STATUSES.UPLOADED,
    MEDIA_STATUSES.ATTACHED,
    MEDIA_STATUSES.DELETED,
  ])("skips deletion when the asset status is %s", async (status) => {
    const mediaAsset = makePendingMediaAsset({ status });

    mocks.findMediaAssetById.mockResolvedValue(mediaAsset);

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toMatchObject({
      attempted: 0,
      deleted: 0,
      pending: 0,
      skipped: true,
    });

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
  });

  it("deletes a pending asset and finalizes its database status", async () => {
    const mediaAsset = makePendingMediaAsset();

    mocks.findMediaAssetById.mockResolvedValueOnce(mediaAsset);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 1,
    });

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(mocks.deleteFiles).toHaveBeenCalledWith([mediaAsset.fileKey]);

    expect(mocks.markMediaAssetDeleted).toHaveBeenCalledWith(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 1,
      pending: 0,
    });
  });

  it("returns pending when UploadThing does not confirm deletion", async () => {
    const mediaAsset = makePendingMediaAsset();

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.findMediaAssetById.mockResolvedValueOnce(mediaAsset);

    mocks.deleteFiles.mockResolvedValue({
      success: false,
      deletedCount: 0,
    });

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 0,
      pending: 1,
    });

    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });

  it("returns pending when UploadThing deletion throws", async () => {
    const mediaAsset = makePendingMediaAsset();
    const deletionError = new Error("UploadThing request failed");

    vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.findMediaAssetById.mockResolvedValueOnce(mediaAsset);
    mocks.deleteFiles.mockRejectedValue(deletionError);

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 0,
      pending: 1,
    });

    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
  });

  it("keeps all assets pending when the reported deletion count differs", async () => {
    const mediaAsset = makePendingMediaAsset();

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    mocks.findMediaAssetById.mockResolvedValueOnce(mediaAsset);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 0,
    });

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 0,
      pending: 1,
    });

    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it("marks the asset as deleted when a concurrent worker already finalized it", async () => {
    const mediaAsset = makePendingMediaAsset();

    mocks.findMediaAssetById
      .mockResolvedValueOnce(mediaAsset)
      .mockResolvedValueOnce({
        ...mediaAsset,
        status: MEDIA_STATUSES.DELETED,
      });

    mocks.markMediaAssetDeleted.mockResolvedValue(null);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 1,
    });

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(mocks.markMediaAssetDeleted).toHaveBeenCalledWith(mediaAsset._id);

    expect(mocks.findMediaAssetById).toHaveBeenCalledTimes(2);

    expect(result).toEqual({
      attempted: 1,
      deleted: 1,
      pending: 0,
    });
  });

  it("keeps the asset pending when finalization returns null and the asset is not deleted", async () => {
    const mediaAsset = makePendingMediaAsset();

    mocks.findMediaAssetById
      .mockResolvedValueOnce(mediaAsset)
      .mockResolvedValueOnce(mediaAsset);

    mocks.markMediaAssetDeleted.mockResolvedValue(null);

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 0,
      pending: 1,
    });
  });

  it("recognizes successful finalization when the update throws but the follow-up lookup finds DELETED", async () => {
    const mediaAsset = makePendingMediaAsset();

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.findMediaAssetById
      .mockResolvedValueOnce(mediaAsset)
      .mockResolvedValueOnce({
        ...mediaAsset,
        status: MEDIA_STATUSES.DELETED,
      });

    mocks.markMediaAssetDeleted.mockRejectedValue(
      new Error("MongoDB response lost")
    );

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 1,
      pending: 0,
    });

    expect(errorSpy).toHaveBeenCalled();
  });

  it("keeps the asset pending when finalization and status verification both fail", async () => {
    const mediaAsset = makePendingMediaAsset();

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.findMediaAssetById
      .mockResolvedValueOnce(mediaAsset)
      .mockRejectedValueOnce(new Error("MongoDB lookup failed"));

    mocks.markMediaAssetDeleted.mockRejectedValue(
      new Error("MongoDB update failed")
    );

    const result = await processPendingMediaAssetDeletion(mediaAsset._id);

    expect(result).toEqual({
      attempted: 1,
      deleted: 0,
      pending: 1,
    });

    expect(errorSpy).toHaveBeenCalled();
  });
});

/**
 * ============================================================================
 * cleanupExpiredUploadedMediaAssets()
 * ============================================================================
 */

describe("cleanupExpiredUploadedMediaAssets()", () => {
  it("returns zero counts when no expired assets are found", async () => {
    const createdBefore = new Date("2026-01-01T00:00:00.000Z");

    mocks.findExpiredUploadedMediaAssets.mockResolvedValue([]);

    const result = await cleanupExpiredUploadedMediaAssets({
      createdBefore,
      limit: 25,
    });

    expect(mocks.findExpiredUploadedMediaAssets).toHaveBeenCalledWith({
      createdBefore,
      limit: 25,
    });

    expect(result).toEqual({
      scanned: 0,
      scheduled: 0,
      attempted: 0,
      deleted: 0,
      pending: 0,
    });

    expect(
      mocks.markExpiredUploadedMediaAssetDeletePending
    ).not.toHaveBeenCalled();
    expect(mocks.deleteFiles).not.toHaveBeenCalled();
  });

  it("transitions eligible assets and deletes only successfully transitioned assets", async () => {
    const createdBefore = new Date("2026-01-01T00:00:00.000Z");

    const firstAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      fileKey: "expired-file-1",
    });

    const secondAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      fileKey: "expired-file-2",
    });

    const thirdAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
      fileKey: "expired-file-3",
    });

    mocks.findExpiredUploadedMediaAssets.mockResolvedValue([
      firstAsset,
      secondAsset,
      thirdAsset,
    ]);

    // The second asset is no longer eligible, for example because
    // another operation attached it after the initial query.
    mocks.markExpiredUploadedMediaAssetDeletePending.mockImplementation(
      async (mediaAssetId) => {
        if (mediaAssetId.toString() === firstAsset._id.toString()) {
          return {
            ...firstAsset,
            status: MEDIA_STATUSES.DELETE_PENDING,
          };
        }

        if (mediaAssetId.toString() === thirdAsset._id.toString()) {
          return {
            ...thirdAsset,
            status: MEDIA_STATUSES.DELETE_PENDING,
          };
        }

        return null;
      }
    );

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 2,
    });

    const result = await cleanupExpiredUploadedMediaAssets({
      createdBefore,
      limit: 10,
    });

    expect(mocks.findExpiredUploadedMediaAssets).toHaveBeenCalledWith({
      createdBefore,
      limit: 10,
    });

    expect(
      mocks.markExpiredUploadedMediaAssetDeletePending
    ).toHaveBeenCalledTimes(3);

    expect(
      mocks.markExpiredUploadedMediaAssetDeletePending
    ).toHaveBeenCalledWith(firstAsset._id, createdBefore);

    expect(
      mocks.markExpiredUploadedMediaAssetDeletePending
    ).toHaveBeenCalledWith(secondAsset._id, createdBefore);

    expect(
      mocks.markExpiredUploadedMediaAssetDeletePending
    ).toHaveBeenCalledWith(thirdAsset._id, createdBefore);

    expect(mocks.deleteFiles).toHaveBeenCalledWith([
      firstAsset.fileKey,
      thirdAsset.fileKey,
    ]);

    expect(result).toEqual({
      scanned: 3,
      scheduled: 2,
      attempted: 2,
      deleted: 2,
      pending: 0,
    });
  });

  it("does not call UploadThing when no expired asset can be transitioned", async () => {
    const createdBefore = new Date("2026-01-01T00:00:00.000Z");

    const firstAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
    });

    const secondAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
    });

    mocks.findExpiredUploadedMediaAssets.mockResolvedValue([
      firstAsset,
      secondAsset,
    ]);

    mocks.markExpiredUploadedMediaAssetDeletePending.mockResolvedValue(null);

    const result = await cleanupExpiredUploadedMediaAssets({
      createdBefore,
    });

    expect(result).toEqual({
      scanned: 2,
      scheduled: 0,
      attempted: 0,
      deleted: 0,
      pending: 0,
    });

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
  });

  it("keeps transitioned assets pending when UploadThing reports a count mismatch", async () => {
    const createdBefore = new Date("2026-01-01T00:00:00.000Z");

    const firstAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
    });

    const secondAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
    });

    vi.spyOn(console, "warn").mockImplementation(() => {});

    mocks.findExpiredUploadedMediaAssets.mockResolvedValue([
      firstAsset,
      secondAsset,
    ]);

    mocks.markExpiredUploadedMediaAssetDeletePending.mockImplementation(
      async (mediaAssetId) => ({
        ...(mediaAssetId.toString() === firstAsset._id.toString()
          ? firstAsset
          : secondAsset),
        status: MEDIA_STATUSES.DELETE_PENDING,
      })
    );

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 1,
    });

    const result = await cleanupExpiredUploadedMediaAssets({
      createdBefore,
    });

    expect(result).toEqual({
      scanned: 2,
      scheduled: 2,
      attempted: 2,
      deleted: 0,
      pending: 2,
    });

    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
  });

  it("propagates errors from the expired-assets Repository query", async () => {
    const repositoryError = new Error("MongoDB query failed");

    mocks.findExpiredUploadedMediaAssets.mockRejectedValue(repositoryError);

    await expect(
      cleanupExpiredUploadedMediaAssets({
        createdBefore: new Date(),
      })
    ).rejects.toBe(repositoryError);

    expect(
      mocks.markExpiredUploadedMediaAssetDeletePending
    ).not.toHaveBeenCalled();

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
  });

  it("propagates errors from the atomic DELETE_PENDING transitions", async () => {
    const createdBefore = new Date();

    const mediaAsset = makePendingMediaAsset({
      status: MEDIA_STATUSES.UPLOADED,
    });

    const repositoryError = new Error("MongoDB transition failed");

    mocks.findExpiredUploadedMediaAssets.mockResolvedValue([mediaAsset]);

    mocks.markExpiredUploadedMediaAssetDeletePending.mockRejectedValue(
      repositoryError
    );

    await expect(
      cleanupExpiredUploadedMediaAssets({ createdBefore })
    ).rejects.toBe(repositoryError);

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
  });
});

/**
 * ============================================================================
 * retryPendingMediaAssetDeletions()
 * ============================================================================
 */

describe("retryPendingMediaAssetDeletions()", () => {
  it("returns zero counts when no pending assets are found", async () => {
    mocks.findMediaAssetsPendingDeletion.mockResolvedValue([]);

    const result = await retryPendingMediaAssetDeletions({
      limit: 20,
    });

    expect(mocks.findMediaAssetsPendingDeletion).toHaveBeenCalledWith({
      limit: 20,
    });

    expect(result).toEqual({
      scanned: 0,
      attempted: 0,
      deleted: 0,
      pending: 0,
    });

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
  });

  it("retries deletion for all pending assets returned by the Repository", async () => {
    const firstAsset = makePendingMediaAsset({
      fileKey: "retry-file-1",
    });

    const secondAsset = makePendingMediaAsset({
      fileKey: "retry-file-2",
    });

    mocks.findMediaAssetsPendingDeletion.mockResolvedValue([
      firstAsset,
      secondAsset,
    ]);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 2,
    });

    const result = await retryPendingMediaAssetDeletions({
      limit: 50,
    });

    expect(mocks.findMediaAssetsPendingDeletion).toHaveBeenCalledWith({
      limit: 50,
    });

    expect(mocks.deleteFiles).toHaveBeenCalledWith([
      firstAsset.fileKey,
      secondAsset.fileKey,
    ]);

    expect(mocks.markMediaAssetDeleted).toHaveBeenCalledTimes(2);

    expect(result).toEqual({
      scanned: 2,
      attempted: 2,
      deleted: 2,
      pending: 0,
    });
  });

  it("keeps all assets pending when the batch deletion count differs", async () => {
    const firstAsset = makePendingMediaAsset({
      fileKey: "retry-file-1",
    });

    const secondAsset = makePendingMediaAsset({
      fileKey: "retry-file-2",
    });

    vi.spyOn(console, "warn").mockImplementation(() => {});

    mocks.findMediaAssetsPendingDeletion.mockResolvedValue([
      firstAsset,
      secondAsset,
    ]);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 1,
    });

    const result = await retryPendingMediaAssetDeletions();

    expect(result).toEqual({
      scanned: 2,
      attempted: 2,
      deleted: 0,
      pending: 2,
    });

    expect(mocks.markMediaAssetDeleted).not.toHaveBeenCalled();
  });

  it("reports individual finalization results when some database updates fail", async () => {
    const firstAsset = makePendingMediaAsset();
    const secondAsset = makePendingMediaAsset();

    mocks.findMediaAssetsPendingDeletion.mockResolvedValue([
      firstAsset,
      secondAsset,
    ]);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 2,
    });

    mocks.markMediaAssetDeleted.mockImplementation(async (mediaAssetId) => {
      if (mediaAssetId.toString() === firstAsset._id.toString()) {
        return {
          _id: firstAsset._id,
          status: MEDIA_STATUSES.DELETED,
        };
      }

      return null;
    });

    // The second asset remains pending after the update returns null.
    mocks.findMediaAssetById.mockResolvedValue({
      ...secondAsset,
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const result = await retryPendingMediaAssetDeletions();

    expect(result).toEqual({
      scanned: 2,
      attempted: 2,
      deleted: 1,
      pending: 1,
    });
  });

  it("continues finalizing other assets when one database update throws", async () => {
    const firstAsset = makePendingMediaAsset();
    const secondAsset = makePendingMediaAsset();

    const finalizationError = new Error("MongoDB update failed");

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    mocks.findMediaAssetsPendingDeletion.mockResolvedValue([
      firstAsset,
      secondAsset,
    ]);

    mocks.deleteFiles.mockResolvedValue({
      success: true,
      deletedCount: 2,
    });

    mocks.markMediaAssetDeleted.mockImplementation(async (mediaAssetId) => {
      if (mediaAssetId.toString() === firstAsset._id.toString()) {
        throw finalizationError;
      }

      return {
        _id: secondAsset._id,
        status: MEDIA_STATUSES.DELETED,
      };
    });

    mocks.findMediaAssetById.mockResolvedValue({
      ...firstAsset,
      status: MEDIA_STATUSES.DELETE_PENDING,
    });

    const result = await retryPendingMediaAssetDeletions();

    expect(mocks.markMediaAssetDeleted).toHaveBeenCalledTimes(2);

    expect(mocks.markMediaAssetDeleted).toHaveBeenCalledWith(firstAsset._id);
    expect(mocks.markMediaAssetDeleted).toHaveBeenCalledWith(secondAsset._id);

    expect(mocks.findMediaAssetById).toHaveBeenCalledWith(firstAsset._id);

    expect(result).toEqual({
      scanned: 2,
      attempted: 2,
      deleted: 1,
      pending: 1,
    });

    expect(errorSpy).toHaveBeenCalled();
  });

  it("propagates errors from the pending-assets Repository query", async () => {
    const repositoryError = new Error("MongoDB query failed");

    mocks.findMediaAssetsPendingDeletion.mockRejectedValue(repositoryError);

    await expect(retryPendingMediaAssetDeletions()).rejects.toBe(
      repositoryError
    );

    expect(mocks.deleteFiles).not.toHaveBeenCalled();
  });
});
