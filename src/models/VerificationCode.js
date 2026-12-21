import mongoose from "mongoose";

import { VERIFICATION_CODE_PURPOSES } from "@/constants/enums";
import { isValidEmail } from "@/lib/validation/isValidEmail";

import { GENERATION_ID_REGEX } from "@/lib/validation/generation-id";

/*
 * ============================================================================
 * Verification Code Schema
 * ============================================================================
 *
 * Stores verification and password reset codes.
 * Only the hashed code is persisted.
 */
const verificationCodeSchema = new mongoose.Schema(
  {
    /*
     * Email is normalized and validated consistently with User.email.
     */
    email: {
      type: String,
      required: [true, "آدرس ایمیل الزامی است."],
      lowercase: true,
      trim: true,
      maxlength: [254, "آدرس ایمیل نباید بیشتر از ۲۵۴ نویسه باشد."],
      validate: {
        validator: isValidEmail,
        message: "لطفاً یک آدرس ایمیل معتبر وارد کنید.",
      },
    },

    /*
     * Excluded from normal queries; explicitly select when needed.
     */
    codeHash: {
      type: String,
      required: true,
      select: false,
    },

    /*
     * Identifies the authentication flow.
     */
    purpose: {
      type: String,
      enum: Object.values(VERIFICATION_CODE_PURPOSES),
      required: true,
    },

    userSessionVersion: {
      type: Number,
      min: 0,

      required: function () {
        return this.purpose === VERIFICATION_CODE_PURPOSES.PASSWORD_RESET;
      },

      validate: {
        validator: Number.isSafeInteger,
        message: "userSessionVersion must be a non-negative safe integer.",
      },
    },

    generationId: {
      type: String,
      required: true,
      match: GENERATION_ID_REGEX,
    },

    /*
     * Determines when the code expires.
     */
    expiresAt: {
      type: Date,
      required: true,
    },

    purgeAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

/*
 * ============================================================================
 * Indexes
 * ============================================================================
 */

/* Allows only one code per email and purpose. */
verificationCodeSchema.index({ email: 1, purpose: 1 }, { unique: true });

/*
 * Automatically removes documents after their retention period ends.
 * Code validity is determined by expiresAt, not purgeAt.
 */
verificationCodeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

/*
 * ============================================================================
 * Model
 * ============================================================================
 *
 * Reuse the compiled model in environments where modules may be reloaded.
 */
const VerificationCode =
  mongoose.models.VerificationCode ||
  mongoose.model("VerificationCode", verificationCodeSchema);

export default VerificationCode;
