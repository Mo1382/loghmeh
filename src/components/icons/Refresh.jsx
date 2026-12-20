const RefreshIcon = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 40 40"
    className={`stroke-[1.667] ${className ?? ""}`}
    aria-hidden="true"
  >
    <path
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M38.333 6.667v10h-10M1.667 33.333v-10h10"
    />

    <path
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M5.85 15A15 15 0 0 1 30.6 9.4l7.733 7.267M1.667 23.333 9.4 30.6A15 15 0 0 0 34.15 25"
    />
  </svg>
);

export default RefreshIcon;
