import { z } from "zod";

import {
  INSTAGRAM_PATTERN,
  TELEGRAM_PATTERN,
  USERNAME_PATTERN,
  X_PATTERN,
} from "@/constants/regex";

import { normalizeUsername } from "@/lib/normalization/normalizeUsername";

import { MEDIA_LIMITS } from "@/constants/media";

export const usernameSchema = z
  .string()
  .trim()
  .transform(normalizeUsername)
  .pipe(
    z
      .string()
      .min(3, "نام کاربری باید حداقل ۳ کاراکتر باشد.")
      .max(30, "نام کاربری نباید بیشتر از ۳۰ کاراکتر باشد.")
      .regex(
        USERNAME_PATTERN,
        "نام کاربری فقط می‌تواند شامل حروف انگلیسی، حروف فارسی، اعداد، زیرخط (_) و خط تیره (-) باشد."
      )
  );

const bioSchema = z
  .string()
  .trim()
  .max(300, "معرفی‌نامه نباید بیشتر از ۳۰۰ کاراکتر باشد.");

const avatarKeySchema = z
  .string()
  .trim()
  .min(1, "شناسه تصویر پروفایل نامعتبر است.")
  .max(MEDIA_LIMITS.MAX_FILE_KEY_LENGTH)
  .nullable()
  .optional();

/**
 * Social link validation.
 */
const instagramUrlSchema = z
  .string()
  .trim()
  .pipe(z.url("پیوند اینستاگرام باید یک نشانی معتبر باشد."))
  .refine(
    (value) => INSTAGRAM_PATTERN.test(value),
    "نشانی اینستاگرام نامعتبر است."
  );

const telegramUrlSchema = z
  .string()
  .trim()
  .pipe(z.url("پیوند تلگرام باید یک نشانی معتبر باشد."))
  .refine((value) => TELEGRAM_PATTERN.test(value), "نشانی تلگرام نامعتبر است.");

const xUrlSchema = z
  .string()
  .trim()
  .pipe(z.url("پیوند X باید یک نشانی معتبر باشد."))
  .refine((value) => X_PATTERN.test(value), "نشانی X نامعتبر است.");

const optionalInstagramUrlSchema = instagramUrlSchema.nullable().optional();

const optionalTelegramUrlSchema = telegramUrlSchema.nullable().optional();

const optionalXUrlSchema = xUrlSchema.nullable().optional();

const socialLinksSchema = z
  .object({
    instagram: optionalInstagramUrlSchema,
    telegram: optionalTelegramUrlSchema,
    x: optionalXUrlSchema,
  })
  .strict()
  .superRefine((socialLinks, ctx) => {
    for (const field of Object.keys(socialLinks)) {
      if (socialLinks[field] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: "مقدار پیوند اجتماعی نمی‌تواند undefined باشد.",
        });
      }
    }
  })
  .optional();

export const updateUserProfileSchema = z
  .object({
    avatarKey: avatarKeySchema,
    bio: bioSchema.optional(),
    socialLinks: socialLinksSchema,
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasSocialLinkUpdates =
      data.socialLinks !== undefined &&
      data.socialLinks !== null &&
      typeof data.socialLinks === "object" &&
      !Array.isArray(data.socialLinks) &&
      Object.keys(data.socialLinks).length > 0;

    const hasEffectiveUpdate =
      data.avatarKey !== undefined ||
      data.bio !== undefined ||
      hasSocialLinkUpdates;

    if (!hasEffectiveUpdate) {
      ctx.addIssue({
        code: "custom",
        message: "حداقل یکی از فیلدهای پروفایل باید ارسال شود.",
      });
    }

    for (const field of ["avatarKey", "bio", "socialLinks"]) {
      if (Object.hasOwn(data, field) && data[field] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message:
            field === "socialLinks"
              ? "پیوندهای اجتماعی ارسال‌شده نامعتبر هستند."
              : "مقدار فیلد ارسالی نمی‌تواند undefined باشد.",
        });
      }
    }
  });
