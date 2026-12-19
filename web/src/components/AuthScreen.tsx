import { useState } from "react";
import type { FormEvent } from "react";
import { Briefcase, Eye, EyeOff, Loader2, Moon, Sun } from "lucide-react";
import type { ResolvedTheme } from "../theme.ts";
import { AlertBanner } from "./ui/AlertBanner.tsx";
import { Button } from "./ui/Button.tsx";
import { Field, inputClassName } from "./ui/Field.tsx";

export interface AuthScreenProps {
  mode: "loading" | "error" | "signed-out";
  identifier: string;
  password: string;
  busy: boolean;
  statusMessage: string;
  statusError: boolean;
  resolvedTheme: ResolvedTheme;
  onChangeIdentifier: (value: string) => void;
  onChangePassword: (value: string) => void;
  onSubmitSignIn: (event: FormEvent<HTMLFormElement>) => void;
  onRetrySession: () => void;
  onToggleTheme: () => void;
}

export function AuthScreen({
  mode,
  identifier,
  password,
  busy,
  statusMessage,
  statusError,
  resolvedTheme,
  onChangeIdentifier,
  onChangePassword,
  onSubmitSignIn,
  onRetrySession,
  onToggleTheme,
}: AuthScreenProps) {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-surface-canvas px-4 py-12 text-ink-primary">
      <div className="absolute right-4 top-4">
        <Button
          variant="ghost"
          size="icon"
          aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          onClick={onToggleTheme}
        >
          {resolvedTheme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </div>

      <main className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface-card p-7 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-contrast shadow-xs">
            <Briefcase className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-ink-primary">Job Search</h1>
            <p className="text-xs text-ink-secondary">Personal job-search workspace</p>
          </div>
        </div>

        {mode === "loading" && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2.5 py-6 text-sm text-ink-secondary"
          >
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
            <span>Checking session…</span>
          </div>
        )}

        {mode === "error" && (
          <div className="space-y-4">
            <AlertBanner variant="error">{statusMessage}</AlertBanner>
            <Button variant="primary" onClick={onRetrySession}>
              Try again
            </Button>
          </div>
        )}

        {mode === "signed-out" && (
          <form className="space-y-4" onSubmit={onSubmitSignIn}>
            {statusMessage !== "" && (
              <AlertBanner variant={statusError ? "error" : "info"}>{statusMessage}</AlertBanner>
            )}

            <Field htmlFor="identifier" label="Username or email">
              <input
                id="identifier"
                name="identifier"
                autoComplete="username"
                className={inputClassName(false)}
                value={identifier}
                onChange={(event) => onChangeIdentifier(event.target.value)}
                required
              />
            </Field>

            <Field htmlFor="password" label="Password">
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className={inputClassName(false, "pr-10")}
                  value={password}
                  onChange={(event) => onChangePassword(event.target.value)}
                  required
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((current) => !current)}
                  className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-subtle hover:text-ink-primary"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </Field>

            <Button type="submit" variant="primary" loading={busy} className="w-full">
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
