const className = `
  block w-fit max-w-full text-right
  text-12 leading-[1.4] font-light text-neutral-7
  md:text-14
  lg:text-16
`;

const emailClassName = "font-normal text-neutral-8";

const SUBMISSION_MESSAGES = {
  accepted: {
    role: "status",
    prefix: "درخواست ارسال کد تأیید به ایمیل",
    suffix: "پذیرفته شد. لطفاً صندوق ورودی و پوشه هرزنامه را بررسی کنید.",
  },

  failed: {
    role: "alert",
    prefix: "ارسال اولیه کد تأیید به ایمیل",
    suffix: "ناموفق بود. می‌توانید از گزینه ارسال مجدد کد استفاده کنید.",
  },
};

export default function VerificationCodeMessage({
  email,
  emailSubmissionStatus = null,
}) {
  const submissionNotice = SUBMISSION_MESSAGES[emailSubmissionStatus];

  return (
    <p dir="rtl" role={submissionNotice?.role} className={className}>
      {submissionNotice ? (
        <>
          {submissionNotice.prefix}{" "}
          <bdi dir="ltr" className={emailClassName}>
            {email}
          </bdi>{" "}
          {submissionNotice.suffix}
        </>
      ) : (
        <>
          <span className="md:hidden">
            کد به ایمیل{" "}
            <bdi dir="ltr" className={emailClassName}>
              {email}
            </bdi>{" "}
            ارسال شد.
          </span>

          <span className="hidden md:inline">
            کد ارسالی به ایمیل{" "}
            <bdi dir="ltr" className={emailClassName}>
              {email}
            </bdi>{" "}
            را وارد نمایید.
          </span>
        </>
      )}
    </p>
  );
}
