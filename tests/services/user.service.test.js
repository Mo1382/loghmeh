import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCOUNT_STATUSES,
  CURSOR_RESOURCES,
  USER_ROLES,
  USER_SORTS,
  USER_TITLES,
} from "@/constants/enums";

import { MEDIA_ENTITY_TYPES, MEDIA_PURPOSES } from "@/constants/media";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

/*
 * All external dependencies are mocked because this file tests service
 * behavior rather than repository queries, validation schemas, media
 * lifecycle implementation, or cursor cryptography.
 *
 * Those dependencies should have their own test suites.
 */
const mocks = vi.hoisted(() => ({
  // User repository
  findActiveUserById: vi.fn(),
  findActiveUserByUsername: vi.fn(),
  findActiveUsers: vi.fn(),
  updateAccountStatus: vi.fn(),
  updateUserProfileById: vi.fn(),

  // Media service
  attachUploadedMediaAssetToEntity: vi.fn(),
  getAttachedUserAvatarMediaAsset: vi.fn(),
  getAttachedUserAvatarMediaAssets: vi.fn(),
  processPendingMediaAssetDeletion: vi.fn(),
  scheduleMediaAssetDeletion: vi.fn(),

  // Authentication guards
  assertAdmin: vi.fn(),
  requireActiveAuthenticatedUser: vi.fn(),

  // Cursor utilities
  decodeCursor: vi.fn(),
  encodeCursor: vi.fn(),

  // Validation schemas
  usernameSafeParse: vi.fn(),
  updateUserProfileSafeParse: vi.fn(),
}));

vi.mock("@/repositories/user.repository", () => ({
  findActiveUserById: mocks.findActiveUserById,
  findActiveUserByUsername: mocks.findActiveUserByUsername,
  findActiveUsers: mocks.findActiveUsers,
  updateAccountStatus: mocks.updateAccountStatus,
  updateUserProfileById: mocks.updateUserProfileById,
}));

vi.mock("@/services/media.service", () => ({
  attachUploadedMediaAssetToEntity: mocks.attachUploadedMediaAssetToEntity,

  getAttachedUserAvatarMediaAsset: mocks.getAttachedUserAvatarMediaAsset,

  getAttachedUserAvatarMediaAssets: mocks.getAttachedUserAvatarMediaAssets,

  processPendingMediaAssetDeletion: mocks.processPendingMediaAssetDeletion,

  scheduleMediaAssetDeletion: mocks.scheduleMediaAssetDeletion,
}));

vi.mock("@/lib/auth/guards", () => ({
  assertAdmin: mocks.assertAdmin,
  requireActiveAuthenticatedUser: mocks.requireActiveAuthenticatedUser,
}));

vi.mock("@/lib/pagination/cursor", () => ({
  decodeCursor: mocks.decodeCursor,
  encodeCursor: mocks.encodeCursor,
}));

vi.mock("@/validations/user.validation", () => ({
  usernameSchema: {
    safeParse: mocks.usernameSafeParse,
  },

  updateUserProfileSchema: {
    safeParse: mocks.updateUserProfileSafeParse,
  },
}));

import {
  changeAccountStatus,
  getUserById,
  getUserByUsername,
  getUsers,
  updateUserProfile,
} from "@/services/user.service";

/* ==========================================================================
 * Test helpers
 * ========================================================================== */

/** Creates an ObjectId for tests that need valid MongoDB identifiers. */
const objectId = () => new mongoose.Types.ObjectId();

/**
 * Creates a plain User fixture.
 *
 * Stats and social links are merged separately so individual tests can
 * override specific nested fields without replacing the other defaults.
 *
 * Avatar references follow the current User model:
 * - null: no avatar is attached.
 * - string: UploadThing fileKey of the user's avatar.
 */
function makeUser(overrides = {}) {
  const {
    stats: statsOverrides = {},
    socialLinks: socialLinksOverrides = {},
    ...userOverrides
  } = overrides;

  return {
    _id: objectId(),

    username: "cook_123",
    email: "private@example.com",
    password: "do-not-expose-this",

    avatarKey: null,

    bio: "Home cook",
    title: USER_TITLES.COOK,
    role: USER_ROLES.USER,

    socialLinks: {
      instagram: "https://instagram.com/cook_123",
      telegram: null,
      x: null,
      ...socialLinksOverrides,
    },

    stats: {
      recipeCount: 3,
      averageRating: 4.5,
      totalRecipeViews: 42,
      ratingCount: 5,
      ratingSum: 23,
      ...statsOverrides,
    },

    emailVerified: true,
    accountStatus: ACCOUNT_STATUSES.ACTIVE,
    deletedAt: null,
    sessionVersion: 7,

    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-02-01T00:00:00.000Z"),

    ...userOverrides,
  };
}

/**
 * Creates a Mongoose-like fixture for testing Mapper branches that call
 * toObject().
 *
 * This is a lightweight test double, not a real Mongoose document.
 *
 * avatarKey is exposed directly because the service reads it before
 * passing the document to the response mapper.
 */
function makeMongooseLikeUser(overrides = {}) {
  const user = makeUser(overrides);

  return {
    _id: user._id,
    avatarKey: user.avatarKey,
    toObject: vi.fn(() => user),
  };
}

/**
 * Creates an attached User avatar MediaAsset fixture.
 */
function makeAvatarMediaAsset(avatarKey, overrides = {}) {
  return {
    _id: objectId(),

    fileKey: avatarKey,
    ufsUrl: `https://test-app.ufs.sh/f/${avatarKey}`,

    purpose: MEDIA_PURPOSES.USER_AVATAR,
    status: "ATTACHED",

    ...overrides,
  };
}

/** Asserts the public error contract without depending on the full message. */
async function expectAppError(promise, code, statusCode) {
  await expect(promise).rejects.toMatchObject({
    name: "AppError",
    code,
    statusCode,
  });
}

/**
 * Supplies a decoded cursor payload with valid defaults.
 * Individual tests override only the fields they want to exercise.
 */
function setDecodedCursor(overrides = {}) {
  mocks.decodeCursor.mockReturnValue({
    resource: CURSOR_RESOURCES.USERS,
    sort: USER_SORTS.NEWEST,
    value: "2026-01-01T00:00:00.000Z",
    id: "00000000000000000000000a",
    ...overrides,
  });
}

/**
 * Mocks a MongoDB session for profile-update transaction tests.
 *
 * The default withTransaction implementation executes the transaction
 * callback and resolves only after that callback succeeds.
 */
function mockMongooseSession() {
  const session = {
    withTransaction: vi.fn(async (callback) => callback()),
    endSession: vi.fn().mockResolvedValue(undefined),
  };

  mongoose.startSession.mockResolvedValue(session);

  return session;
}

/*
 * Each test starts with independent mocks and predictable default responses.
 * This prevents calls or implementations from one test affecting another.
 */
beforeEach(() => {
  vi.resetAllMocks();

  vi.spyOn(mongoose, "startSession").mockRejectedValue(
    new Error("Unexpected mongoose.startSession call.")
  );

  // User repository defaults
  mocks.findActiveUserById.mockResolvedValue(null);
  mocks.findActiveUserByUsername.mockResolvedValue(null);
  mocks.findActiveUsers.mockResolvedValue([]);

  mocks.updateAccountStatus.mockResolvedValue({
    ok: true,
    user: makeUser(),
  });

  mocks.updateUserProfileById.mockResolvedValue(makeUser());

  // Media service defaults
  mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(null);

  mocks.getAttachedUserAvatarMediaAssets.mockResolvedValue(new Map());

  mocks.attachUploadedMediaAssetToEntity.mockResolvedValue(null);

  mocks.scheduleMediaAssetDeletion.mockResolvedValue(null);

  mocks.processPendingMediaAssetDeletion.mockResolvedValue(undefined);

  // Authentication guard defaults
  mocks.assertAdmin.mockImplementation(async (currentUser) =>
    makeUser({
      ...(currentUser?._id ? { _id: currentUser._id } : {}),
      role: USER_ROLES.ADMIN,
    })
  );

  mocks.requireActiveAuthenticatedUser.mockImplementation(
    async (currentUser) => (currentUser?._id ? currentUser : makeUser())
  );

  // Cursor utility defaults
  mocks.decodeCursor.mockReturnValue(null);
  mocks.encodeCursor.mockReturnValue("signed-next-cursor");

  // Username validation default
  mocks.usernameSafeParse.mockImplementation((value) => {
    if (typeof value !== "string" || value.trim().length < 3) {
      return {
        success: false,
        error: {
          issues: [],
        },
      };
    }

    return {
      success: true,
      data: value.trim().replace(/ي/g, "ی").replace(/ك/g, "ک"),
    };
  });

  // Actual Zod rules are tested separately in user.validation.test.js.
  mocks.updateUserProfileSafeParse.mockImplementation((value) => ({
    success: true,
    data: value,
  }));
});

/*
 * Restore spies created by vi.spyOn(), especially mongoose.startSession.
 * Standalone vi.fn() mocks are reset independently in beforeEach.
 */
afterEach(() => {
  vi.restoreAllMocks();
});

/* ==========================================================================
 * getUserById
 * ========================================================================== */

describe("getUserById", () => {
  it("returns only public profile fields and resolves the avatar URL", async () => {
    const user = makeUser({
      role: USER_ROLES.ADMIN,
      avatarKey: "avatar-file-key",
      stats: {
        ratingCount: 5,
        ratingSum: 23,
      },
    });

    const avatarMedia = makeAvatarMediaAsset("avatar-file-key");

    mocks.findActiveUserById.mockResolvedValue(user);

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(avatarMedia);

    const result = await getUserById(user._id.toString());

    expect(mocks.findActiveUserById).toHaveBeenCalledWith(user._id.toString());

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      user._id,
      user.avatarKey
    );

    expect(result).toEqual({
      id: user._id.toString(),
      username: user.username,
      avatar: avatarMedia.ufsUrl,
      bio: user.bio,
      title: user.title,
      socialLinks: user.socialLinks,

      stats: {
        recipeCount: 3,
        averageRating: 4.5,
        totalRecipeViews: 42,
      },
    });

    // Sensitive account fields and internal statistics must not be exposed.
    expect(result).not.toHaveProperty("email");
    expect(result).not.toHaveProperty("role");
    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("sessionVersion");
    expect(result).not.toHaveProperty("avatarKey");

    expect(result.stats).not.toHaveProperty("ratingCount");
    expect(result.stats).not.toHaveProperty("ratingSum");
  });

  it("returns a null avatar when no attached avatar MediaAsset exists", async () => {
    const user = makeUser({
      avatarKey: "missing-avatar-key",
    });

    mocks.findActiveUserById.mockResolvedValue(user);

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(null);

    const result = await getUserById(user._id.toString());

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      user._id,
      user.avatarKey
    );

    expect(result.avatar).toBeNull();
  });

  it("uses toObject when mapping a Mongoose-like document to a public user", async () => {
    const userDocument = makeMongooseLikeUser({
      role: USER_ROLES.ADMIN,
    });

    mocks.findActiveUserById.mockResolvedValue(userDocument);

    const result = await getUserById(userDocument._id.toString());

    expect(userDocument.toObject).toHaveBeenCalledTimes(1);

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      userDocument._id,
      userDocument.avatarKey
    );

    expect(result).toMatchObject({
      id: userDocument._id.toString(),
      username: "cook_123",
      title: USER_TITLES.COOK,

      avatar: null,

      stats: {
        recipeCount: 3,
        averageRating: 4.5,
        totalRecipeViews: 42,
      },
    });

    expect(result).not.toHaveProperty("email");
    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("role");
    expect(result).not.toHaveProperty("avatarKey");
  });

  it("rejects an invalid ID before querying the repository", async () => {
    await expectAppError(
      getUserById("not-an-object-id"),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findActiveUserById).not.toHaveBeenCalled();

    expect(mocks.getAttachedUserAvatarMediaAsset).not.toHaveBeenCalled();
  });

  it("returns USER_NOT_FOUND when no eligible user exists", async () => {
    const userId = objectId().toString();

    await expectAppError(getUserById(userId), ERROR_CODES.USER_NOT_FOUND, 404);

    expect(mocks.findActiveUserById).toHaveBeenCalledTimes(1);

    expect(mocks.findActiveUserById).toHaveBeenCalledWith(userId);

    expect(mocks.getAttachedUserAvatarMediaAsset).not.toHaveBeenCalled();
  });
});

/* ==========================================================================
 * getUserByUsername
 * ========================================================================== */

describe("getUserByUsername", () => {
  it("uses the normalized username for lookup and resolves the avatar URL", async () => {
    const user = makeUser({
      username: "علی",
      avatarKey: "avatar-file-key",
    });

    const avatarMedia = makeAvatarMediaAsset("avatar-file-key");

    mocks.usernameSafeParse.mockReturnValue({
      success: true,
      data: "علی",
    });

    mocks.findActiveUserByUsername.mockResolvedValue(user);

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(avatarMedia);

    const result = await getUserByUsername("  علي  ");

    expect(mocks.usernameSafeParse).toHaveBeenCalledWith("  علي  ");

    expect(mocks.findActiveUserByUsername).toHaveBeenCalledWith("علی");

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      user._id,
      user.avatarKey
    );

    expect(result.id).toBe(user._id.toString());

    expect(result.avatar).toBe(avatarMedia.ufsUrl);

    expect(result).not.toHaveProperty("email");
    expect(result).not.toHaveProperty("avatarKey");
  });

  it("rejects an invalid username without querying the repository", async () => {
    mocks.usernameSafeParse.mockReturnValue({
      success: false,
      error: {
        issues: [
          {
            message: "invalid username",
          },
        ],
      },
    });

    await expectAppError(
      getUserByUsername("ab"),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findActiveUserByUsername).not.toHaveBeenCalled();

    expect(mocks.getAttachedUserAvatarMediaAsset).not.toHaveBeenCalled();
  });

  it("returns USER_NOT_FOUND when the normalized username is not found", async () => {
    await expectAppError(
      getUserByUsername("missing_user"),
      ERROR_CODES.USER_NOT_FOUND,
      404
    );

    expect(mocks.findActiveUserByUsername).toHaveBeenCalledTimes(1);

    expect(mocks.findActiveUserByUsername).toHaveBeenCalledWith("missing_user");

    expect(mocks.getAttachedUserAvatarMediaAsset).not.toHaveBeenCalled();
  });
});

/* ==========================================================================
 * getUsers: filtering, pagination, cursor validation, and avatar resolution
 * ========================================================================== */

describe("getUsers", () => {
  it("uses defaults and returns the expected page shape", async () => {
    mocks.decodeCursor.mockReturnValue(null);

    const first = makeUser();
    const second = makeUser({
      username: "second_cook",
    });

    mocks.findActiveUsers.mockResolvedValue([first, second]);

    const result = await getUsers();

    expect(mocks.decodeCursor).toHaveBeenCalledWith(null);

    expect(mocks.findActiveUsers).toHaveBeenCalledWith({
      filter: {},
      sort: USER_SORTS.NEWEST,
      cursor: null,
      limit: 17,
    });

    expect(mocks.getAttachedUserAvatarMediaAssets).toHaveBeenCalledTimes(1);

    expect(mocks.getAttachedUserAvatarMediaAssets).toHaveBeenCalledWith([
      first,
      second,
    ]);

    expect(result.users).toHaveLength(2);

    expect(result.nextCursor).toBeNull();

    expect(result.hasMore).toBe(false);

    expect(result.users[0].avatar).toBeNull();

    expect(result.users[0]).not.toHaveProperty("email");
  });

  it("resolves avatars in one batch for visible users only", async () => {
    const first = makeUser({
      avatarKey: "first-avatar-key",
    });

    const second = makeUser({
      avatarKey: "second-avatar-key",
    });

    const extra = makeUser({
      avatarKey: "extra-avatar-key",
    });

    const firstAvatar = makeAvatarMediaAsset("first-avatar-key");

    const secondAvatar = makeAvatarMediaAsset("second-avatar-key");

    const extraAvatar = makeAvatarMediaAsset("extra-avatar-key");

    mocks.findActiveUsers.mockResolvedValue([first, second, extra]);

    mocks.getAttachedUserAvatarMediaAssets.mockResolvedValue(
      new Map([
        [first._id.toString(), firstAvatar],
        [second._id.toString(), secondAvatar],
        [extra._id.toString(), extraAvatar],
      ])
    );

    const result = await getUsers({
      limit: 2,
    });

    expect(mocks.getAttachedUserAvatarMediaAssets).toHaveBeenCalledTimes(1);

    // The extra record is used only to determine whether another page exists.
    // It must not be included in the batch avatar lookup.
    expect(mocks.getAttachedUserAvatarMediaAssets).toHaveBeenCalledWith([
      first,
      second,
    ]);

    expect(result.users).toHaveLength(2);

    expect(result.users.map((user) => user.avatar)).toEqual([
      firstAvatar.ufsUrl,
      secondAvatar.ufsUrl,
    ]);

    expect(result.users.map((user) => user.id)).toEqual([
      first._id.toString(),
      second._id.toString(),
    ]);

    expect(result.hasMore).toBe(true);
  });

  it("maps users without resolved avatar MediaAssets to null avatars", async () => {
    const first = makeUser({
      avatarKey: "missing-first-avatar",
    });

    const second = makeUser({
      avatarKey: "missing-second-avatar",
    });

    mocks.findActiveUsers.mockResolvedValue([first, second]);

    mocks.getAttachedUserAvatarMediaAssets.mockResolvedValue(new Map());

    const result = await getUsers();

    expect(result.users.map((user) => user.avatar)).toEqual([null, null]);
  });

  it("does not create a next cursor when result count equals the page limit", async () => {
    mocks.findActiveUsers.mockResolvedValue([
      makeUser(),
      makeUser({
        username: "second_cook",
      }),
    ]);

    const result = await getUsers({
      limit: 2,
    });

    expect(mocks.decodeCursor).toHaveBeenCalledWith(null);

    // The repository fetches limit + 1 to detect whether another page exists.
    expect(mocks.findActiveUsers).toHaveBeenCalledWith({
      filter: {},
      sort: USER_SORTS.NEWEST,
      cursor: null,
      limit: 3,
    });

    expect(result.users).toHaveLength(2);

    expect(result.hasMore).toBe(false);

    expect(result.nextCursor).toBeNull();

    expect(mocks.encodeCursor).not.toHaveBeenCalled();
  });

  it("passes only allowed and validated title filters to the repository", async () => {
    mocks.findActiveUsers.mockResolvedValue([makeUser()]);

    await getUsers({
      filter: {
        title: USER_TITLES.COOK,
      },
      limit: 5,
    });

    expect(mocks.findActiveUsers).toHaveBeenCalledWith({
      filter: {
        title: USER_TITLES.COOK,
      },
      sort: USER_SORTS.NEWEST,
      cursor: null,
      limit: 6,
    });
  });

  it.each([
    {
      description: "an unknown filter field",
      filter: {
        password: "anything",
      },
    },
    {
      description: "role filtering",
      filter: {
        role: USER_ROLES.ADMIN,
      },
    },
    {
      description: "a null filter",
      filter: null,
    },
    {
      description: "an invalid title value",
      filter: {
        title: "UNKNOWN_TITLE",
      },
    },
  ])("rejects $description", async ({ filter }) => {
    await expectAppError(
      getUsers({
        filter,
      }),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();

    expect(mocks.getAttachedUserAvatarMediaAssets).not.toHaveBeenCalled();
  });

  it("rejects an invalid sort before querying the repository", async () => {
    await expectAppError(
      getUsers({
        sort: "NOT_A_SORT",
      }),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, "5"])(
    "rejects an invalid page limit: %s",
    async (limit) => {
      await expectAppError(
        getUsers({
          limit,
        }),
        ERROR_CODES.INVALID_LIMIT,
        400
      );

      expect(mocks.findActiveUsers).not.toHaveBeenCalled();
    }
  );

  it.each([null, undefined])(
    "uses the default page limit when limit is %s",
    async (limit) => {
      mocks.findActiveUsers.mockResolvedValue([]);

      await getUsers({
        limit,
      });

      expect(mocks.findActiveUsers).toHaveBeenCalledWith({
        filter: {},
        sort: USER_SORTS.NEWEST,
        cursor: null,
        limit: 17,
      });
    }
  );

  it("caps the requested page size and fetches one extra user", async () => {
    await getUsers({
      limit: 1000,
    });

    expect(mocks.findActiveUsers).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 51,
      })
    );
  });

  it("creates a next cursor from the last visible user when more results exist", async () => {
    mocks.encodeCursor.mockReturnValue("signed-next-cursor");

    const first = makeUser({
      _id: new mongoose.Types.ObjectId("000000000000000000000001"),
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });

    const second = makeUser({
      _id: new mongoose.Types.ObjectId("000000000000000000000002"),
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
    });

    const extra = makeUser({
      _id: new mongoose.Types.ObjectId("000000000000000000000003"),
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    mocks.findActiveUsers.mockResolvedValue([first, second, extra]);

    const result = await getUsers({
      limit: 2,
      sort: USER_SORTS.NEWEST,
    });

    expect(result.users.map((user) => user.id)).toEqual([
      first._id.toString(),
      second._id.toString(),
    ]);

    expect(result.hasMore).toBe(true);

    expect(result.nextCursor).toBe("signed-next-cursor");

    // The cursor must point to the last visible item, not the extra item.
    expect(mocks.encodeCursor).toHaveBeenCalledWith({
      resource: CURSOR_RESOURCES.USERS,
      sort: USER_SORTS.NEWEST,
      value: second.createdAt,
      id: second._id.toString(),
    });
  });

  it.each([
    {
      sort: USER_SORTS.NEWEST,
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
      expectedValue: new Date("2026-03-01T00:00:00.000Z"),
    },
    {
      sort: USER_SORTS.OLDEST,
      createdAt: new Date("2025-03-01T00:00:00.000Z"),
      expectedValue: new Date("2025-03-01T00:00:00.000Z"),
    },
  ])(
    "creates a date cursor for $sort",
    async ({ sort, createdAt, expectedValue }) => {
      const first = makeUser({
        createdAt,
      });

      mocks.findActiveUsers.mockResolvedValue([first, makeUser()]);

      await getUsers({
        sort,
        limit: 1,
      });

      expect(mocks.encodeCursor).toHaveBeenCalledWith({
        resource: CURSOR_RESOURCES.USERS,
        sort,
        value: expectedValue,
        id: first._id.toString(),
      });
    }
  );

  it.each([
    {
      sort: USER_SORTS.MOST_VIEWED,
      stats: {
        totalRecipeViews: 240,
      },
      expectedValue: 240,
    },
    {
      sort: USER_SORTS.HIGHEST_RATED,
      stats: {
        averageRating: 4.75,
      },
      expectedValue: 4.75,
    },
  ])(
    "uses the correct cursor value for $sort",
    async ({ sort, stats, expectedValue }) => {
      const first = makeUser({
        stats,
      });

      mocks.findActiveUsers.mockResolvedValue([first, makeUser()]);

      await getUsers({
        sort,
        limit: 1,
      });

      expect(mocks.encodeCursor).toHaveBeenCalledWith({
        resource: CURSOR_RESOURCES.USERS,
        sort,
        value: expectedValue,
        id: first._id.toString(),
      });
    }
  );

  it("rejects a missing or incomplete cursor payload", async () => {
    mocks.decodeCursor.mockReturnValue({
      resource: CURSOR_RESOURCES.USERS,
    });

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it("rejects an array as a decoded cursor payload", async () => {
    mocks.decodeCursor.mockReturnValue([]);

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it("rejects an invalid sort inside the cursor", async () => {
    setDecodedCursor({
      sort: "NOT_A_SORT",
    });

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it("rejects a cursor with a different sort from the requested sort", async () => {
    setDecodedCursor({
      sort: USER_SORTS.OLDEST,
    });

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
        sort: USER_SORTS.NEWEST,
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it("rejects a cursor from another resource", async () => {
    setDecodedCursor({
      resource: "RECIPES",
    });

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it("rejects a cursor with an invalid ID", async () => {
    setDecodedCursor({
      id: "invalid-id",
    });

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it.each([
    null,
    123,
    {
      date: "2026-01-01",
    },
  ])("rejects a non-string date cursor value (%s)", async (value) => {
    const sort = USER_SORTS.NEWEST;

    setDecodedCursor({
      sort,
      value,
    });

    await expectAppError(
      getUsers({
        cursor: "opaque-cursor",
        sort,
      }),
      ERROR_CODES.INVALID_CURSOR,
      400
    );

    expect(mocks.findActiveUsers).not.toHaveBeenCalled();
  });

  it.each(["2026-01-01", "not-a-date"])(
    "rejects a non-canonical date cursor value: %s",
    async (value) => {
      const sort = USER_SORTS.NEWEST;

      setDecodedCursor({
        sort,
        value,
      });

      await expectAppError(
        getUsers({
          cursor: "opaque-cursor",
          sort,
        }),
        ERROR_CODES.INVALID_CURSOR,
        400
      );

      expect(mocks.findActiveUsers).not.toHaveBeenCalled();
    }
  );

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "42"])(
    "rejects invalid MOST_VIEWED cursor values: %s",
    async (value) => {
      setDecodedCursor({
        sort: USER_SORTS.MOST_VIEWED,
        value,
      });

      await expectAppError(
        getUsers({
          cursor: "opaque-cursor",
          sort: USER_SORTS.MOST_VIEWED,
        }),
        ERROR_CODES.INVALID_CURSOR,
        400
      );

      expect(mocks.findActiveUsers).not.toHaveBeenCalled();
    }
  );

  it.each([-0.1, 5.1, "4.5", Infinity, NaN])(
    "rejects invalid HIGHEST_RATED cursor values: %s",
    async (value) => {
      setDecodedCursor({
        sort: USER_SORTS.HIGHEST_RATED,
        value,
      });

      await expectAppError(
        getUsers({
          cursor: "opaque-cursor",
          sort: USER_SORTS.HIGHEST_RATED,
        }),
        ERROR_CODES.INVALID_CURSOR,
        400
      );

      expect(mocks.findActiveUsers).not.toHaveBeenCalled();
    }
  );

  /*
   * Successful validation and normalization are checked for every supported
   * sorting mode. Cursor signing/cryptography is tested separately.
   */
  it.each([
    {
      sort: USER_SORTS.NEWEST,
      value: "2026-01-01T00:00:00.000Z",
      expectedValue: new Date("2026-01-01T00:00:00.000Z"),
    },
    {
      sort: USER_SORTS.OLDEST,
      value: "2025-03-01T00:00:00.000Z",
      expectedValue: new Date("2025-03-01T00:00:00.000Z"),
    },
    {
      sort: USER_SORTS.MOST_VIEWED,
      value: 240,
      expectedValue: 240,
    },
    {
      sort: USER_SORTS.HIGHEST_RATED,
      value: 4.75,
      expectedValue: 4.75,
    },
  ])(
    "accepts a valid $sort cursor and normalizes its value and ID",
    async ({ sort, value, expectedValue }) => {
      const expectedId = objectId();
      const id = expectedId.toString();

      setDecodedCursor({
        sort,
        value,
        id,
      });

      await getUsers({
        cursor: "opaque-cursor",
        sort,
      });

      expect(mocks.decodeCursor).toHaveBeenCalledWith("opaque-cursor");

      expect(mocks.findActiveUsers).toHaveBeenCalledTimes(1);

      const passedCursor = mocks.findActiveUsers.mock.calls[0][0].cursor;

      expect(passedCursor.sort).toBe(sort);

      expect(passedCursor.value).toEqual(expectedValue);

      expect(passedCursor.id.equals(expectedId)).toBe(true);
    }
  );

  it.each([
    {
      sort: USER_SORTS.NEWEST,
      overrides: {
        createdAt: new Date(Number.NaN),
      },
    },
    {
      sort: USER_SORTS.OLDEST,
      overrides: {
        createdAt: "not-a-date",
      },
    },
    {
      sort: USER_SORTS.MOST_VIEWED,
      overrides: {
        stats: {
          totalRecipeViews: -1,
        },
      },
    },
    {
      sort: USER_SORTS.HIGHEST_RATED,
      overrides: {
        stats: {
          averageRating: 5.1,
        },
      },
    },
    {
      sort: USER_SORTS.HIGHEST_RATED,
      overrides: {
        stats: {
          averageRating: "4.5",
        },
      },
    },
  ])(
    "rejects invalid sort values while creating a cursor for $sort",
    async ({ sort, overrides }) => {
      const invalidLastUser = makeUser(overrides);

      mocks.findActiveUsers.mockResolvedValue([invalidLastUser, makeUser()]);

      await expectAppError(
        getUsers({
          sort,
          limit: 1,
        }),
        ERROR_CODES.INTERNAL_SERVER_ERROR,
        500
      );

      expect(mocks.findActiveUsers).toHaveBeenCalledTimes(1);
    }
  );

  it("rejects a missing user ID when creating a next cursor", async () => {
    mocks.findActiveUsers.mockResolvedValue([
      makeUser({
        _id: null,
      }),
      makeUser(),
    ]);

    await expectAppError(
      getUsers({
        limit: 1,
      }),
      ERROR_CODES.INTERNAL_SERVER_ERROR,
      500
    );

    expect(mocks.findActiveUsers).toHaveBeenCalledTimes(1);

    expect(mocks.encodeCursor).not.toHaveBeenCalled();
  });
});

/* ==========================================================================
 * updateUserProfile
 * ========================================================================== */

describe("updateUserProfile", () => {
  it("updates the authenticated user's profile and returns a private response", async () => {
    const currentUser = makeUser();

    const updatedUser = makeUser({
      _id: currentUser._id,
      bio: "New bio",
    });

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        bio: "New bio",
      },
    });

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    const result = await updateUserProfile(currentUser, {
      bio: "  New bio  ",
    });

    expect(mocks.updateUserProfileSafeParse).toHaveBeenCalledWith({
      bio: "  New bio  ",
    });

    expect(mocks.updateUserProfileById).toHaveBeenCalledWith(currentUser._id, {
      bio: "New bio",
    });

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      updatedUser._id,
      updatedUser.avatarKey
    );

    expect(result).toMatchObject({
      id: updatedUser._id.toString(),
      email: updatedUser.email,
      bio: "New bio",
      avatar: null,
      accountStatus: ACCOUNT_STATUSES.ACTIVE,
    });

    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("deletedAt");
    expect(result).not.toHaveProperty("sessionVersion");

    // A profile update without avatar changes must not start a transaction.
    expect(mongoose.startSession).not.toHaveBeenCalled();
  });

  it("returns the resolved avatar URL in the private profile response", async () => {
    const currentUser = makeUser({
      avatarKey: "current-avatar-key",
    });

    const updatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "current-avatar-key",
      bio: "Updated bio",
    });

    const avatarMedia = makeAvatarMediaAsset("current-avatar-key");

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        bio: "Updated bio",
      },
    });

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(avatarMedia);

    const result = await updateUserProfile(currentUser, {
      bio: "Updated bio",
    });

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      updatedUser._id,
      updatedUser.avatarKey
    );

    expect(result.avatar).toBe(avatarMedia.ufsUrl);

    expect(mongoose.startSession).not.toHaveBeenCalled();
  });

  it("uses toObject when mapping a Mongoose-like document to a private user", async () => {
    const currentUser = makeUser();

    const updatedUserDocument = makeMongooseLikeUser({
      _id: currentUser._id,
      bio: "Updated bio",
    });

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        bio: "Updated bio",
      },
    });

    mocks.updateUserProfileById.mockResolvedValue(updatedUserDocument);

    const result = await updateUserProfile(currentUser, {
      bio: "Updated bio",
    });

    expect(updatedUserDocument.toObject).toHaveBeenCalledTimes(1);

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      updatedUserDocument._id,
      updatedUserDocument.avatarKey
    );

    expect(result).toMatchObject({
      id: currentUser._id.toString(),
      email: currentUser.email,
      username: currentUser.username,
      bio: "Updated bio",
      avatar: null,
      accountStatus: ACCOUNT_STATUSES.ACTIVE,
    });

    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("deletedAt");
    expect(result).not.toHaveProperty("sessionVersion");
    expect(result).not.toHaveProperty("avatarKey");
  });

  it("rejects invalid profile data without calling the repository", async () => {
    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: false,
      error: {
        issues: [
          {
            message: "invalid profile payload",
          },
        ],
      },
    });

    await expectAppError(
      updateUserProfile(makeUser(), {
        unexpected: true,
      }),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.updateUserProfileById).not.toHaveBeenCalled();
  });

  it("uses a fallback message when schema issues have no message", async () => {
    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: false,
      error: {
        issues: [],
      },
    });

    await expect(
      updateUserProfile(makeUser(), {
        unexpected: true,
      })
    ).rejects.toMatchObject({
      name: "AppError",
      code: ERROR_CODES.INVALID_REQUEST,
      statusCode: 400,
      message: "اطلاعات ارسالی برای ویرایش پروفایل نامعتبر است.",
    });

    expect(mocks.updateUserProfileById).not.toHaveBeenCalled();
  });

  it("throws USER_NOT_FOUND when the update repository returns null", async () => {
    const currentUser = makeUser();

    const updates = {
      bio: "Updated",
    };

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileById.mockResolvedValue(null);

    await expectAppError(
      updateUserProfile(currentUser, updates),
      ERROR_CODES.USER_NOT_FOUND,
      404
    );
  });

  it("does not validate or update the profile when the auth guard fails", async () => {
    mocks.requireActiveAuthenticatedUser.mockRejectedValue(
      new AppError(ERROR_CODES.FORBIDDEN, "Inactive account", {
        statusCode: 403,
      })
    );

    await expectAppError(
      updateUserProfile(
        {
          _id: objectId(),
        },
        {
          bio: "Updated",
        }
      ),
      ERROR_CODES.FORBIDDEN,
      403
    );

    expect(mocks.updateUserProfileSafeParse).not.toHaveBeenCalled();

    expect(mocks.updateUserProfileById).not.toHaveBeenCalled();

    expect(mongoose.startSession).not.toHaveBeenCalled();
  });

  /* ------------------------------------------------------------------------
   * Avatar replacement
   * ------------------------------------------------------------------------ */

  it("replaces the avatar atomically and processes the previous asset after commit", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const updatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "new-avatar-key",
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const pendingAvatarMedia = {
      _id: oldAvatarMedia._id,
    };

    const newAvatarMedia = makeAvatarMediaAsset("new-avatar-key");

    const session = mockMongooseSession();

    let transactionCompleted = false;

    session.withTransaction.mockImplementation(async (callback) => {
      await callback();

      transactionCompleted = true;
    });

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "new-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(oldAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue(pendingAvatarMedia);

    mocks.attachUploadedMediaAssetToEntity.mockResolvedValue(newAvatarMedia);

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    mocks.processPendingMediaAssetDeletion.mockImplementation(async () => {
      expect(transactionCompleted).toBe(true);
    });

    const result = await updateUserProfile(currentUser, {
      avatarKey: "new-avatar-key",
    });

    expect(mongoose.startSession).toHaveBeenCalledTimes(1);

    expect(session.withTransaction).toHaveBeenCalledTimes(1);

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenCalledTimes(2);

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenNthCalledWith(
      1,
      currentUser
    );

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenNthCalledWith(
      2,
      currentUser,
      session
    );

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      currentUser._id,
      currentUser.avatarKey,
      session
    );

    expect(mocks.scheduleMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id,
      session
    );

    expect(mocks.attachUploadedMediaAssetToEntity).toHaveBeenCalledWith(
      currentUser,
      {
        fileKey: "new-avatar-key",
        purpose: MEDIA_PURPOSES.USER_AVATAR,
        attachedToType: MEDIA_ENTITY_TYPES.USER,
        attachedToId: currentUser._id,
      },
      session
    );

    expect(mocks.updateUserProfileById).toHaveBeenCalledWith(
      currentUser._id,
      {
        avatarKey: "new-avatar-key",
      },
      session
    );

    expect(mocks.processPendingMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id
    );

    // Verify the actual order of operations.
    const scheduleOrder =
      mocks.scheduleMediaAssetDeletion.mock.invocationCallOrder[0];

    const attachOrder =
      mocks.attachUploadedMediaAssetToEntity.mock.invocationCallOrder[0];

    const updateOrder = mocks.updateUserProfileById.mock.invocationCallOrder[0];

    const endSessionOrder = session.endSession.mock.invocationCallOrder[0];

    const deletionOrder =
      mocks.processPendingMediaAssetDeletion.mock.invocationCallOrder[0];

    expect(scheduleOrder).toBeLessThan(attachOrder);

    expect(attachOrder).toBeLessThan(updateOrder);

    expect(updateOrder).toBeLessThan(endSessionOrder);

    expect(endSessionOrder).toBeLessThan(deletionOrder);

    expect(result.avatar).toBe(newAvatarMedia.ufsUrl);

    expect(result.id).toBe(updatedUser._id.toString());

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  /* ------------------------------------------------------------------------
   * Avatar removal
   * ------------------------------------------------------------------------ */

  it("removes the current avatar without attaching a replacement", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const updatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: null,
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const session = mockMongooseSession();

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: null,
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(oldAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue({
      _id: oldAvatarMedia._id,
    });

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    const result = await updateUserProfile(currentUser, {
      avatarKey: null,
    });

    expect(mocks.scheduleMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id,
      session
    );

    expect(mocks.attachUploadedMediaAssetToEntity).not.toHaveBeenCalled();

    expect(mocks.updateUserProfileById).toHaveBeenCalledWith(
      currentUser._id,
      {
        avatarKey: null,
      },
      session
    );

    expect(mocks.processPendingMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id
    );

    expect(result.avatar).toBeNull();

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  /* ------------------------------------------------------------------------
   * Unchanged avatar
   * ------------------------------------------------------------------------ */

  it("does not transition media assets when the avatar key is unchanged", async () => {
    const currentUser = makeUser({
      avatarKey: "same-avatar-key",
    });

    const updatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "same-avatar-key",
    });

    const currentAvatarMedia = makeAvatarMediaAsset("same-avatar-key");

    const session = mockMongooseSession();

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "same-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(currentAvatarMedia);

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    const result = await updateUserProfile(currentUser, {
      avatarKey: "same-avatar-key",
    });

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      currentUser._id,
      currentUser.avatarKey,
      session
    );

    expect(mocks.scheduleMediaAssetDeletion).not.toHaveBeenCalled();

    expect(mocks.attachUploadedMediaAssetToEntity).not.toHaveBeenCalled();

    expect(mocks.processPendingMediaAssetDeletion).not.toHaveBeenCalled();

    expect(mocks.updateUserProfileById).toHaveBeenCalledWith(
      currentUser._id,
      {
        avatarKey: "same-avatar-key",
      },
      session
    );

    expect(result.avatar).toBe(currentAvatarMedia.ufsUrl);

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  /* ------------------------------------------------------------------------
   * First avatar attachment
   * ------------------------------------------------------------------------ */

  it("attaches a new avatar when the user does not have an existing avatar", async () => {
    const currentUser = makeUser({
      avatarKey: null,
    });

    const updatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "first-avatar-key",
    });

    const newAvatarMedia = makeAvatarMediaAsset("first-avatar-key");

    const session = mockMongooseSession();

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "first-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(null);

    mocks.attachUploadedMediaAssetToEntity.mockResolvedValue(newAvatarMedia);

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    const result = await updateUserProfile(currentUser, {
      avatarKey: "first-avatar-key",
    });

    expect(mocks.scheduleMediaAssetDeletion).not.toHaveBeenCalled();

    expect(mocks.attachUploadedMediaAssetToEntity).toHaveBeenCalledWith(
      currentUser,
      {
        fileKey: "first-avatar-key",
        purpose: MEDIA_PURPOSES.USER_AVATAR,
        attachedToType: MEDIA_ENTITY_TYPES.USER,
        attachedToId: currentUser._id,
      },
      session
    );

    expect(mocks.updateUserProfileById).toHaveBeenCalledWith(
      currentUser._id,
      {
        avatarKey: "first-avatar-key",
      },
      session
    );

    expect(mocks.processPendingMediaAssetDeletion).not.toHaveBeenCalled();

    expect(result.avatar).toBe(newAvatarMedia.ufsUrl);

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  /* ------------------------------------------------------------------------
   * Transaction failure
   * ------------------------------------------------------------------------ */

  it("ends the session and does not persist profile changes when avatar attachment fails", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const attachmentError = new AppError(
      ERROR_CODES.INVALID_REQUEST,
      "Avatar attachment failed.",
      {
        statusCode: 400,
      }
    );

    const session = mockMongooseSession();

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "new-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(oldAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue({
      _id: oldAvatarMedia._id,
    });

    mocks.attachUploadedMediaAssetToEntity.mockRejectedValue(attachmentError);

    await expect(
      updateUserProfile(currentUser, {
        avatarKey: "new-avatar-key",
      })
    ).rejects.toBe(attachmentError);

    expect(mocks.scheduleMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id,
      session
    );

    expect(mocks.attachUploadedMediaAssetToEntity).toHaveBeenCalledTimes(1);

    // The profile repository must not run after attachment failure.
    expect(mocks.updateUserProfileById).not.toHaveBeenCalled();

    // Physical deletion must not run when the transaction fails.
    expect(mocks.processPendingMediaAssetDeletion).not.toHaveBeenCalled();

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it("does not attach a replacement when the previous avatar cannot be scheduled for deletion", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const session = mockMongooseSession();

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "new-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(oldAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue(null);

    await expectAppError(
      updateUserProfile(currentUser, {
        avatarKey: "new-avatar-key",
      }),
      ERROR_CODES.INTERNAL_SERVER_ERROR,
      500
    );

    expect(mocks.attachUploadedMediaAssetToEntity).not.toHaveBeenCalled();

    expect(mocks.updateUserProfileById).not.toHaveBeenCalled();

    expect(mocks.processPendingMediaAssetDeletion).not.toHaveBeenCalled();

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it("does not process previous avatar deletion when the transactional User update fails", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const newAvatarMedia = makeAvatarMediaAsset("new-avatar-key");

    const session = mockMongooseSession();

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "new-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(oldAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue({
      _id: oldAvatarMedia._id,
    });

    mocks.attachUploadedMediaAssetToEntity.mockResolvedValue(newAvatarMedia);

    mocks.updateUserProfileById.mockResolvedValue(null);

    await expectAppError(
      updateUserProfile(currentUser, {
        avatarKey: "new-avatar-key",
      }),
      ERROR_CODES.USER_NOT_FOUND,
      404
    );

    expect(mocks.scheduleMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id,
      session
    );

    expect(mocks.attachUploadedMediaAssetToEntity).toHaveBeenCalledTimes(1);

    expect(mocks.updateUserProfileById).toHaveBeenCalledWith(
      currentUser._id,
      {
        avatarKey: "new-avatar-key",
      },
      session
    );

    expect(mocks.processPendingMediaAssetDeletion).not.toHaveBeenCalled();

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  it("clears captured values from an aborted attempt when the transaction is retried", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const firstAttemptUser = makeUser({
      _id: currentUser._id,
      avatarKey: "old-avatar-key",
    });

    // Simulate another update attaching the requested avatar
    // before the transaction callback is retried.
    const retriedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "new-avatar-key",
    });

    const firstUpdatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "new-avatar-key",
      bio: "First attempt",
    });

    const retriedUpdatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "new-avatar-key",
      bio: "Successful retry",
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const firstNewAvatarMedia = makeAvatarMediaAsset("new-avatar-key");

    const retriedNewAvatarMedia = makeAvatarMediaAsset("new-avatar-key", {
      ufsUrl: "https://test-app.ufs.sh/f/retried-new-avatar",
    });

    const session = mockMongooseSession();

    const transientTransactionError = new Error(
      "Simulated transient transaction failure."
    );

    let transactionAttempts = 0;

    // Simulate a transaction retry after the first callback completes.
    session.withTransaction.mockImplementation(async (callback) => {
      while (transactionAttempts < 2) {
        transactionAttempts += 1;

        try {
          await callback();

          if (transactionAttempts === 1) {
            throw transientTransactionError;
          }

          return;
        } catch (error) {
          if (
            transactionAttempts === 1 &&
            error === transientTransactionError
          ) {
            continue;
          }

          throw error;
        }
      }
    });

    // Initial authentication, first attempt, and retry.
    mocks.requireActiveAuthenticatedUser
      .mockResolvedValueOnce(currentUser)
      .mockResolvedValueOnce(firstAttemptUser)
      .mockResolvedValueOnce(retriedUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "new-avatar-key",
      },
    });

    // The first attempt sees the old avatar.
    // The retry sees the requested avatar already attached.
    mocks.getAttachedUserAvatarMediaAsset
      .mockResolvedValueOnce(oldAvatarMedia)
      .mockResolvedValueOnce(retriedNewAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue({
      _id: oldAvatarMedia._id,
    });

    // Only the first attempt needs to attach a new avatar.
    mocks.attachUploadedMediaAssetToEntity.mockResolvedValue(
      firstNewAvatarMedia
    );

    // Return distinct User documents to verify the successful retry result.
    mocks.updateUserProfileById
      .mockResolvedValueOnce(firstUpdatedUser)
      .mockResolvedValueOnce(retriedUpdatedUser);

    const result = await updateUserProfile(currentUser, {
      avatarKey: "new-avatar-key",
    });

    expect(mongoose.startSession).toHaveBeenCalledTimes(1);

    expect(session.withTransaction).toHaveBeenCalledTimes(1);

    expect(transactionAttempts).toBe(2);

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenCalledTimes(3);

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenNthCalledWith(
      1,
      currentUser
    );

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenNthCalledWith(
      2,
      currentUser,
      session
    );

    expect(mocks.requireActiveAuthenticatedUser).toHaveBeenNthCalledWith(
      3,
      currentUser,
      session
    );

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledTimes(2);

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenNthCalledWith(
      1,
      firstAttemptUser._id,
      firstAttemptUser.avatarKey,
      session
    );

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenNthCalledWith(
      2,
      retriedUser._id,
      retriedUser.avatarKey,
      session
    );

    // Only the first attempt schedules the old avatar for deletion.
    expect(mocks.scheduleMediaAssetDeletion).toHaveBeenCalledTimes(1);

    expect(mocks.scheduleMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id,
      session
    );

    // The retry finds the requested avatar already attached.
    expect(mocks.attachUploadedMediaAssetToEntity).toHaveBeenCalledTimes(1);

    expect(mocks.attachUploadedMediaAssetToEntity).toHaveBeenCalledWith(
      firstAttemptUser,
      {
        fileKey: "new-avatar-key",
        purpose: MEDIA_PURPOSES.USER_AVATAR,
        attachedToType: MEDIA_ENTITY_TYPES.USER,
        attachedToId: currentUser._id,
      },
      session
    );

    expect(mocks.updateUserProfileById).toHaveBeenCalledTimes(2);

    expect(mocks.updateUserProfileById).toHaveBeenNthCalledWith(
      1,
      currentUser._id,
      {
        avatarKey: "new-avatar-key",
      },
      session
    );

    expect(mocks.updateUserProfileById).toHaveBeenNthCalledWith(
      2,
      currentUser._id,
      {
        avatarKey: "new-avatar-key",
      },
      session
    );

    // The deletion ID from the first attempt must not survive the retry.
    expect(mocks.processPendingMediaAssetDeletion).not.toHaveBeenCalled();

    // The response must use the successful retry's User and MediaAsset.
    expect(result.id).toBe(retriedUpdatedUser._id.toString());

    expect(result.bio).toBe(retriedUpdatedUser.bio);

    expect(result.avatar).toBe(retriedNewAvatarMedia.ufsUrl);

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });

  /* ------------------------------------------------------------------------
   * Post-commit physical deletion failure
   * ------------------------------------------------------------------------ */

  it("does not fail the committed profile update when previous avatar deletion fails", async () => {
    const currentUser = makeUser({
      avatarKey: "old-avatar-key",
    });

    const updatedUser = makeUser({
      _id: currentUser._id,
      avatarKey: "new-avatar-key",
    });

    const oldAvatarMedia = makeAvatarMediaAsset("old-avatar-key");

    const newAvatarMedia = makeAvatarMediaAsset("new-avatar-key");

    const session = mockMongooseSession();

    const deletionError = new Error("UploadThing deletion failed.");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.requireActiveAuthenticatedUser.mockResolvedValue(currentUser);

    mocks.updateUserProfileSafeParse.mockReturnValue({
      success: true,
      data: {
        avatarKey: "new-avatar-key",
      },
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(oldAvatarMedia);

    mocks.scheduleMediaAssetDeletion.mockResolvedValue({
      _id: oldAvatarMedia._id,
    });

    mocks.attachUploadedMediaAssetToEntity.mockResolvedValue(newAvatarMedia);

    mocks.updateUserProfileById.mockResolvedValue(updatedUser);

    mocks.processPendingMediaAssetDeletion.mockRejectedValue(deletionError);

    const result = await updateUserProfile(currentUser, {
      avatarKey: "new-avatar-key",
    });

    // The committed profile update must still be returned successfully.
    expect(result.id).toBe(updatedUser._id.toString());

    expect(result.avatar).toBe(newAvatarMedia.ufsUrl);

    expect(mocks.updateUserProfileById).toHaveBeenCalledTimes(1);

    expect(mocks.processPendingMediaAssetDeletion).toHaveBeenCalledWith(
      oldAvatarMedia._id
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not process the previous User avatar deletion.",
      expect.objectContaining({
        mediaAssetId: oldAvatarMedia._id.toString(),
        error: deletionError,
      })
    );

    expect(session.endSession).toHaveBeenCalledTimes(1);
  });
});

/* ==========================================================================
 * changeAccountStatus
 * ========================================================================== */

describe("changeAccountStatus", () => {
  it("changes another user's account status and resolves the avatar URL", async () => {
    const admin = makeUser({
      role: USER_ROLES.ADMIN,
    });

    const target = makeUser({
      accountStatus: ACCOUNT_STATUSES.ACTIVE,
    });

    const updatedTarget = makeUser({
      _id: target._id,
      avatarKey: "target-avatar-key",
      accountStatus: ACCOUNT_STATUSES.SUSPENDED,
    });

    const avatarMedia = makeAvatarMediaAsset("target-avatar-key");

    mocks.assertAdmin.mockResolvedValue(admin);

    mocks.updateAccountStatus.mockResolvedValue({
      ok: true,
      user: updatedTarget,
    });

    mocks.getAttachedUserAvatarMediaAsset.mockResolvedValue(avatarMedia);

    const result = await changeAccountStatus(
      admin,
      target._id.toString(),
      ACCOUNT_STATUSES.SUSPENDED
    );

    const [targetId, status] = mocks.updateAccountStatus.mock.calls[0];

    expect(targetId.equals(target._id)).toBe(true);

    expect(status).toBe(ACCOUNT_STATUSES.SUSPENDED);

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      updatedTarget._id,
      updatedTarget.avatarKey
    );

    expect(result.id).toBe(target._id.toString());

    expect(result.accountStatus).toBe(ACCOUNT_STATUSES.SUSPENDED);

    expect(result.avatar).toBe(avatarMedia.ufsUrl);

    expect(result).not.toHaveProperty("password");
    expect(result).not.toHaveProperty("sessionVersion");
    expect(result).not.toHaveProperty("avatarKey");
  });

  it("allows PENDING_VERIFICATION as a supported account status", async () => {
    const admin = makeUser({
      role: USER_ROLES.ADMIN,
    });

    const target = makeUser({
      accountStatus: ACCOUNT_STATUSES.PENDING_VERIFICATION,
      emailVerified: false,
    });

    mocks.assertAdmin.mockResolvedValue(admin);

    mocks.updateAccountStatus.mockResolvedValue({
      ok: true,
      user: target,
    });

    await changeAccountStatus(
      admin,
      target._id.toString(),
      ACCOUNT_STATUSES.PENDING_VERIFICATION
    );

    const [targetId, status] = mocks.updateAccountStatus.mock.calls[0];

    expect(targetId.equals(target._id)).toBe(true);

    expect(status).toBe(ACCOUNT_STATUSES.PENDING_VERIFICATION);

    expect(mocks.getAttachedUserAvatarMediaAsset).toHaveBeenCalledWith(
      target._id,
      target.avatarKey
    );
  });

  it("rejects an invalid target ID before calling the repository", async () => {
    await expectAppError(
      changeAccountStatus(makeUser(), "invalid-id", ACCOUNT_STATUSES.SUSPENDED),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.updateAccountStatus).not.toHaveBeenCalled();
  });

  it("rejects an unknown account status", async () => {
    await expectAppError(
      changeAccountStatus(makeUser(), objectId().toString(), "UNKNOWN_STATUS"),
      ERROR_CODES.INVALID_REQUEST,
      400
    );

    expect(mocks.updateAccountStatus).not.toHaveBeenCalled();
  });

  it("prevents an administrator from disabling their own account with uppercase ID", async () => {
    const admin = makeUser({
      role: USER_ROLES.ADMIN,
    });

    mocks.assertAdmin.mockResolvedValue(admin);

    await expectAppError(
      changeAccountStatus(
        admin,
        admin._id.toString().toUpperCase(),
        ACCOUNT_STATUSES.SUSPENDED
      ),
      ERROR_CODES.FORBIDDEN,
      403
    );

    expect(mocks.updateAccountStatus).not.toHaveBeenCalled();
  });

  it("does not update an account when assertAdmin rejects access", async () => {
    const currentUser = {
      _id: objectId(),
    };

    mocks.assertAdmin.mockRejectedValue(
      new AppError(ERROR_CODES.FORBIDDEN, "Forbidden", {
        statusCode: 403,
      })
    );

    await expectAppError(
      changeAccountStatus(
        currentUser,
        objectId().toString(),
        ACCOUNT_STATUSES.SUSPENDED
      ),
      ERROR_CODES.FORBIDDEN,
      403
    );

    expect(mocks.updateAccountStatus).not.toHaveBeenCalled();
  });
});

/* ==========================================================================
 * Repository mutation failure mapping
 * ========================================================================== */

/*
 * Repository failures during account status changes are mapped to
 * service-level AppErrors with the expected public error codes and
 * HTTP status codes.
 */
const mutationFailureCases = [
  {
    description: "USER_NOT_FOUND maps to 404",
    reason: ERROR_CODES.USER_NOT_FOUND,
    expectedCode: ERROR_CODES.USER_NOT_FOUND,
    statusCode: 404,
    accountStatus: ACCOUNT_STATUSES.DEACTIVATED,
  },
  {
    description: "EMAIL_NOT_VERIFIED maps to 409",
    reason: ERROR_CODES.EMAIL_NOT_VERIFIED,
    expectedCode: ERROR_CODES.EMAIL_NOT_VERIFIED,
    statusCode: 409,
    accountStatus: ACCOUNT_STATUSES.ACTIVE,
  },
  {
    description: "SESSION_VERSION_LIMIT_REACHED maps to 409",
    reason: ERROR_CODES.SESSION_VERSION_LIMIT_REACHED,
    expectedCode: ERROR_CODES.SESSION_VERSION_LIMIT_REACHED,
    statusCode: 409,
    accountStatus: ACCOUNT_STATUSES.DEACTIVATED,
  },
  {
    description: "USER_LIFECYCLE_CONFLICT maps to 409",
    reason: ERROR_CODES.USER_LIFECYCLE_CONFLICT,
    expectedCode: ERROR_CODES.USER_LIFECYCLE_CONFLICT,
    statusCode: 409,
    accountStatus: ACCOUNT_STATUSES.DEACTIVATED,
  },
  {
    description: "an unknown repository reason maps to 500",
    reason: "UNEXPECTED_REPOSITORY_FAILURE",
    expectedCode: ERROR_CODES.INTERNAL_SERVER_ERROR,
    statusCode: 500,
    accountStatus: ACCOUNT_STATUSES.DEACTIVATED,
  },
  {
    description: "USER_ALREADY_DELETED maps to 409",
    reason: ERROR_CODES.USER_ALREADY_DELETED,
    expectedCode: ERROR_CODES.USER_ALREADY_DELETED,
    statusCode: 409,
    accountStatus: ACCOUNT_STATUSES.DEACTIVATED,
  },
];

describe("repository mutation failure mapping", () => {
  it.each(mutationFailureCases)(
    "$description",
    async ({ reason, expectedCode, statusCode, accountStatus }) => {
      mocks.updateAccountStatus.mockResolvedValue({
        ok: false,
        reason,
      });

      await expectAppError(
        changeAccountStatus(makeUser(), objectId().toString(), accountStatus),
        expectedCode,
        statusCode
      );

      expect(mocks.getAttachedUserAvatarMediaAsset).not.toHaveBeenCalled();
    }
  );
});
