"use client";

import { useEffect, useState } from "react";

import { ERROR_CODES } from "@/constants/error-codes";

import ResendCodeButton from "@/components/ui/Buttons/ResendCodeButton";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

// Fallback cooldown used when no value is provided by the parent.
const DEFAULT_RESEND_DELAY_SECONDS = 120;

const timerClassName =
  "font-medium tabular-nums text-neutral-8 text-12 md:text-14 md:font-semibold lg:text-16";

const resendRowClassName =
  "flex w-fit items-center gap-x-[7px] text-right text-12 md:gap-x-[8px] md:text-14 lg:gap-x-[10px] lg:text-16";

/*
 * ============================================================================
 * Helpers
 * ============================================================================
 */

function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Extract a valid retry interval from a rate-limit error.
 */
function getRetryAfterSeconds(error) {
  if (
    error?.code !== ERROR_CODES.RATE_LIMIT_EXCEEDED ||
    !Number.isSafeInteger(error.retryAfter) ||
    error.retryAfter <= 0
  ) {
    return null;
  }

  return error.retryAfter;
}

/*
 * ============================================================================
 * ResendCode
 * ============================================================================
 */

export default function ResendCode({
  onResend,
  onError,
  cooldownSeconds: cooldownSecondsProp = DEFAULT_RESEND_DELAY_SECONDS,
  initialCooldownSeconds: initialCooldownSecondsProp,
}) {
  const cooldownSeconds = Number.isFinite(cooldownSecondsProp)
    ? Math.max(0, Math.floor(cooldownSecondsProp))
    : DEFAULT_RESEND_DELAY_SECONDS;

  const initialCooldownSeconds = Number.isFinite(initialCooldownSecondsProp)
    ? Math.max(0, Math.floor(initialCooldownSecondsProp))
    : cooldownSeconds;

  const [currentTime, setCurrentTime] = useState(() => Date.now());

  const [deadline, setDeadline] = useState(
    () => currentTime + initialCooldownSeconds * 1000
  );

  const [isLoading, setIsLoading] = useState(false);

  const secondsRemaining = Math.max(
    0,
    Math.ceil((deadline - currentTime) / 1000)
  );

  const isCountingDown = secondsRemaining > 0;

  const canResend =
    !isCountingDown && !isLoading && typeof onResend === "function";

  /*
   * --------------------------------------------------------------------------
   * Countdown
   * --------------------------------------------------------------------------
   */

  useEffect(() => {
    if (!isCountingDown) return;

    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isCountingDown]);

  /**
   * Start or restart the countdown using the supplied duration.
   */
  function startCountdown(seconds) {
    const now = Date.now();

    setCurrentTime(now);
    setDeadline(now + seconds * 1000);
  }

  /**
   * Handle an unsuccessful resend request.
   *
   * Rate-limit errors restart the countdown using the server-provided
   * retryAfter value. Other errors leave the countdown unchanged.
   */
  function handleResendFailure(error, reason) {
    const retryAfter =
      reason === "action-error" ? getRetryAfterSeconds(error) : null;

    if (retryAfter !== null) {
      startCountdown(retryAfter);
    }

    onError?.(error, reason);
  }

  /*
   * --------------------------------------------------------------------------
   * Resend Request
   * --------------------------------------------------------------------------
   */

  async function handleResend() {
    if (!canResend) return;

    setIsLoading(true);

    try {
      let result;

      // Execute the resend request.
      try {
        result = await onResend();
      } catch (requestError) {
        handleResendFailure(requestError, "network");
        return;
      }

      // Handle a valid successful response.
      if (
        result?.status === "success" &&
        Number.isSafeInteger(result.cooldownSeconds) &&
        result.cooldownSeconds >= 0
      ) {
        startCountdown(result.cooldownSeconds);
        return;
      }

      // Handle a valid Server Action error.
      if (result?.status === "action-error") {
        handleResendFailure(result.error, "action-error");
        return;
      }

      // Reject malformed or unexpected responses.
      handleResendFailure(null, "invalid-response");
    } finally {
      setIsLoading(false);
    }
  }

  const timer = formatTime(secondsRemaining);

  /*
   * --------------------------------------------------------------------------
   * Render
   * --------------------------------------------------------------------------
   */

  return (
    <div dir="rtl" className={resendRowClassName}>
      {/* Resend Button and Colon */}

      <div className="flex items-center gap-x-1">
        <ResendCodeButton
          onClick={handleResend}
          disabled={!canResend}
          isLoading={isLoading}
        />

        <span aria-hidden="true" className="font-light text-neutral-8">
          :
        </span>
      </div>

      {/* Countdown Timer */}

      <span
        dir="ltr"
        role="timer"
        aria-label={`زمان باقی‌مانده تا ارسال مجدد: ${timer}`}
        className={timerClassName}
      >
        {timer}
      </span>
    </div>
  );
}
