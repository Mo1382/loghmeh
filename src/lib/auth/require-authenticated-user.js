import "server-only";

import { redirect } from "next/navigation";

import { connectDB } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session-resolver";

/**
 * Require an authenticated User for a protected Server Component.
 *
 * Connects to MongoDB, resolves the current browser Session,
 * and redirects unauthenticated requests to the login page.
 *
 * Database and Session infrastructure errors are intentionally
 * propagated to the caller.
 */
export async function requireAuthenticatedUser() {
  await connectDB();

  const currentUser = await getCurrentUser();

  if (!currentUser) {
    redirect("/login");
  }

  return currentUser;
}
