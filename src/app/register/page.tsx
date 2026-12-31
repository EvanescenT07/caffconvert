import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFormCard } from "@/features/auth/AuthFormCard";
import { id } from "@/lib/i18n/id";

export const metadata: Metadata = {
  title: id.nav.register,
  description: id.auth.registerSubtitle,
};

function AuthCardFallback() {
  return (
    <div
      aria-busy="true"
      className="mx-auto h-[500px] w-full max-w-[440px] animate-pulse rounded-[20px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] motion-reduce:animate-none"
    />
  );
}

export default function RegisterPage() {
  return (
    <div className="mx-auto max-w-[1040px] px-4 py-12 sm:px-6 sm:py-16">
      <Suspense fallback={<AuthCardFallback />}>
        <AuthFormCard mode="register" />
      </Suspense>
    </div>
  );
}
