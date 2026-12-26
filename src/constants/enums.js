export const INGREDIENT_UNITS = [
  "به مقدار کافی",
  "عدد",
  "گرم",
  "کیلوگرم",
  "میلی‌گرم",
  "میلی‌لیتر",
  "لیتر",
  "قاشق غذاخوری",
  "قاشق چای‌خوری",
  "پیمانه",
  "لیوان",
  "فنجان",
  "حبه",
  "پر",
  "برش",
];

export const CURSOR_VERSION = 1;

export const DIFFICULTIES = ["آسان", "متوسط", "سخت"];

// Account identity and access
export const ACCOUNT_STATUSES = Object.freeze({
  PENDING_VERIFICATION: "PENDING_VERIFICATION",
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
  DEACTIVATED: "DEACTIVATED",
});

export const USER_ROLES = Object.freeze({ USER: "USER", ADMIN: "ADMIN" });

export const USER_TITLES = Object.freeze({
  USER: "USER",
  COOK: "COOK",
  HEAD_CHEF: "HEAD_CHEF",
  BARISTA: "BARISTA",
  FOOD_BLOGGER: "FOOD_BLOGGER",
});

// Authentication and verification
export const VERIFICATION_CODE_PURPOSES = Object.freeze({
  EMAIL_VERIFICATION: "EMAIL_VERIFICATION",
  PASSWORD_RESET: "PASSWORD_RESET",
});

// Community interactions
export const REACTION_TYPES = Object.freeze({
  LIKE: "LIKE",
  DISLIKE: "DISLIKE",
});

export const NOTIFICATION_TYPES = Object.freeze({
  RECIPE_RATED: "RECIPE_RATED",
  RECIPE_COMMENTED: "RECIPE_COMMENTED",
  COMMENT_REPLIED: "COMMENT_REPLIED",
  COMMENT_LIKED: "COMMENT_LIKED",
  COMMENT_DISLIKED: "COMMENT_DISLIKED",
  ANNOUNCEMENT: "ANNOUNCEMENT",
  SUPPORT_REPLIED: "SUPPORT_REPLIED",
});

// Support
export const TICKET_STATUSES = Object.freeze({
  OPEN: "OPEN",
  IN_PROGRESS: "IN_PROGRESS",
  RESOLVED: "RESOLVED",
  CLOSED: "CLOSED",
});

export const MAX_COMMENT_REPLIES = 50;

export const RECIPE_LIMITS = Object.freeze({
  MAX_INGREDIENTS: 100,
  MAX_STEPS: 100,
  MAX_INGREDIENT_NAME_LENGTH: 100,
  MAX_STEP_TITLE_LENGTH: 100,
  MAX_STEP_DESCRIPTION_LENGTH: 2000,
  MAX_SLUG_LENGTH: 128,
});

export const CURSOR_RESOURCES = Object.freeze({
  USERS: "USERS",
  RECIPES: "RECIPES",
  FOLLOWS: "FOLLOWS",
  COMMENTS: "COMMENTS",
  BOOKMARKS: "BOOKMARKS",
  NOTIFICATIONS: "NOTIFICATIONS",
  SUPPORT_TICKETS: "SUPPORT_TICKETS",
});

// List sorting and aggregate-statistic keys
export const RECIPE_SORTS = Object.freeze({
  NEWEST: "NEWEST",
  OLDEST: "OLDEST",
  MOST_VIEWED: "MOST_VIEWED",
  HIGHEST_RATED: "HIGHEST_RATED",
});

export const USER_SORTS = Object.freeze({
  HIGHEST_RATED: "HIGHEST_RATED",
  MOST_VIEWED: "MOST_VIEWED",
  NEWEST: "NEWEST",
  OLDEST: "OLDEST",
});

export const RECIPE_STATS = Object.freeze({
  VIEW_COUNT: "stats.viewCount",
  RATING_COUNT: "stats.ratingCount",
  COMMENT_COUNT: "stats.commentCount",
});

export const USER_STATS = Object.freeze({
  RECIPE_COUNT: "recipeCount",
  TOTAL_RECIPE_VIEWS: "totalRecipeViews",
  RATING_COUNT: "ratingCount",
  RATING_SUM: "ratingSum",
});

export const COMMENT_STATS = Object.freeze({
  LIKE_COUNT: "likeCount",
  DISLIKE_COUNT: "dislikeCount",
});

export const FOLLOW_LIST_TYPES = Object.freeze({
  FOLLOWING: "FOLLOWING",
  FOLLOWERS: "FOLLOWERS",
});

export const CATEGORY_LIMITS = Object.freeze({
  MAX_SLUG_LENGTH: 64,
});
