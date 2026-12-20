const LockIcon = ({ className }) => (
  <svg
    viewBox="0 0 40 40"
    fill="none"
    className={`stroke-[1.667] ${className ?? ""}`}
    aria-hidden="true"
  >
    <path
      d="M31.667 18.333H8.333A3.333 3.333 0 0 0 5 21.667v11.666a3.333 3.333 0 0 0 3.333 3.334h23.334A3.333 3.333 0 0 0 35 33.333V21.667a3.333 3.333 0 0 0-3.333-3.334M11.667 18.333v-6.666a8.333 8.333 0 0 1 16.666 0v6.666"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export default LockIcon;
