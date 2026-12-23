"use client";

import { useState } from "react";

import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";

import { verificationCodeSchema } from "@/validations/auth.validation";

import FormErrorMessage from "@/components/ui/Auth/FormErrorMessage";
import AuthSubmitButton from "@/components/ui/Buttons/AuthSubmitButton";

import ResendCode from "./ResendCode";
import VerificationCodeInput from "./VerificationCodeInput";
import BackBtn from "@/components/ui/Buttons/BackBtn";

import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";
import { getFirstErrorMessage } from "@/utils/get-first-error-message";

import { getServerActionErrorMessage } from "@/utils/get-server-action-error-message";

import { useRouter } from "next/navigation";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const DEFAULT_SUBMIT_ERROR_MESSAGE =
  "تأیید کد با مشکل مواجه شد. لطفاً دوباره تلاش کنید.";

const DEFAULT_RESEND_ERROR_MESSAGE =
  "ارسال مجدد کد با مشکل مواجه شد. لطفاً دوباره تلاش کنید.";

const NETWORK_ERROR_MESSAGE =
  "ارتباط با سرور برقرار نشد. لطفاً دوباره تلاش کنید.";

const INVALID_ACTION_RESPONSE_MESSAGE =
  "پاسخ دریافتی از سرور معتبر نیست. لطفاً دوباره تلاش کنید.";

const FORM_FIELDS = ["code"];

/*
 * ============================================================================
 * Helpers
 * ============================================================================
 */

function isValidResendSuccessResponse(response, maxCooldownSeconds) {
  const cooldownSeconds = response?.data?.cooldownSeconds;

  return (
    response !== null &&
    typeof response === "object" &&
    !Array.isArray(response) &&
    response.success === true &&
    response.data !== null &&
    typeof response.data === "object" &&
    !Array.isArray(response.data) &&
    Number.isSafeInteger(cooldownSeconds) &&
    cooldownSeconds >= 0 &&
    Number.isSafeInteger(maxCooldownSeconds) &&
    cooldownSeconds <= maxCooldownSeconds &&
    typeof response.message === "string" &&
    response.message.trim().length > 0
  );
}
function isValidActionErrorResponse(response) {
  const error = response?.error;

  return (
    response?.success === false &&
    error !== null &&
    typeof error === "object" &&
    !Array.isArray(error) &&
    typeof error.code === "string" &&
    error.code.trim().length > 0 &&
    typeof error.message === "string" &&
    error.message.trim().length > 0 &&
    error.fieldErrors !== null &&
    typeof error.fieldErrors === "object" &&
    !Array.isArray(error.fieldErrors) &&
    Array.isArray(error.formErrors)
  );
}

function isValidVerificationSuccessResponse(response) {
  return (
    response !== null &&
    typeof response === "object" &&
    !Array.isArray(response) &&
    response.success === true &&
    response.data === null &&
    response.message === null
  );
}

/*
 * ============================================================================
 * VerificationCodeForm
 * ============================================================================
 */

export default function VerificationCodeForm({
  email,
  submitAction,
  resendAction,
  successPath,
  backPath,
  successNavigation = "replace",
  submitLabel = "تأیید",
  submitLoadingLabel = "در حال بررسی...",
  ariaLabelledBy,
  resendCooldownSeconds,
  initialResendCooldownSeconds,
  autoFocus = true,
}) {
  const [isResending, setIsResending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");

  const router = useRouter();
  const [resendError, setResendError] = useState("");

  const {
    control,
    handleSubmit,
    setError,
    clearErrors,
    getFieldState,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(verificationCodeSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      code: "",
    },
  });

  /*
   * --------------------------------------------------------------------------
   * Error Handling
   * --------------------------------------------------------------------------
   */

  function handleCodeChange() {
    setResendMessage("");
    setResendError("");

    clearNonPersistentRootError({
      getFieldState,
      clearErrors,
    });
  }

  function handleSubmitError(serverError) {
    const serverFieldErrors =
      serverError.fieldErrors &&
      typeof serverError.fieldErrors === "object" &&
      !Array.isArray(serverError.fieldErrors)
        ? serverError.fieldErrors
        : {};

    let hasFieldErrors = false;

    // Map server-side code errors to React Hook Form.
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

    // Display general errors when no field error is available.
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

  function handleResendError(error, reason) {
    setResendMessage("");

    if (reason === "action-error") {
      setResendError(
        getServerActionErrorMessage(error, DEFAULT_RESEND_ERROR_MESSAGE)
      );
      return;
    }

    if (reason === "network") {
      setResendError(NETWORK_ERROR_MESSAGE);
      return;
    }

    setResendError(INVALID_ACTION_RESPONSE_MESSAGE);
  }

  /*
   * --------------------------------------------------------------------------
   * Form Submission
   * --------------------------------------------------------------------------
   */

  async function onSubmit(values) {
    // Clear previous errors and resend feedback.
    clearErrors([...FORM_FIELDS, "root.server"]);
    setResendMessage("");
    setResendError("");

    const formData = new FormData();

    formData.set("email", email);
    formData.set("code", values.code);

    try {
      const response = await submitAction(formData);

      if (isValidVerificationSuccessResponse(response)) {
        if (successNavigation === "push") {
          router.push(successPath);
        } else {
          router.replace(successPath);
        }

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
    } catch {
      setError("root.server", {
        type: "server",
        message: NETWORK_ERROR_MESSAGE,
      });
    }
  }

  /*
   * --------------------------------------------------------------------------
   * Resend Verification Code
   * --------------------------------------------------------------------------
   */

  async function handleResend() {
    clearErrors("root.server");
    setResendError("");
    setResendMessage("");

    setIsResending(true);

    const formData = new FormData();

    formData.set("email", email);

    try {
      const response = await resendAction(formData);

      // A valid resend request has been accepted.
      if (isValidResendSuccessResponse(response, resendCooldownSeconds)) {
        resetField("code");
        setResendMessage(response.message);

        return {
          status: "success",
          cooldownSeconds: response.data.cooldownSeconds,
        };
      }

      // Preserve a valid Server Action error.
      if (isValidActionErrorResponse(response)) {
        return {
          status: "action-error",
          error: response.error,
        };
      }

      // Reject malformed or unexpected Action responses.
      return {
        status: "invalid-response",
      };
    } finally {
      setIsResending(false);
    }
  }
  /*
   * --------------------------------------------------------------------------
   * Render
   * --------------------------------------------------------------------------
   */

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      aria-labelledby={ariaLabelledBy}
      aria-label={ariaLabelledBy ? undefined : "فرم تأیید کد"}
      className="
  mt-[40px] flex w-full flex-col
  md:mt-[46px]
  lg:mt-[32px]
"
    >
      {/* Verification Code Input */}

      <Controller
        control={control}
        name="code"
        render={({ field, fieldState }) => (
          <VerificationCodeInput
            id="verification-code"
            name={field.name}
            value={field.value}
            onChange={(value) => {
              field.onChange(value);
              handleCodeChange();
            }}
            onBlur={field.onBlur}
            error={fieldState.error?.message}
            disabled={isSubmitting || isResending}
            autoFocus={autoFocus}
          />
        )}
      />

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
    mt-[70px] grid w-full shrink-0
    grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]
    items-center
    md:mt-[76px]
    lg:mt-[74px]
  "
      >
        {/* Submit Button */}

        <div className="justify-self-start">
          <AuthSubmitButton
            label={submitLabel}
            loadingLabel={submitLoadingLabel}
            isLoading={isSubmitting}
            disabled={isResending}
          />
        </div>

        {/* Resend Code and Countdown */}

        <div className="justify-self-center">
          <ResendCode
            onResend={isSubmitting ? undefined : handleResend}
            onError={handleResendError}
            cooldownSeconds={resendCooldownSeconds}
            initialCooldownSeconds={initialResendCooldownSeconds}
          />
        </div>

        {/* Back Button */}

        <div className="justify-self-end">
          <BackBtn
            onClick={() => router.replace(backPath)}
            disabled={isSubmitting || isResending}
          />
        </div>

        {/* Resend Success Message */}

        {resendMessage ? (
          <p
            role="status"
            className="
              col-span-3 mt-12 w-full text-right
              text-12 leading-18 text-neutral-7
              md:text-13 md:leading-5
              lg:text-14 lg:leading-21
            "
          >
            {resendMessage}
          </p>
        ) : null}

        {/* Resend Error */}

        {resendError ? (
          <div className="col-span-3 mt-12 w-full">
            <FormErrorMessage message={resendError} />
          </div>
        ) : null}
      </div>
    </form>
  );
}
