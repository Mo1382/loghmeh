"use client";

import { useId } from "react";
import { OTPInput } from "input-otp";

import FormErrorMessage from "../Auth/FormErrorMessage";

import { normalizeDigits } from "@/lib/normalization/normalizeDigits";

/**
 * ============================================================================
 * Constants
 * ============================================================================
 */

const NUM_INPUTS = 6;

// Accept English, Persian and Arabic-Indic digits.
const ACCEPTED_DIGITS_PATTERN = /^[0-9۰-۹٠-٩]+$/;

const labelClassName =
  "mb-[16px] block text-right text-15 font-medium text-neutral-8 md:mb-[18px] md:text-17 lg:mb-[20px] lg:text-18";

const inputClassName =
  "h-[42px] w-[42px] rounded-[10px] border border-neutral-5 bg-neutral-1 text-center text-18 font-regular tabular-nums text-neutral-8 transition-colors md:h-[64px] md:w-[64px] md:rounded-xl md:text-25 lg:h-[73px] lg:w-[73px] lg:text-28 lg:font-medium";

const slotsClassName = "flex w-fit flex-row gap-14 md:gap-20 lg:gap-24";

/**
 * ============================================================================
 * Helpers
 * ============================================================================
 */

// Normalize all supported digits to English and remove other characters.
function normalizeCode(value) {
  return normalizeDigits(String(value ?? ""))
    .replace(/[^0-9]/g, "")
    .slice(0, NUM_INPUTS);
}

function transformPastedCode(value) {
  const normalized = normalizeDigits(String(value ?? "")).trim();

  // Accept only digits separated by whitespace or hyphens.
  if (!/^[0-9]+(?:[\s-]+[0-9]+)*$/.test(normalized)) {
    return "x";
  }

  const digits = normalized.replace(/[\s-]/g, "");

  // Reject oversized codes instead of allowing silent truncation.
  return digits.length <= NUM_INPUTS ? digits : "x";
}

/**
 * ============================================================================
 * VerificationCodeInput
 * ============================================================================
 */

export default function VerificationCodeInput({
  id,
  name = "code",
  value = "",
  onChange,
  onBlur,
  label = "کد ارسالی",
  error,
  disabled = false,
  autoFocus = false,
}) {
  const generatedId = useId();

  const inputId = id ?? `verify-code-${generatedId}`;
  const labelId = `${inputId}-label`;
  const errorId = `${inputId}-error`;

  const errorMessage = typeof error === "string" ? error.trim() : "";
  const hasError = Boolean(errorMessage);

  // Keep the controlled value normalized and limited to six English digits.
  const normalizedValue = normalizeCode(value);

  /**
   * --------------------------------------------------------------------------
   * Handlers
   * --------------------------------------------------------------------------
   */

  function handleChange(nextValue) {
    onChange(normalizeCode(nextValue));
  }

  /**
   * --------------------------------------------------------------------------
   * Render
   * --------------------------------------------------------------------------
   */

  return (
    <fieldset dir="rtl" disabled={disabled} className="w-full border-0 p-0">
      <legend id={labelId} className={labelClassName}>
        {label}
      </legend>

      <OTPInput
        id={inputId}
        name={name}
        dir="ltr"
        value={normalizedValue}
        onChange={handleChange}
        onBlur={onBlur}
        maxLength={NUM_INPUTS}
        pattern={ACCEPTED_DIGITS_PATTERN}
        pasteTransformer={transformPastedCode}
        inputMode="numeric"
        textAlign="left"
        autoComplete="one-time-code"
        autoFocus={autoFocus && !disabled}
        disabled={disabled}
        spellCheck={false}
        aria-labelledby={labelId}
        aria-invalid={hasError}
        aria-describedby={hasError ? errorId : undefined}
        containerClassName="group flex w-full items-center justify-center"
        render={({ slots }) => (
          <div dir="ltr" aria-hidden="true" className={slotsClassName}>
            {slots.map((slot, index) => {
              const { char, isActive, hasFakeCaret } = slot;

              const slotBorderClass = hasError
                ? "border-red-400"
                : isActive
                  ? "border-red-400"
                  : "border-neutral-5";

              return (
                <div
                  key={index}
                  className={`
                    relative flex shrink-0 items-center justify-center
                    ${inputClassName}
                    ${slotBorderClass}
                  `}
                >
                  {char}

                  {hasFakeCaret ? (
                    <span
                      className="
                        pointer-events-none absolute
                        h-5 w-px rounded-full bg-red-500
                        motion-safe:animate-pulse
                      "
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      />

      <FormErrorMessage
        id={errorId}
        message={errorMessage}
        className="mt-14 md:mt-16"
      />
    </fieldset>
  );
}
