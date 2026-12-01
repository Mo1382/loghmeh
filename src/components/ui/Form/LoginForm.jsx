"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useForm } from "react-hook-form";

import { ERROR_CODES } from "@/constants/error-codes";

import { loginAction } from "@/app/actions/auth/login";
import { loginUserSchema } from "@/validations/auth.validation";

import AuthSubmitButton from "../Buttons/AuthSubmitButton";
import AuthFormGroup from "./AuthFormGroup";
import FormFooter from "./FormFooter";
import FormErrorMessage from "../Auth/FormErrorMessage";

import { getFirstErrorMessage } from "@/utils/get-first-error-message";

import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";

const FORM_FIELDS = ["identifier", "password"];

export default function LoginForm() {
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

      const serverError = response.error;
      const serverFieldErrors = serverError?.fieldErrors ?? {};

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

      if (!hasFieldErrors) {
        const serverFormError = getFirstErrorMessage(serverError?.formErrors);

        const baseMessage =
          serverFormError ||
          serverError?.message ||
          "ورود با مشکل مواجه شد. لطفاً دوباره تلاش کنید.";

        const retryAfter =
          serverError?.code === ERROR_CODES.RATE_LIMIT_EXCEEDED &&
          Number.isSafeInteger(serverError.retryAfter) &&
          serverError.retryAfter > 0
            ? serverError.retryAfter
            : null;

        const message =
          retryAfter !== null
            ? `لطفاً ${retryAfter.toLocaleString("fa-IR")} ثانیه دیگر تلاش کنید.`
            : baseMessage;

        setError("root.server", {
          type: serverError?.code ?? "server",
          message,
        });
      }
    } catch {
      setError("root.server", {
        type: "server",
        message: "ارتباط با سرور برقرار نشد. لطفاً دوباره تلاش کنید.",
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
      <div className="flex w-full shrink-0 flex-col gap-y-12 md:gap-y-14">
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
