import ChevronRightIcon from "@/components/icons/ChevronRight";

const className = `
  inline-flex items-center
  gap-x-2 whitespace-nowrap
  rounded-[10px] border
  border-red-400
  bg-neutral-1
  py-10 pr-[9px] pl-[15px]
  text-15 font-medium text-red-400
  transition-colors
  enabled:cursor-pointer
  enabled:hover:border-red-hover
  enabled:hover:text-red-hover
  focus-visible:outline-2
  focus-visible:outline-offset-2
  focus-visible:outline-red-400
  disabled:cursor-not-allowed
  disabled:opacity-60

  md:py-[11px] md:pr-10 md:pl-16
  md:text-16

  lg:gap-x-2 lg:py-12
  lg:pr-10 lg:pl-20 lg:text-19
`;

const iconClassName = `
  h-20 w-20 shrink-0
  stroke-2
  md:h-[21px] md:w-[21px]
  lg:h-24 lg:w-24
`;

export default function BackBtn({ onClick, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || typeof onClick !== "function"}
      className={className}
    >
      <ChevronRightIcon className={iconClassName} />
      <span>بازگشت</span>
    </button>
  );
}
