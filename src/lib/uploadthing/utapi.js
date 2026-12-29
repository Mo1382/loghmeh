import { UTApi } from "uploadthing/server";

/**
 * Server-side UploadThing API client.
 *
 * UploadThing SDK v7 reads UPLOADTHING_TOKEN from the environment by default.
 */
export const utapi = new UTApi();
