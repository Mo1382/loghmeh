const className = `
  block w-fit max-w-full text-right
  text-12 leading-[1.6] font-light text-neutral-7
  md:text-14
  lg:text-16
`;

const emailClassName = `
  font-normal text-neutral-8 underline underline-offset-2
  decoration-neutral-5 hover:decoration-neutral-8
  focus-visible:rounded-sm focus-visible:outline-2
  focus-visible:outline-offset-2 focus-visible:outline-red-400
`;

const SUBMISSION_MESSAGES = {
  accepted: {
    role: "status",
    prefix: "درخواست ارسال کد تأیید به ایمیل",
    suffix: "ثبت شد. صندوق ورودی و هرزنامه را بررسی کنید.",
  },

  failed: {
    role: "alert",
    prefix: "ارسال اولیه کد تأیید به ایمیل",
    suffix: "ناموفق بود. می‌توانید از گزینه ارسال مجدد کد استفاده کنید.",
  },
};

function EmailLink({ email }) {
  return (
    <bdi dir="ltr">
      <a href={`mailto:${email}`} className={emailClassName}>
        {email}
      </a>
    </bdi>
  );
}

export default function VerificationCodeMessage({
  email,
  emailSubmissionStatus = null,
}) {
  const submissionNotice = SUBMISSION_MESSAGES[emailSubmissionStatus];

  return (
    <p dir="rtl" role={submissionNotice?.role} className={className}>
      {submissionNotice ? (
        <>
          {submissionNotice.prefix} <EmailLink email={email} />{" "}
          {submissionNotice.suffix}
        </>
      ) : (
        <>
          <span className="md:hidden">
            کد به ایمیل <EmailLink email={email} /> ارسال شد.
          </span>

          <span className="hidden md:inline">
            کد ارسالی به ایمیل <EmailLink email={email} /> را وارد نمایید.
          </span>
        </>
      )}
    </p>
  );
}
