"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";

import { changePasswordAction } from "@/app/actions/auth/change-password";
import { changePasswordSchema } from "@/validations/auth.validation";

import AuthSubmitButton from "@/components/ui/Buttons/AuthSubmitButton";
import BackBtn from "@/components/ui/Buttons/BackBtn";
import FormErrorMessage from "@/components/ui/Auth/FormErrorMessage";
import PasswordSuccessCard from "@/components/ui/Feedback/PasswordSuccessCard";

import AuthFormGroup from "./AuthFormGroup";

import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";
import { getFirstErrorMessage } from "@/utils/get-first-error-message";
import { getServerActionErrorMessage } from "@/utils/get-server-action-error-message";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const FORM_FIELDS = ["currentPassword", "newPassword", "confirmPassword"];

const DEFAULT_SUBMIT_ERROR_MESSAGE =
  "تغییر رمز عبور با مشکل مواجه شد. لطفاً دوباره تلاش کنید.";

const NETWORK_ERROR_MESSAGE =
  "ارتباط با سرور برقرار نشد. لطفاً دوباره تلاش کنید.";

const INVALID_ACTION_RESPONSE_MESSAGE =
  "پاسخ دریافتی از سرور معتبر نیست. لطفاً دوباره تلاش کنید.";

/*
 * ============================================================================
 * Action Response Validation
 * ============================================================================
 */

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidActionSuccessResponse(response) {
  return (
    isRecord(response) &&
    response.success === true &&
    isRecord(response.data) &&
    typeof response.data.sessionReissued === "boolean" &&
    typeof response.message === "string" &&
    response.message.trim().length > 0
  );
}

function isValidActionErrorResponse(response) {
  if (!isRecord(response) || response.success !== false) {
    return false;
  }

  const { error } = response;

  return (
    isRecord(error) &&
    typeof error.code === "string" &&
    error.code.trim().length > 0 &&
    typeof error.message === "string" &&
    error.message.trim().length > 0 &&
    isRecord(error.fieldErrors) &&
    Array.isArray(error.formErrors)
  );
}

/*
 * ============================================================================
 * ChangePasswordForm
 * ============================================================================
 */

export default function ChangePasswordForm() {
  const router = useRouter();

  const [sessionReissueFailed, setSessionReissueFailed] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(changePasswordSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  /*
   * --------------------------------------------------------------------------
   * Error Handling
   * --------------------------------------------------------------------------
   */

  function handleFieldChange() {
    clearNonPersistentRootError({
      getFieldState,
      clearErrors,
    });
  }

  function handleSubmitError(serverError) {
    const serverFieldErrors = isRecord(serverError.fieldErrors)
      ? serverError.fieldErrors
      : {};

    let hasFieldErrors = false;

    for (const field of FORM_FIELDS) {
      const message = getFirstErrorMessage(serverFieldErrors[field]);

      if (message) {
        setError(field, {
          type: "server",
          message,
        });

        hasFieldErrors = true;
      }
    }

    if (!hasFieldErrors) {
      setError("root.server", {
        type: serverError.code ?? "server",
        message: getServerActionErrorMessage(
          serverError,
          DEFAULT_SUBMIT_ERROR_MESSAGE
        ),
      });
    }
  }

  /*
   * --------------------------------------------------------------------------
   * Form Submission
   * --------------------------------------------------------------------------
   */

  async function onSubmit(values) {
    clearErrors([...FORM_FIELDS, "root.server"]);

    const formData = new FormData();

    formData.set("currentPassword", values.currentPassword);
    formData.set("newPassword", values.newPassword);
    formData.set("confirmPassword", values.confirmPassword);

    let response;

    // Keep the network-error boundary limited to the Server Action call.
    try {
      response = await changePasswordAction(formData);
    } catch {
      setError("root.server", {
        type: "server",
        message: NETWORK_ERROR_MESSAGE,
      });

      return;
    }

    // Validate and handle a successful password change.
    if (isValidActionSuccessResponse(response)) {
      if (response.data.sessionReissued) {
        router.replace("/profile/change-password/success");
      } else {
        // The password changed, but the current browser needs to log in again.
        setSessionReissueFailed(true);
      }

      return;
    }

    // Handle a valid Server Action error response.
    if (isValidActionErrorResponse(response)) {
      handleSubmitError(response.error);
      return;
    }

    // Reject malformed or unsupported Action responses.
    setError("root.server", {
      type: "server",
      message: INVALID_ACTION_RESPONSE_MESSAGE,
    });
  }

  /*
   * --------------------------------------------------------------------------
   * Field Registration
   * --------------------------------------------------------------------------
   */

  const currentPasswordRegistration = register("currentPassword", {
    onChange: handleFieldChange,
  });

  const newPasswordRegistration = register("newPassword", {
    onChange: handleFieldChange,
  });

  const confirmPasswordRegistration = register("confirmPassword", {
    onChange: handleFieldChange,
  });

  /*
   * ==========================================================================
   * Render
   * ==========================================================================
   */

  // Show the login prompt when password change succeeds but Session reissue fails.
  if (sessionReissueFailed) {
    return (
      <PasswordSuccessCard
        title="رمز عبور شما با موفقیت تغییر کرد."
        description="ورود مجدد خودکار انجام نشد. لطفاً با رمز عبور جدیدتان وارد حساب کاربری شوید."
        actionHref="/login"
        actionLabel="ورود"
      />
    );
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      aria-labelledby="change-password-heading"
      className="
        mt-[22px] flex h-auto w-full shrink-0 flex-col
        rounded-[16px] border border-neutral-4
        bg-neutral-1 px-[15px] pb-[22px] pt-[23px]
        shadow-card

        md:mt-[27px] md:rounded-[24px]
        md:px-[31px] md:pb-[28px] md:pt-[35px]

        lg:mt-32 lg:max-w-[638px]
        lg:px-[37px] lg:pb-[37px] lg:pt-[37px]
      "
    >
      {/* Password Fields */}
      <div
        className="
          flex w-full shrink-0 flex-col
          gap-y-20
          md:gap-y-24
          lg:gap-y-22
        "
      >
        <AuthFormGroup
          inputId="change-password-current-password"
          label="رمز عبور فعلی"
          placeholder="رمز عبور فعلی خود را وارد نمایید"
          registration={currentPasswordRegistration}
          type="password"
          dir="ltr"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          errorMsg={errors.currentPassword?.message}
          disabled={isSubmitting}
        />

        <AuthFormGroup
          inputId="change-password-new-password"
          label="رمز عبور جدید"
          placeholder="رمز عبور جدید خود را وارد نمایید"
          registration={newPasswordRegistration}
          type="password"
          dir="ltr"
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          errorMsg={errors.newPassword?.message}
          disabled={isSubmitting}
        />

        <AuthFormGroup
          inputId="change-password-confirm-password"
          label="تکرار رمز عبور"
          placeholder="رمز عبور جدید خود را مجدداً وارد نمایید"
          registration={confirmPasswordRegistration}
          type="password"
          dir="ltr"
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          errorMsg={errors.confirmPassword?.message}
          disabled={isSubmitting}
        />
      </div>

      {/* General Server Error */}
      {errors.root?.server?.message ? (
        <div className="mt-12 w-full shrink-0">
          <FormErrorMessage message={errors.root.server.message} />
        </div>
      ) : null}

      {/* Form Actions */}
      <div
        dir="rtl"
        className="
          mt-[62px] flex w-full shrink-0
          items-center justify-between
          md:mt-[72px]
          lg:mt-[56px]
        "
      >
        <AuthSubmitButton
          label="تأیید"
          loadingLabel="در حال تغییر رمز عبور..."
          isLoading={isSubmitting}
        />

        <BackBtn onClick={() => router.back()} disabled={isSubmitting} />
      </div>
    </form>
  );
}
