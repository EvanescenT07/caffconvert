"use client";

import { ArrowLeft, EnvelopeSimple, Eye, EyeSlash, Lock, User, WarningCircle } from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/design-system/components/Button";
import { GlassCard } from "@/design-system/components/GlassCard";
import { TextInput } from "@/design-system/components/TextInput";
import { id } from "@/lib/i18n/id";
import { useAuth } from "./AuthContext";
import { isGmailEmailClient, sanitizeNextPath } from "./redirect";

export interface AuthFormCardProps {
  mode: "login" | "register";
}

interface FormFieldErrors {
  name?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.12 7.12 0 0 1 4.9 12c0-.8.14-1.57.37-2.29V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96Z"
      />
    </svg>
  );
}

export function AuthFormCard({ mode }: AuthFormCardProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const shouldReduceMotion = useReducedMotion();
  const { loginWithPassword, registerWithPassword, refreshSession } = useAuth();

  const isRegister = mode === "register";
  const safeNext = sanitizeNextPath(searchParams.get("next"));
  const shouldAttemptRefresh = mode === "login" && searchParams.get("refresh") === "1";
  const oauthErrorKey = searchParams.get("auth_error");
  const oauthErrorMap: Record<string, string> = id.auth.oauthErrors;
  const oauthErrorMessage =
    oauthErrorKey && Object.prototype.hasOwnProperty.call(oauthErrorMap, oauthErrorKey)
      ? oauthErrorMap[oauthErrorKey]
      : null;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FormFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCheckingRefresh, setIsCheckingRefresh] = useState(shouldAttemptRefresh);

  const hasAttemptedRefreshRef = useRef(false);

  // Use AuthContext's single-flight refresh so /login?refresh=1 never races AuthProvider's mount check.
  useEffect(() => {
    if (!shouldAttemptRefresh || hasAttemptedRefreshRef.current) {
      return;
    }
    hasAttemptedRefreshRef.current = true;
    let cancelled = false;

    void (async () => {
      try {
        const refreshedUser = await refreshSession();
        if (!cancelled && refreshedUser) {
          router.replace(safeNext);
          return;
        }
      } finally {
        if (!cancelled) {
          setIsCheckingRefresh(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [shouldAttemptRefresh, refreshSession, router, safeNext]);

  const validateFields = (): FormFieldErrors => {
    const errors: FormFieldErrors = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (isRegister && trimmedName.length > 0 && trimmedName.length < 2) {
      errors.name = id.auth.validation.nameRequired;
    }

    if (!isGmailEmailClient(trimmedEmail)) {
      errors.email = id.auth.validation.gmailOnly;
    }

    if (password.length < 8) {
      errors.password = id.auth.validation.passwordTooShort;
    } else if (password.length > 128) {
      errors.password = id.auth.validation.passwordTooLong;
    }

    if (isRegister && confirmPassword !== password) {
      errors.confirmPassword = id.auth.validation.passwordMismatch;
    }

    return errors;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const nextErrors = validateFields();
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const result = isRegister
        ? await registerWithPassword({
            ...(name.trim().length > 0 ? { name: name.trim() } : {}),
            email: normalizedEmail,
            password,
          })
        : await loginWithPassword({
            email: normalizedEmail,
            password,
          });

      if (!result.ok) {
        setFormError(result.message);
        return;
      }

      router.replace(safeNext);
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  };

  const activeError = formError ?? oauthErrorMessage;
  const googleHref = `/api/auth/google?next=${encodeURIComponent(safeNext)}`;
  const switchHref =
    safeNext === "/"
      ? isRegister
        ? "/login"
        : "/register"
      : `${isRegister ? "/login" : "/register"}?next=${encodeURIComponent(safeNext)}`;

  return (
    <motion.div
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: shouldReduceMotion ? 0.12 : 0.28,
        ease: [0.22, 1, 0.36, 1],
      }}
      className="mx-auto w-full max-w-[440px] min-w-0"
    >
      <GlassCard layer={2} as="section" className="p-6 sm:p-8">
        <div className="space-y-1.5">
          <h1 className="text-[clamp(1.5rem,3vw,1.75rem)] font-bold leading-[1.2] tracking-[-0.025em] text-[color:var(--text-primary)]">
            {isRegister ? id.auth.registerTitle : id.auth.loginTitle}
          </h1>
          <p className="text-sm leading-relaxed text-[color:var(--text-secondary)]">
            {isRegister ? id.auth.registerSubtitle : id.auth.loginSubtitle}
          </p>
        </div>

        {isCheckingRefresh ? (
          <div className="mt-6 rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-4 text-sm text-[color:var(--text-secondary)]">
            {id.auth.submitting}
          </div>
        ) : (
          <div className="mt-6 space-y-5">
            <AnimatePresence mode="wait">
              {activeError ? (
                <motion.div
                  key={activeError}
                  role="alert"
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, x: 0 }}
                  animate={
                    shouldReduceMotion
                      ? { opacity: 1 }
                      : { opacity: 1, x: [0, -6, 6, -4, 4, 0] }
                  }
                  exit={{ opacity: 0 }}
                  transition={{
                    duration: shouldReduceMotion ? 0.12 : 0.32,
                    ease: "easeInOut",
                  }}
                  className="flex items-start gap-2.5 rounded-[12px] border border-[color:var(--status-error-fg)]/35 bg-[color:var(--status-error-bg)] px-3.5 py-3 text-sm font-medium text-[color:var(--status-error-fg)]"
                >
                  <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words">{activeError}</span>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <a
              href={googleHref}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2.5 rounded-[12px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-4 text-sm font-semibold text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
            >
              <GoogleMark />
              <span>{id.auth.googleButton}</span>
            </a>

            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-[color:var(--border-subtle)]" />
              <span className="text-xs font-medium text-[color:var(--text-secondary)]">
                {id.auth.dividerText}
              </span>
              <span className="h-px flex-1 bg-[color:var(--border-subtle)]" />
            </div>

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {isRegister ? (
                <TextInput
                  label={id.auth.nameLabel}
                  placeholder={id.auth.namePlaceholder}
                  autoComplete="name"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (fieldErrors.name) {
                      setFieldErrors((prev) => ({ ...prev, name: undefined }));
                    }
                  }}
                  error={fieldErrors.name}
                  leadingIcon={<User size={16} />}
                  disabled={isSubmitting}
                />
              ) : null}

              <TextInput
                label={id.auth.emailLabel}
                placeholder={id.auth.emailPlaceholder}
                type="email"
                inputMode="email"
                autoComplete="email"
                spellCheck={false}
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (fieldErrors.email) {
                    setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }
                  if (formError) {
                    setFormError(null);
                  }
                }}
                error={fieldErrors.email}
                hint={id.auth.gmailRule}
                leadingIcon={<EnvelopeSimple size={16} />}
                disabled={isSubmitting}
              />

              <TextInput
                label={id.auth.passwordLabel}
                placeholder={id.auth.passwordPlaceholder}
                type={showPassword ? "text" : "password"}
                autoComplete={isRegister ? "new-password" : "current-password"}
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (fieldErrors.password) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                  if (formError) {
                    setFormError(null);
                  }
                }}
                error={fieldErrors.password}
                leadingIcon={<Lock size={16} />}
                trailingElement={
                  <button
                    type="button"
                    aria-label={showPassword ? id.auth.hidePassword : id.auth.showPassword}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="-mr-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-subtle)] hover:text-[color:var(--text-primary)]"
                  >
                    {showPassword ? (
                      <EyeSlash size={18} aria-hidden="true" />
                    ) : (
                      <Eye size={18} aria-hidden="true" />
                    )}
                  </button>
                }
                disabled={isSubmitting}
              />

              {isRegister ? (
                <TextInput
                  label={id.auth.confirmPasswordLabel}
                  placeholder={id.auth.confirmPasswordPlaceholder}
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    if (fieldErrors.confirmPassword) {
                      setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                    }
                  }}
                  error={fieldErrors.confirmPassword}
                  leadingIcon={<Lock size={16} />}
                  trailingElement={
                    <button
                      type="button"
                      aria-label={showConfirmPassword ? id.auth.hidePassword : id.auth.showPassword}
                      aria-pressed={showConfirmPassword}
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      className="-mr-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-subtle)] hover:text-[color:var(--text-primary)]"
                    >
                      {showConfirmPassword ? (
                        <EyeSlash size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </button>
                  }
                  disabled={isSubmitting}
                />
              ) : null}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                fullWidth
                isLoading={isSubmitting}
              >
                {isSubmitting
                  ? id.auth.submitting
                  : isRegister
                    ? id.auth.registerSubmit
                    : id.auth.loginSubmit}
              </Button>
            </form>

            <p className="text-center text-sm text-[color:var(--text-secondary)]">
              {isRegister ? id.auth.hasAccountPrompt : id.auth.noAccountPrompt}{" "}
              <Link
                href={switchHref}
                className="font-semibold text-[color:var(--accent-text)] underline-offset-4 hover:underline"
              >
                {isRegister ? id.auth.loginLink : id.auth.registerLink}
              </Link>
            </p>
          </div>
        )}
      </GlassCard>

      <div className="mt-5 flex flex-col items-center gap-3 text-center">
        <p className="max-w-sm text-xs leading-relaxed text-[color:var(--text-secondary)]">
          {id.hero.guestNote}
        </p>
        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-3 text-sm font-medium text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{id.auth.backToHome}</span>
        </Link>
      </div>
    </motion.div>
  );
}
