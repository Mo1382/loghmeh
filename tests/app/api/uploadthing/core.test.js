import { beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
import { MEDIA_MIME_TYPES, MEDIA_PURPOSES } from "@/constants/media";

import AppError from "@/lib/errors/AppError";

/*
 * ============================================================================
 * Module Mocks
 * ============================================================================
 */

const mocks = vi.hoisted(() => {
  class MockUploadThingError extends Error {
    constructor(message) {
      super(message);

      this.name = "UploadThingError";
    }
  }

  const createUploadthing = vi.fn(() => {
    return (config) => {
      const route = {
        config,
        middlewareHandler: null,
        onUploadCompleteHandler: null,
      };

      return {
        middleware(handler) {
          route.middlewareHandler = handler;

          return {
            onUploadComplete(handler) {
              route.onUploadCompleteHandler = handler;

              return route;
            },
          };
        },
      };
    };
  });

  return {
    createUploadthing,
    UploadThingError: MockUploadThingError,

    getCurrentUser: vi.fn(),
    assertAdmin: vi.fn(),
    registerUploadedMediaAsset: vi.fn(),
  };
});

vi.mock("uploadthing/server", () => ({
  createUploadthing: mocks.createUploadthing,
  UploadThingError: mocks.UploadThingError,
}));

vi.mock("@/lib/auth/guards", () => ({
  assertAdmin: mocks.assertAdmin,
}));

vi.mock("@/lib/auth/session-resolver", () => ({
  getCurrentUser: mocks.getCurrentUser,
}));

vi.mock("@/services/media.service", () => ({
  registerUploadedMediaAsset: mocks.registerUploadedMediaAsset,
}));

import { uploadRouter } from "@/app/api/uploadthing/core";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const USER_ID = "user-id-123";
const ADMIN_ID = "admin-id-456";

const UNSUPPORTED_MIME_MESSAGE = "فرمت تصویر انتخاب‌شده پشتیبانی نمی‌شود.";

const UNAUTHORIZED_MESSAGE =
  "برای بارگذاری تصویر ابتدا وارد حساب کاربری خود شوید.";

const FORBIDDEN_MESSAGE = "شما مجوز انجام این کار را ندارید.";

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Create a mock User with a stringifiable ID.
 */
function createMockUser(id) {
  return {
    _id: {
      toString: () => id,
    },
  };
}

/*
 * ============================================================================
 * Setup
 * ============================================================================
 */

beforeEach(() => {
  vi.resetAllMocks();

  mocks.getCurrentUser.mockResolvedValue(createMockUser(USER_ID));

  mocks.assertAdmin.mockResolvedValue(createMockUser(ADMIN_ID));

  mocks.registerUploadedMediaAsset.mockResolvedValue(undefined);
});

/*
 * ============================================================================
 * Upload Router Configuration
 * ============================================================================
 */

describe("Upload Router Configuration", () => {
  it.each([
    {
      name: "userAvatar",
      route: uploadRouter.userAvatar,
    },
    {
      name: "recipeImage",
      route: uploadRouter.recipeImage,
    },
    {
      name: "categoryIcon",
      route: uploadRouter.categoryIcon,
    },
  ])(
    "configures $name to accept one image with a maximum size of 5 MB",
    ({ route }) => {
      expect(route.config).toEqual({
        image: {
          maxFileSize: "5MB",
          maxFileCount: 1,
        },
      });
    }
  );
});

/*
 * ============================================================================
 * MIME Type Validation
 * ============================================================================
 */

describe("MIME Type Validation", () => {
  it.each(MEDIA_MIME_TYPES)(
    "accepts the supported MIME type %s",
    async (mimeType) => {
      const result = await uploadRouter.recipeImage.middlewareHandler({
        files: [{ type: mimeType }],
      });

      expect(result).toEqual({
        ownerId: USER_ID,
        purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
      });

      expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);
    }
  );

  it("normalizes the MIME type before checking the allowlist", async () => {
    const result = await uploadRouter.recipeImage.middlewareHandler({
      files: [{ type: " IMAGE/PNG " }],
    });

    expect(result).toEqual({
      ownerId: USER_ID,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    });

    expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("rejects unsupported MIME types before resolving the current User", async () => {
    const middlewarePromise = uploadRouter.recipeImage.middlewareHandler({
      files: [{ type: "image/svg+xml" }],
    });

    await expect(middlewarePromise).rejects.toBeInstanceOf(
      mocks.UploadThingError
    );

    await expect(middlewarePromise).rejects.toHaveProperty(
      "message",
      UNSUPPORTED_MIME_MESSAGE
    );

    expect(mocks.getCurrentUser).not.toHaveBeenCalled();
    expect(mocks.assertAdmin).not.toHaveBeenCalled();

    expect(mocks.registerUploadedMediaAsset).not.toHaveBeenCalled();
  });
});

/*
 * ============================================================================
 * User Authentication
 * ============================================================================
 */

describe("User Authentication", () => {
  it.each([
    {
      routeName: "userAvatar",
      route: uploadRouter.userAvatar,
    },
    {
      routeName: "categoryIcon",
      route: uploadRouter.categoryIcon,
    },
    {
      routeName: "recipeImage",
      route: uploadRouter.recipeImage,
    },
  ])(
    "rejects $routeName uploads when no authenticated User exists",
    async ({ route }) => {
      mocks.getCurrentUser.mockResolvedValue(null);

      const middlewarePromise = route.middlewareHandler({
        files: [{ type: "image/png" }],
      });

      await expect(middlewarePromise).rejects.toBeInstanceOf(
        mocks.UploadThingError
      );

      await expect(middlewarePromise).rejects.toHaveProperty(
        "message",
        UNAUTHORIZED_MESSAGE
      );

      expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);

      expect(mocks.assertAdmin).not.toHaveBeenCalled();

      expect(mocks.registerUploadedMediaAsset).not.toHaveBeenCalled();
    }
  );

  it("preserves Session infrastructure errors", async () => {
    const sessionError = new Error("Session database lookup failed");

    mocks.getCurrentUser.mockRejectedValue(sessionError);

    await expect(
      uploadRouter.userAvatar.middlewareHandler({
        files: [{ type: "image/png" }],
      })
    ).rejects.toBe(sessionError);

    expect(mocks.assertAdmin).not.toHaveBeenCalled();
  });
});

/*
 * ============================================================================
 * Non-Admin Upload Routes
 * ============================================================================
 */

describe("Non-Admin Upload Routes", () => {
  it.each([
    {
      routeName: "userAvatar",
      route: uploadRouter.userAvatar,
      purpose: MEDIA_PURPOSES.USER_AVATAR,
    },
    {
      routeName: "recipeImage",
      route: uploadRouter.recipeImage,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    },
  ])(
    "returns authenticated User metadata for $routeName",
    async ({ route, purpose }) => {
      const result = await route.middlewareHandler({
        files: [{ type: "image/webp" }],
      });

      expect(result).toEqual({
        ownerId: USER_ID,
        purpose,
      });

      expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);

      expect(mocks.assertAdmin).not.toHaveBeenCalled();
    }
  );
});

/*
 * ============================================================================
 * Admin-Only Upload Route
 * ============================================================================
 */

describe("Admin-Only Upload Route", () => {
  it("requires administrator authorization for categoryIcon", async () => {
    const currentUser = createMockUser(USER_ID);
    const freshAdminUser = createMockUser(ADMIN_ID);

    mocks.getCurrentUser.mockResolvedValue(currentUser);

    mocks.assertAdmin.mockResolvedValue(freshAdminUser);

    const result = await uploadRouter.categoryIcon.middlewareHandler({
      files: [{ type: "image/png" }],
    });

    expect(mocks.getCurrentUser).toHaveBeenCalledTimes(1);

    expect(mocks.assertAdmin).toHaveBeenCalledTimes(1);
    expect(mocks.assertAdmin).toHaveBeenCalledWith(currentUser);

    expect(mocks.getCurrentUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.assertAdmin.mock.invocationCallOrder[0]
    );

    expect(result).toEqual({
      ownerId: ADMIN_ID,
      purpose: MEDIA_PURPOSES.CATEGORY_ICON,
    });
  });

  it("converts FORBIDDEN AppErrors into UploadThingError", async () => {
    const forbiddenError = new AppError(
      ERROR_CODES.FORBIDDEN,
      "Access denied",
      {
        statusCode: 403,
      }
    );

    mocks.assertAdmin.mockRejectedValue(forbiddenError);

    const middlewarePromise = uploadRouter.categoryIcon.middlewareHandler({
      files: [{ type: "image/png" }],
    });

    await expect(middlewarePromise).rejects.toBeInstanceOf(
      mocks.UploadThingError
    );

    await expect(middlewarePromise).rejects.toHaveProperty(
      "message",
      FORBIDDEN_MESSAGE
    );

    expect(mocks.assertAdmin).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      errorType: "unexpected Error",
      error: new Error("Database connection failed"),
    },
    {
      errorType: "non-FORBIDDEN AppError",
      error: new AppError(ERROR_CODES.INTERNAL_SERVER_ERROR, "Internal error", {
        statusCode: 500,
      }),
    },
  ])(
    "preserves the original $errorType thrown by assertAdmin",
    async ({ error }) => {
      mocks.assertAdmin.mockRejectedValue(error);

      await expect(
        uploadRouter.categoryIcon.middlewareHandler({
          files: [{ type: "image/png" }],
        })
      ).rejects.toBe(error);

      expect(mocks.assertAdmin).toHaveBeenCalledTimes(1);
    }
  );
});

/*
 * ============================================================================
 * Upload Completion
 * ============================================================================
 */

describe("Upload Completion", () => {
  it("registers the uploaded MediaAsset using file and server metadata", async () => {
    const metadata = {
      ownerId: USER_ID,
      purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
    };

    const file = {
      key: "recipe-file-key",
      ufsUrl: "https://test-app.ufs.sh/f/recipe-file-key",
      type: "image/webp",
      size: 250000,
    };

    const result = await uploadRouter.recipeImage.onUploadCompleteHandler({
      metadata,
      file,
    });

    expect(mocks.registerUploadedMediaAsset).toHaveBeenCalledTimes(1);

    expect(mocks.registerUploadedMediaAsset).toHaveBeenCalledWith({
      fileKey: file.key,
      ufsUrl: file.ufsUrl,
      ownerId: metadata.ownerId,
      purpose: metadata.purpose,
      mimeType: file.type,
      size: file.size,
    });

    expect(result).toEqual({
      fileKey: file.key,
    });
  });

  it("propagates Media Service errors when registration fails", async () => {
    const registrationError = new Error("MediaAsset registration failed");

    mocks.registerUploadedMediaAsset.mockRejectedValue(registrationError);

    await expect(
      uploadRouter.recipeImage.onUploadCompleteHandler({
        metadata: {
          ownerId: USER_ID,
          purpose: MEDIA_PURPOSES.RECIPE_IMAGE,
        },
        file: {
          key: "recipe-file-key",
          ufsUrl: "https://test-app.ufs.sh/f/recipe-file-key",
          type: "image/webp",
          size: 250000,
        },
      })
    ).rejects.toBe(registrationError);
  });
});
