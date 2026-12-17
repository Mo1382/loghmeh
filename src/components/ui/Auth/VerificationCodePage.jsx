import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";

import VerificationCodeMessage from "@/components/ui/Form/VerificationCodeMessage";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const cardClassName = `
  mt-22 flex min-h-[304px] w-full shrink-0 flex-col
  rounded-card-sm border border-neutral-4
  bg-neutral-1 px-[15px] pb-[30px] pt-[23px]
  shadow-card

  md:mt-[27px] md:min-h-[364px]
  md:rounded-card md:px-[31px]
  md:pb-[35px] md:pt-[35px]

  lg:mt-32 lg:min-h-[368px]
  lg:px-[37px] lg:pb-[33px] lg:pt-[37px]
`;

/*
 * ============================================================================
 * VerificationCodePage
 * ============================================================================
 */

export default function VerificationCodePage({
  title,
  icon,
  headingId,
  email,
  emailSubmissionStatus = null,
  children,
}) {
  return (
    <>
      <AuthDesktopIllustration />

      <AuthPageContent title={title} icon={icon} headingId={headingId}>
        <div className={cardClassName}>
          <VerificationCodeMessage
            email={email}
            emailSubmissionStatus={emailSubmissionStatus}
          />

          {children}
        </div>
      </AuthPageContent>
    </>
  );
}
