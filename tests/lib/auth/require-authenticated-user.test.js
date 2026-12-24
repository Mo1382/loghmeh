import { beforeEach, describe, expect, it, vi } from "vitest";

// ============================================================================
// Mocks
// ============================================================================

const mocks = vi.hoisted(() => ({
  connectDB: vi.fn(),
  getCurrentUser: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/lib/auth/session-resolver", () => ({
  getCurrentUser: mocks.getCurrentUser,
}));

import { requireAuthenticatedUser } from "@/lib/auth/require-authenticated-user";

// ============================================================================
// Test Constants
// ============================================================================

const REDIRECT_ERROR = new Error("NEXT_REDIRECT");

const CURRENT_USER = {
  _id: "507f1f77bcf86cd799439011",
  username: "test-user",
};

// ============================================================================
// Test Setup
// ============================================================================

beforeEach(() => {
  vi.resetAllMocks();

  mocks.connectDB.mockResolvedValue(undefined);
  mocks.getCurrentUser.mockResolvedValue(CURRENT_USER);

  // Simulate the behavior of Next.js redirect(), which throws an error.
  mocks.redirect.mockImplementation(() => {
    throw REDIRECT_ERROR;
  });
});

// ============================================================================
// requireAuthenticatedUser()
// ============================================================================

describe("requireAuthenticatedUser()", () => {
  // ==========================================================================
  // Authenticated User
  // ==========================================================================

  it("returns the authenticated User after connecting to the database", async () => {
    const result = await requireAuthenticatedUser();

    expect(result).toBe(CURRENT_USER);

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.getCurrentUser).toHaveBeenCalledOnce();

    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("waits for the database connection before resolving the current User", async () => {
    let resolveConnection;

    const connectionPromise = new Promise((resolve) => {
      resolveConnection = resolve;
    });

    mocks.connectDB.mockReturnValueOnce(connectionPromise);

    const resultPromise = requireAuthenticatedUser();

    expect(mocks.connectDB).toHaveBeenCalledOnce();

    // User resolution must not start while the database connection is pending.
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();

    resolveConnection();

    await expect(resultPromise).resolves.toBe(CURRENT_USER);

    expect(mocks.getCurrentUser).toHaveBeenCalledOnce();
  });

  // ==========================================================================
  // Unauthenticated User
  // ==========================================================================

  it("redirects unauthenticated Users to the login page", async () => {
    mocks.getCurrentUser.mockResolvedValueOnce(null);

    await expect(requireAuthenticatedUser()).rejects.toBe(REDIRECT_ERROR);

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.getCurrentUser).toHaveBeenCalledOnce();

    expect(mocks.redirect).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith("/login");

    // Authentication must be checked before redirecting.
    expect(mocks.getCurrentUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.redirect.mock.invocationCallOrder[0]
    );
  });

  // ==========================================================================
  // Database Connection Error
  // ==========================================================================

  it("propagates database connection errors", async () => {
    const databaseError = new Error("Database connection failed");

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    await expect(requireAuthenticatedUser()).rejects.toBe(databaseError);

    expect(mocks.connectDB).toHaveBeenCalledOnce();

    // User resolution must not start if the database connection fails.
    expect(mocks.getCurrentUser).not.toHaveBeenCalled();

    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  // ==========================================================================
  // Session Resolution Error
  // ==========================================================================

  it("propagates errors from the current User resolver", async () => {
    const resolverError = new Error("Session resolution failed");

    mocks.getCurrentUser.mockRejectedValueOnce(resolverError);

    await expect(requireAuthenticatedUser()).rejects.toBe(resolverError);

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.getCurrentUser).toHaveBeenCalledOnce();

    // Infrastructure errors must not be treated as unauthenticated requests.
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
