import type { SVGProps } from "react";

// The host imports this symbol at several sizes. The artwork is a spring lantern.
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      data-spring-mark=""
      viewBox="0 0 22 28"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
    >
      <path d="M11 1v3M7 4h8M7 21h8M11 21v6m-3-3v2m6-2v2" />
      <rect
        x="1.6"
        y="4.3"
        width="18.8"
        height="16.3"
        rx="8"
        fill="currentColor"
        fillOpacity=".14"
      />
      <ellipse cx="11" cy="12.45" rx="4.85" ry="8" />
      <path d="M11 5v15" />
    </svg>
  );
}
