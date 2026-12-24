import Link from "next/link";

import { CheckCircleIcon, CheckboxCheckedIcon } from "@/components/icons";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const successIconClassName = `
  h-[48px] w-[48px] shrink-0
  stroke-[1.5px] text-green-success

  md:h-[52px] md:w-[52px]

  lg:h-[65px] lg:w-[65px]
`;

const actionLinkClassName = `
  relative isolate inline-flex h-[44px] w-fit shrink-0
  items-center justify-center gap-x-[7px] whitespace-nowrap
  rounded-[10px] bg-red-500
  py-12 pr-8 pl-16
  text-15 font-medium text-neutral-1
  transition-colors
  hover:bg-red-hover
  focus-visible:outline-2 focus-visible:outline-offset-2
  focus-visible:outline-red-500

  md:h-[46px] md:rounded-lg
  md:py-[11px] md:pr-12 md:text-16

  lg:h-[52px] lg:gap-x-10
  lg:py-12 lg:pr-14
  lg:pl-20 lg:text-19
`;

const actionIconClassName = `
  h-20 w-20 shrink-0 stroke-2
  md:h-[21px] md:w-[21px] 
  lg:h-24 lg:w-24
`;

/*
 * ============================================================================
 * PasswordSuccessCard
 * ============================================================================
 */

export default function PasswordSuccessCard({
  title,
  description = "حالا می‌توانید با مراجعه به صفحه ورود و با رمز عبور جدیدتان وارد حساب کاربری خود شوید.",
  actionHref = "/login",
  actionLabel = "ورود",
  actionIcon: ActionIcon = CheckboxCheckedIcon,
}) {
  return (
    <section
      aria-label="نتیجه عملیات رمز عبور"
      className="
        mt-[22px] flex min-h-[334px] w-full shrink-0
        flex-col items-center
        rounded-[16px] border border-neutral-4
        bg-neutral-1
        px-24 pb-30 pt-[50px]
        shadow-card

        md:mt-[27px] md:min-h-[368px]
        md:rounded-[24px]
        md:px-[31px] md:pb-[36px] md:pt-[56px]

        lg:mt-32 lg:min-h-[364px]
        lg:px-[37px] lg:pb-[32px] lg:pt-[34px]
      "
    >
      {/* Success Icon */}
      <span aria-hidden="true" className="shrink-0">
        <CheckCircleIcon className={successIconClassName} />
      </span>

      {/* Success Title */}
      <h2
        className="
          mt-26
          text-center text-16 font-regular
          leading-[22px] text-neutral-8

          md:text-17

          lg:mt-26 lg:text-18
        "
      >
        {title}
      </h2>

      {/* Success Description */}
      <p
        className="
          mt-12 max-w-[430px] text-center
          text-12 font-normal leading-[22px] text-neutral-7

          md:mt-14 md:text-13 md:leading-[26px]
        "
      >
        {description}
      </p>

      {/* Action Link */}
      <Link
        href={actionHref}
        dir="rtl"
        className={`${actionLinkClassName} mt-auto`}
      >
        <span aria-hidden="true">
          <ActionIcon className={actionIconClassName} />
        </span>

        <span>{actionLabel}</span>
      </Link>
    </section>
  );
}
