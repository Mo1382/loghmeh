export const MEDIA_PURPOSES = Object.freeze({
  USER_AVATAR: "USER_AVATAR",
  RECIPE_IMAGE: "RECIPE_IMAGE",
  CATEGORY_ICON: "CATEGORY_ICON",
});

export const MEDIA_STATUSES = Object.freeze({
  UPLOADED: "UPLOADED",
  ATTACHED: "ATTACHED",
  DELETE_PENDING: "DELETE_PENDING",
  DELETED: "DELETED",
});

export const MEDIA_ENTITY_TYPES = Object.freeze({
  USER: "USER",
  RECIPE: "RECIPE",
  CATEGORY: "CATEGORY",
});

export const MEDIA_MIME_TYPES = Object.freeze([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

export const MEDIA_LIMITS = Object.freeze({
  MAX_FILE_KEY_LENGTH: 255,
  MAX_FILE_SIZE_BYTES: 5 * 1024 * 1024,
});
