"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ErrorCode } from "@/lib/errors";
import { id } from "@/lib/i18n/id";
import type { AuthUser } from "@/lib/types/domain";
import { resolveErrorMessage } from "./redirect";

export interface AuthActionSuccess {
  ok: true;
  user: AuthUser;
}

export interface AuthActionFailure {
  ok: false;
  code: ErrorCode | "NETWORK_ERROR";
  message: string;
}

export type AuthActionResult = AuthActionSuccess | AuthActionFailure;

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  name?: string;
  email: string;
  password: string;
}

export interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  refreshSession: () => Promise<AuthUser | null>;
  loginWithPassword: (payload: LoginPayload) => Promise<AuthActionResult>;
  registerWithPassword: (payload: RegisterPayload) => Promise<AuthActionResult>;
  logout: () => Promise<void>;
  setUser: (user: AuthUser | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface ApiErrorShape {
  error?: {
    code?: string;
    message?: string;
  };
}

interface AuthUserResponseShape {
  user?: AuthUser;
}

// Single-flight promise prevents concurrent /api/auth/refresh calls from triggering reuse revocation.
let inFlightRefreshPromise: Promise<AuthUser | null> | null = null;
let authSessionVersion = 0;

async function parseJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

function runSingleFlightRefresh(): Promise<AuthUser | null> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = (async () => {
    try {
      const response = await fetch("/api/auth/refresh", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        return null;
      }
      const data = await parseJsonSafe<AuthUserResponseShape>(response);
      if (data?.user) {
        authSessionVersion += 1;
        return data.user;
      }
      return null;
    } catch (error) {
      if (error instanceof TypeError) {
        return null;
      }
      throw error;
    } finally {
      inFlightRefreshPromise = null;
    }
  })();

  return inFlightRefreshPromise;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const isMountedRef = useRef<boolean>(true);

  const setUser = useCallback((nextUser: AuthUser | null) => {
    authSessionVersion += 1;
    if (isMountedRef.current) {
      setUserState(nextUser);
    }
  }, []);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    const refreshedUser = await runSingleFlightRefresh();
    if (isMountedRef.current) {
      setUserState(refreshedUser);
      setIsLoading(false);
    }
    return refreshedUser;
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    const startVersion = authSessionVersion;

    void (async () => {
      let response: Response;
      try {
        response = await fetch("/api/auth/me", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (error instanceof TypeError) {
          if (!controller.signal.aborted && isMountedRef.current) {
            setIsLoading(false);
          }
          return;
        }
        throw error;
      }

      if (controller.signal.aborted || !isMountedRef.current) {
        return;
      }

      // Skip updating if another login, logout, or refresh already resolved while /me was in flight.
      if (authSessionVersion !== startVersion) {
        setIsLoading(false);
        return;
      }

      if (response.status === 401) {
        const refreshedUser = await runSingleFlightRefresh();
        if (!controller.signal.aborted && isMountedRef.current) {
          setUserState(refreshedUser);
          setIsLoading(false);
        }
        return;
      }

      if (!response.ok) {
        setIsLoading(false);
        return;
      }

      const data = await parseJsonSafe<AuthUserResponseShape>(response);
      if (!controller.signal.aborted && isMountedRef.current && authSessionVersion === startVersion) {
        const loadedUser = data?.user ?? null;
        setUserState(loadedUser);
        setIsLoading(false);
      }
    })();

    return () => {
      isMountedRef.current = false;
      controller.abort();
    };
  }, []);

  const loginWithPassword = useCallback(
    async (payload: LoginPayload): Promise<AuthActionResult> => {
      let response: Response;
      try {
        response = await fetch("/api/auth/login", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (error) {
        if (error instanceof TypeError) {
          return {
            ok: false,
            code: "NETWORK_ERROR",
            message: id.errors.INTERNAL_ERROR,
          };
        }
        throw error;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorShape>(response);
        const rawCode = errorBody?.error?.code;
        return {
          ok: false,
          code: (rawCode as ErrorCode | undefined) ?? "INTERNAL_ERROR",
          message: resolveErrorMessage(rawCode),
        };
      }

      const data = await parseJsonSafe<AuthUserResponseShape>(response);
      if (!data?.user) {
        return {
          ok: false,
          code: "INTERNAL_ERROR",
          message: id.errors.INTERNAL_ERROR,
        };
      }

      setUser(data.user);
      if (isMountedRef.current) {
        setIsLoading(false);
      }

      return { ok: true, user: data.user };
    },
    [setUser]
  );

  const registerWithPassword = useCallback(
    async (payload: RegisterPayload): Promise<AuthActionResult> => {
      let response: Response;
      try {
        response = await fetch("/api/auth/register", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (error) {
        if (error instanceof TypeError) {
          return {
            ok: false,
            code: "NETWORK_ERROR",
            message: id.errors.INTERNAL_ERROR,
          };
        }
        throw error;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorShape>(response);
        const rawCode = errorBody?.error?.code;
        return {
          ok: false,
          code: (rawCode as ErrorCode | undefined) ?? "INTERNAL_ERROR",
          message: resolveErrorMessage(rawCode),
        };
      }

      const data = await parseJsonSafe<AuthUserResponseShape>(response);
      if (!data?.user) {
        return {
          ok: false,
          code: "INTERNAL_ERROR",
          message: id.errors.INTERNAL_ERROR,
        };
      }

      setUser(data.user);
      if (isMountedRef.current) {
        setIsLoading(false);
      }

      return { ok: true, user: data.user };
    },
    [setUser]
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
    } finally {
      setUser(null);
    }
  }, [setUser]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      refreshSession,
      loginWithPassword,
      registerWithPassword,
      logout,
      setUser,
    }),
    [user, isLoading, refreshSession, loginWithPassword, registerWithPassword, logout, setUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}
