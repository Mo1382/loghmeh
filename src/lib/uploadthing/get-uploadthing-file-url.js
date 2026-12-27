/**
 * Build the public CDN URL for an UploadThing file.
 */
export function getUploadThingFileUrl(fileKey) {
  if (typeof fileKey !== "string" || !fileKey.trim()) {
    return null;
  }

  const appId = process.env.UPLOADTHING_APP_ID;

  if (!appId) {
    throw new Error("UPLOADTHING_APP_ID is not configured.");
  }

  return `https://${appId}.ufs.sh/f/${encodeURIComponent(fileKey)}`;
}
