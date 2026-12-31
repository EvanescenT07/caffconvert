"use client";

import { MotionConfig } from "motion/react";
import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { AuthProvider } from "@/features/auth/AuthContext";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange={false}
    >
      <MotionConfig reducedMotion="user">
        <AuthProvider>
          {children}
          <Toaster
            position="bottom-right"
            toastOptions={{
              className:
                "!bg-[color:var(--surface-solid)] !text-[color:var(--text-primary)] !border !border-[color:var(--border-subtle)] !shadow-[0_12px_28px_-12px_rgba(15,17,22,0.28)] !font-sans",
            }}
          />
        </AuthProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}
