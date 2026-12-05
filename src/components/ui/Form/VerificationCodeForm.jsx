"use client";

import { useState } from "react";

import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";

import { verificationCodeSchema } from "@/validations/auth.validation";

import AuthSubmitButton from "@/components/ui/Buttons/AuthSubmitButton";
import FormErrorMessage from "@/components/ui/Auth/FormErrorMessage";

import VerificationCodeInput from "./VerificationCodeInput";
import ResendCode from "./ResendCode";

import { getFirstErrorMessage } from "@/utils/get-first-error-message";
import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";

import { getServerActionErrorMessage } from "@/utils/get-server-action-error-message";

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

const DEFAULT_RESEND_SUCCESS_MESSAGE =
  "درخواست ارسال مجدد کد با موفقیت ثبت شد.";

const FORM_FIELDS = ["code"];

/*
 * ============================================================================
 * VerificationCodeForm
 * ============================================================================
 */

export default function VerificationCodeForm({
  email,
  submitAction,
  resendAction,
  submitLabel = "تأیید کد",
  submitLoadingLabel = "در حال بررسی...",
  ariaLabelledBy,
  resendCooldownSeconds,
  autoFocus = true,
}) {
  const [isResending, setIsResending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");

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
    const serverFieldErrors = serverError?.fieldErrors ?? {};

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
        type: serverError?.code ?? "server",
        message: getServerActionErrorMessage(
          serverError,
          DEFAULT_SUBMIT_ERROR_MESSAGE
        ),
      });
    }
  }

  function handleResendError(error) {
    setResendMessage("");

    const isActionError =
      error && typeof error === "object" && typeof error.code === "string";

    const message = isActionError
      ? getServerActionErrorMessage(error, DEFAULT_RESEND_ERROR_MESSAGE)
      : NETWORK_ERROR_MESSAGE;

    setResendError(message);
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

      // Successful verification is handled by the Action redirect.
      if (!response?.error) {
        return;
      }

      handleSubmitError(response.error);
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

      // A new code has been requested successfully.
      if (response?.success === true) {
        resetField("code");

        const successMessage =
          typeof response.message === "string" &&
          response.message.trim().length > 0
            ? response.message
            : DEFAULT_RESEND_SUCCESS_MESSAGE;

        setResendMessage(successMessage);
      }

      return response;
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
      dir="rtl"
      className="mt-[26px] flex w-full flex-col"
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

      {/* Resend Code */}

      <div className="mt-24 flex w-full shrink-0 flex-col items-start">
        <ResendCode
          onResend={isSubmitting ? undefined : handleResend}
          onError={handleResendError}
          cooldownSeconds={resendCooldownSeconds}
        />

        {resendMessage ? (
          <p
            role="status"
            className="
      mt-12 w-full text-right
      text-12 leading-[18px] text-neutral-7
      md:text-13 md:leading-5
      lg:text-14 lg:leading-[21px]
    "
          >
            {resendMessage}
          </p>
        ) : null}

        {resendError ? (
          <div className="mt-12 w-full">
            <FormErrorMessage message={resendError} />
          </div>
        ) : null}
      </div>

      {/* Submit Button */}

      <div className="mt-[28px] w-full shrink-0">
        <AuthSubmitButton
          label={submitLabel}
          loadingLabel={submitLoadingLabel}
          isLoading={isSubmitting}
          disabled={isResending}
        />
      </div>
    </form>
  );
}
