import type { ErrorCode } from "@/lib/errors";
import { id } from "@/lib/i18n/id";

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

export function sanitizeNextPath(rawNext: string | null | undefined): string {
  if (!rawNext) {
    return "/";
  }

  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed === "/api" ||
    trimmed.startsWith("/api/") ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return "/";
  }

  return trimmed;
}

export function isGmailEmailClient(rawEmail: string): boolean {
  const email = rawEmail.trim().toLowerCase();
  const atIndex = email.indexOf("@");
  if (atIndex <= 0 || atIndex !== email.lastIndexOf("@")) {
    return false;
  }

  const localPart = email.slice(0, atIndex);
  const domainPart = email.slice(atIndex + 1);
  if (!localPart || /\s/.test(localPart)) {
    return false;
  }

  return GMAIL_DOMAINS.has(domainPart);
}

export function resolveErrorMessage(code: string | null | undefined, fallback?: string): string {
  if (code && Object.prototype.hasOwnProperty.call(id.errors, code)) {
    return id.errors[code as ErrorCode];
  }
  return fallback ?? id.errors.INTERNAL_ERROR;
}

export function isSafeHttpsUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) {
    return false;
  }

  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:";
  } catch (error) {
    if (error instanceof TypeError) {
      return false;
    }
    throw error;
  }
}
