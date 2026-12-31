import { ImageResponse } from "next/og";

export const size = {
  width: 180,
  height: 180,
};

export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg
          width="180"
          height="180"
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <rect width="32" height="32" rx="9" fill="#D92D4B" />
          <path d="M11 10.5L22.5 16L11 21.5V10.5Z" fill="#FFFFFF" />
          <rect
            x="8"
            y="10.5"
            width="2.2"
            height="11"
            rx="1.1"
            fill="#FFFFFF"
            fillOpacity={0.72}
          />
        </svg>
      </div>
    ),
    {
      ...size,
    }
  );
}
