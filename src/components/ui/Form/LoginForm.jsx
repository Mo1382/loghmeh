"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useForm } from "react-hook-form";

import { useRouter } from "next/navigation";

import { loginAction } from "@/app/actions/auth/login";
import { loginUserSchema } from "@/validations/auth.validation";

import AuthSubmitButton from "../Buttons/AuthSubmitButton";
import AuthFormGroup from "./AuthFormGroup";
import FormFooter from "./FormFooter";
import FormErrorMessage from "../Auth/FormErrorMessage";

import { getFirstErrorMessage } from "@/utils/get-first-error-message";

import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";

import { getServerActionErrorMessage } from "@/utils/get-server-action-error-message";

const FORM_FIELDS = ["identifier", "password"];

const DEFAULT_SUBMIT_ERROR_MESSAGE =
  "ورود با مشکل مواجه شد. لطفاً دوباره تلاش کنید.";

const NETWORK_ERROR_MESSAGE =
  "ارتباط با سرور برقرار نشد. لطفاً دوباره تلاش کنید.";

const INVALID_ACTION_RESPONSE_MESSAGE =
  "پاسخ دریافتی از سرور معتبر نیست. لطفاً دوباره تلاش کنید.";

export default function LoginForm() {
  const router = useRouter();

  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    getFieldState,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginUserSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      identifier: "",
      password: "",
    },
  });

  function handleFieldChange() {
    clearNonPersistentRootError({
      getFieldState,
      clearErrors,
    });
  }

  async function onSubmit(values) {
    // Clear previous server errors before a new valid submission.
    clearErrors([...FORM_FIELDS, "root.server"]);

    const formData = new FormData();

    formData.set("identifier", values.identifier);
    formData.set("password", values.password);

    try {
      const response = await loginAction(formData);

      // Handle successful login.
      if (response?.success === true) {
        router.replace("/");
        return;
      }

      // Reject malformed Action responses.
      if (
        response?.success !== false ||
        !response.error ||
        typeof response.error !== "object" ||
        Array.isArray(response.error)
      ) {
        setError("root.server", {
          type: "server",
          message: INVALID_ACTION_RESPONSE_MESSAGE,
        });

        return;
      }

      const serverError = response.error;

      const serverFieldErrors =
        serverError.fieldErrors &&
        typeof serverError.fieldErrors === "object" &&
        !Array.isArray(serverError.fieldErrors)
          ? serverError.fieldErrors
          : {};

      let hasFieldErrors = false;

      // Map server-side field errors to React Hook Form.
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
    } catch {
      setError("root.server", {
        type: "server",
        message: NETWORK_ERROR_MESSAGE,
      });
    }
  }

  const identifierRegistration = register("identifier", {
    onChange: handleFieldChange,
  });

  const passwordRegistration = register("password", {
    onChange: handleFieldChange,
  });

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      aria-labelledby="login-heading"
      className="
    mt-[22px] flex h-auto w-full shrink-0
    flex-col rounded-[16px] border border-neutral-4
    bg-neutral-1 px-[15px] pb-30 pt-[23px]
    shadow-card

    md:mt-[27px]
    md:rounded-[24px] md:px-[31px]
    md:pb-36 md:pt-[35px]

    lg:mt-32
    lg:max-w-none lg:px-[37px]
    lg:pb-34 lg:pt-[37px]
  "
    >
      {/* Input fields */}
      <div
        className="
    flex w-full shrink-0 flex-col
    gap-y-20
    md:gap-y-24
    lg:gap-y-22
  "
      >
        <AuthFormGroup
          inputId="login-identifier"
          label="نام کاربری یا ایمیل"
          placeholder="نام کاربری یا آدرس پست الکترونیکی خود را وارد نمایید"
          registration={identifierRegistration}
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          errorMsg={errors.identifier?.message}
          disabled={isSubmitting}
        />

        <AuthFormGroup
          inputId="login-password"
          label="رمز عبور"
          placeholder="رمز عبور خود را وارد نمایید"
          registration={passwordRegistration}
          type="password"
          autoComplete="current-password"
          dir="ltr"
          errorMsg={errors.password?.message}
          disabled={isSubmitting}
        />
      </div>

      {errors.root?.server?.message ? (
        <div className="mt-12 w-full shrink-0">
          <FormErrorMessage message={errors.root.server.message} />
        </div>
      ) : null}

      {/* Authentication links */}
      <div
        className="
          mt-24 flex w-full shrink-0 flex-col gap-y-10
          text-right
          md:mt-[27px] md:gap-y-12
          lg:mt-[21px]
        "
      >
        <FormFooter>
          رمزتان را فراموش کرده‌اید؟{" "}
          <Link href="/forgot-password">بازیابی رمز</Link>
        </FormFooter>

        <FormFooter>
          هنوز عضو نشده‌اید؟ <Link href="/register">ثبت نام</Link>
        </FormFooter>
      </div>

      {/* Submit button */}
      <div
        className="
    mt-36 shrink-0
    md:mt-40
    lg:mt-[56px]
  "
      >
        <AuthSubmitButton
          label="ورود"
          loadingLabel="در حال ورود"
          isLoading={isSubmitting}
        />
      </div>
    </form>
  );
}
