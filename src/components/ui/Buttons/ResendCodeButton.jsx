/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const buttonClassName = `
  inline-flex items-center whitespace-nowrap
  text-right text-12 font-light text-red-500
  transition-colors
  enabled:cursor-pointer
  enabled:hover:text-red-hover
  disabled:cursor-auto
  disabled:text-neutral-8
  focus-visible:outline-2
  focus-visible:outline-offset-4
  focus-visible:outline-red-500
  md:text-14 lg:text-16
`;

/*
 * ============================================================================
 * ResendCodeButton
 * ============================================================================
 */

export default function ResendCodeButton({
  onClick,
  disabled = false,
  isLoading = false,
  label = "ارسال مجدد کد",
  loadingLabel = "در حال ارسال...",
}) {
  // Prevent an enabled button without a valid click handler.
  const isDisabled = disabled || isLoading || typeof onClick !== "function";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={isLoading || undefined}
      className={buttonClassName}
    >
      {isLoading ? loadingLabel : label}
    </button>
  );
}
