export interface ColorPalette {
  bgCanvas: string;
  surfaceGlass: string;
  borderGlass: string;
  surfaceSolid: string;
  surfaceSubtle: string;
  borderSubtle: string;
  borderControl: string;
  textPrimary: string;
  textSecondary: string;
  accentPrimary: string;
  accentHover: string;
  accentCta: string;
  accentCtaHover: string;
  accentText: string;
  statusSuccessFg: string;
  statusSuccessBg: string;
  statusErrorFg: string;
  statusErrorBg: string;
  statusWarningFg: string;
  statusWarningBg: string;
  ambientOpacity: number;
}

export const colors: { light: ColorPalette; dark: ColorPalette } = {
  light: {
    bgCanvas: "#F4F3EF",
    surfaceGlass: "rgba(255, 255, 255, 0.72)",
    borderGlass: "rgba(255, 255, 255, 0.85)",
    surfaceSolid: "#FFFFFF",
    surfaceSubtle: "#ECEAE4",
    borderSubtle: "#DCD9D0",
    // Adjusted from #8A877F (2.98:1 on #ECEAE4) so control borders stay >= 3.0:1 on all light surfaces.
    borderControl: "#827F77",
    textPrimary: "#16181D",
    textSecondary: "#525866",
    accentPrimary: "#D92D4B",
    accentHover: "#BE223E",
    accentCta: "#D92D4B",
    accentCtaHover: "#BE223E",
    accentText: "#BE223E",
    statusSuccessFg: "#14532D",
    statusSuccessBg: "#DCFCE7",
    statusErrorFg: "#7F1D1D",
    statusErrorBg: "#FEE2E2",
    statusWarningFg: "#78350F",
    statusWarningBg: "#FEF3C7",
    ambientOpacity: 0.14,
  },
  dark: {
    bgCanvas: "#111317",
    surfaceGlass: "rgba(24, 27, 34, 0.74)",
    borderGlass: "rgba(255, 255, 255, 0.14)",
    surfaceSolid: "#1C2029",
    surfaceSubtle: "#252A35",
    borderSubtle: "#2F3542",
    // Adjusted from #5C6578 (2.79:1 on #1C2029) so control borders stay >= 3.0:1 on all dark surfaces.
    borderControl: "#6E788C",
    textPrimary: "#F3F4F6",
    textSecondary: "#A0A8B8",
    accentPrimary: "#E63956",
    accentHover: "#F44966",
    accentCta: "#D12645",
    accentCtaHover: "#B81F3B",
    accentText: "#FF6B81",
    statusSuccessFg: "#86EFAC",
    statusSuccessBg: "#143323",
    statusErrorFg: "#FCA5A5",
    statusErrorBg: "#3B1519",
    statusWarningFg: "#FDE68A",
    statusWarningBg: "#33240D",
    ambientOpacity: 0.2,
  },
};

export const radii = {
  sm: "8px",
  md: "12px",
  lg: "16px",
  xl: "20px",
  full: "9999px",
} as const;

export const spacing = {
  pageXMobile: "16px",
  pageXDesktop: "24px",
  containerMax: "1040px",
  cardPaddingMobile: "20px",
  cardPaddingDesktop: "28px",
  touchTargetMin: "44px",
  sectionGap: "64px",
} as const;

export const zIndex = {
  ambient: 0,
  base: 1,
  navbar: 40,
  popover: 50,
  dialog: 60,
  toast: 70,
} as const;

export const motion = {
  durationFast: 0.14,
  durationBase: 0.22,
  durationSlow: 0.34,
  easeOut: [0.22, 1, 0.36, 1] as const,
  easeInOut: [0.4, 0, 0.2, 1] as const,
} as const;

export const blur = {
  glass: "16px",
  ambientWash: "48px",
} as const;

export const breakpoints = {
  minMobile: 320,
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
} as const;
