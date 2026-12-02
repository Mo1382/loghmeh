const className = `
  block w-fit max-w-full text-right
  text-12 leading-[1.4] font-light text-neutral-7
  md:text-14
  lg:text-16
`;

const emailClassName = "font-normal text-neutral-8";

export default function VerifyCodeHeader({ email }) {
  return (
    <p dir="rtl" className={className}>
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
    </p>
  );
}
