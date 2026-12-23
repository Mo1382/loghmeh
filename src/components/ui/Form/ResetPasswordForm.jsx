"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";

import { resetPasswordAction } from "@/app/actions/auth/reset-password";
import { resetPasswordSchema } from "@/validations/auth.validation";

import AuthSubmitButton from "@/components/ui/Buttons/AuthSubmitButton";
import BackBtn from "@/components/ui/Buttons/BackBtn";
import FormErrorMessage from "@/components/ui/Auth/FormErrorMessage";
import AuthFormGroup from "./AuthFormGroup";

import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";
import { getFirstErrorMessage } from "@/utils/get-first-error-message";
import { getServerActionErrorMessage } from "@/utils/get-server-action-error-message";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const FORM_FIELDS = ["newPassword", "confirmPassword"];

const DEFAULT_SUBMIT_ERROR_MESSAGE =
  "بازیابی رمز عبور با مشکل مواجه شد. لطفاً دوباره تلاش کنید.";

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
    response.data === null &&
    response.message === null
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
 * ResetPasswordForm
 * ============================================================================
 */

export default function ResetPasswordForm() {
  const router = useRouter();

  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetPasswordSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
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
    formData.set("newPassword", values.newPassword);
    formData.set("confirmPassword", values.confirmPassword);

    let response;

    // Keep the network-error boundary limited to the Server Action call.
    try {
      response = await resetPasswordAction(formData);
    } catch {
      setError("root.server", {
        type: "server",
        message: NETWORK_ERROR_MESSAGE,
      });
      return;
    }

    if (isValidActionSuccessResponse(response)) {
      router.replace("/reset-password/success");
      return;
    }

    if (isValidActionErrorResponse(response)) {
      handleSubmitError(response.error);
      return;
    }

    setError("root.server", {
      type: "server",
      message: INVALID_ACTION_RESPONSE_MESSAGE,
    });
  }

  const newPasswordRegistration = register("newPassword", {
    onChange: handleFieldChange,
  });

  const confirmPasswordRegistration = register("confirmPassword", {
    onChange: handleFieldChange,
  });

  /*
   * ========================================================================
   * Render
   * ========================================================================
   */

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      aria-labelledby="reset-password-heading"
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
          inputId="reset-password-new-password"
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
          inputId="reset-password-confirm-password"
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
          loadingLabel="در حال ثبت رمز عبور جدید..."
          isLoading={isSubmitting}
        />

        <BackBtn onClick={() => router.back()} disabled={isSubmitting} />
      </div>
    </form>
  );
}
