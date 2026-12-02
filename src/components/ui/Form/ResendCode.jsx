"use client";

import { useEffect, useState } from "react";

import ResendCodeButton from "@/components/ui/Buttons/ResendCodeButton";

// Fallback cooldown used when no value is provided by the parent.
const DEFAULT_RESEND_DELAY_SECONDS = 120;

const timerClassName =
  "font-medium tabular-nums text-neutral-8 text-12 md:text-14 md:font-semibold lg:text-16";

const resendRowClassName =
  "flex w-fit items-center gap-x-[7px] text-right text-12 md:gap-x-[8px] md:text-14 lg:gap-x-[10px] lg:text-16";

function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export default function ResendCode({
  onResend,
  onError,
  cooldownSeconds: cooldownSecondsProp = DEFAULT_RESEND_DELAY_SECONDS,
}) {
  const cooldownSeconds = Number.isFinite(cooldownSecondsProp)
    ? Math.max(0, Math.floor(cooldownSecondsProp))
    : DEFAULT_RESEND_DELAY_SECONDS;

  const [currentTime, setCurrentTime] = useState(() => Date.now());

  const [deadline, setDeadline] = useState(
    () => currentTime + cooldownSeconds * 1000
  );

  const [isLoading, setIsLoading] = useState(false);

  const secondsRemaining = Math.max(
    0,
    Math.ceil((deadline - currentTime) / 1000)
  );

  const isCountingDown = secondsRemaining > 0;

  const canResend =
    !isCountingDown && !isLoading && typeof onResend === "function";

  // Countdown timer
  useEffect(() => {
    if (!isCountingDown) return;

    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isCountingDown]);

  // Handle resend request
  async function handleResend() {
    if (!canResend) return;

    setIsLoading(true);

    try {
      let result;

      // Execute resend request
      try {
        result = await onResend();
      } catch (requestError) {
        onError?.(requestError);
        return;
      }

      // Handle unsuccessful response
      const isSuccessful = result === true || result?.success === true;

      if (!isSuccessful) {
        onError?.(result?.error ?? new Error("Resend request failed."));
        return;
      }

      // Restart countdown after successful request
      const now = Date.now();

      setCurrentTime(now);
      setDeadline(now + cooldownSeconds * 1000);
    } finally {
      setIsLoading(false);
    }
  }

  const timer = formatTime(secondsRemaining);

  return (
    <div dir="rtl" className={resendRowClassName}>
      {/* Resend button and colon */}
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

      {/* Countdown timer */}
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
