/**
 * ユーザー登録ページ。メール確認コードが必要な Cognito サインアップフローを2ステップで処理する。
 *
 * 主なエクスポート:
 * - RegisterPage: 登録フォームページコンポーネント
 *
 * 呼び出し関係: Next.js App Router の `/register` ルート (app/register/page.tsx)。
 */
"use client";

import { logger } from "@/lib/logger";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth-context";
import { FileTextIcon, Loader2Icon } from "lucide-react";
import { isDevAuthBypass } from "@/lib/dev-bypass";
import { useTranslation } from "@/hooks/useTranslation";

type Step = "register" | "confirm";

/**
 * 登録フォームコンポーネント。"register" と "confirm" の2ステップを step state で管理する。
 * signUp が needsConfirmation を返した場合は確認コード入力画面へ遷移し、コード確認後に自動サインインしてルートへリダイレクトする。
 */
export default function RegisterPage() {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmationCode, setConfirmationCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { signUp, confirmSignUp, signIn } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (isDevAuthBypass) router.replace("/");
  }, [router]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(t("auth.passwordsDoNotMatch"));
      return;
    }

    if (password.length < 8) {
      setError(t("auth.passwordTooShort"));
      return;
    }

    setIsLoading(true);

    try {
      const result = await signUp(email, password);
      if (result.needsConfirmation) {
        setStep("confirm");
      } else {
        await signIn(email, password);
        router.push("/");
      }
    } catch (err) {
      logger.error("Registration failed", err);
      if (err instanceof Error && err.name === "UsernameExistsException") {
        setError(t("auth.accountExists"));
      } else if (err instanceof Error && err.name === "InvalidPasswordException") {
        setError(t("auth.passwordRequirements"));
      } else {
        setError(t("auth.registrationFailed"));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);

    try {
      await confirmSignUp(email, confirmationCode);
      await signIn(email, password);
      router.push("/");
    } catch (err) {
      logger.error("Sign up confirmation failed", err);
      if (err instanceof Error && err.name === "CodeMismatchException") {
        setError(t("auth.invalidCode"));
      } else if (err instanceof Error && err.name === "ExpiredCodeException") {
        setError(t("auth.expiredCode"));
      } else {
        setError(t("auth.confirmationFailed"));
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-900">
      <div className="w-full max-w-md p-8">
        {/* Logo */}
        <div className="flex items-center justify-center gap-2 mb-8">
          <FileTextIcon className="h-10 w-10 text-primary" />
          <span className="text-2xl font-bold">{t("landing.appName")}</span>
        </div>

        {/* Form Card */}
        <div className="bg-zinc-800/50 rounded-xl border border-zinc-700/50 p-8">
          {step === "register" ? (
            <>
              <h1 className="text-2xl font-bold text-center mb-2">{t("auth.createAccountTitle")}</h1>
              <p className="text-muted-foreground text-center mb-6">
                {t("auth.registrationDescription")}
              </p>

              <form onSubmit={handleRegister} className="space-y-4">
                <div>
                  <label htmlFor="email" className="block text-sm font-medium mb-2">
                    {t("auth.email")}
                  </label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={isLoading}
                    data-testid="register-email-input"
                  />
                </div>

                <div>
                  <label htmlFor="password" className="block text-sm font-medium mb-2">
                    {t("auth.password")}
                  </label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={isLoading}
                    data-testid="register-password-input"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    {t("auth.passwordRequirements")}
                  </p>
                </div>

                <div>
                  <label htmlFor="confirmPassword" className="block text-sm font-medium mb-2">
                    {t("auth.confirmPassword")}
                  </label>
                  <Input
                    id="confirmPassword"
                    type="password"
                    placeholder="••••••••"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    disabled={isLoading}
                    data-testid="register-confirm-password-input"
                  />
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm">
                    {error}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={isLoading} data-testid="register-submit-button">
                  {isLoading ? (
                    <>
                      <Loader2Icon className="h-4 w-4 animate-spin mr-2" />
                      {t("auth.creatingAccount")}
                    </>
                  ) : (
                    t("auth.createAccount")
                  )}
                </Button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-bold text-center mb-2">{t("auth.verifyEmail")}</h1>
              <p className="text-muted-foreground text-center mb-6">
                {t("auth.codeSent").replace("{email}", () => email)}
              </p>

              <form onSubmit={handleConfirm} className="space-y-4">
                <div>
                  <label htmlFor="code" className="block text-sm font-medium mb-2">
                    {t("auth.verificationCode")}
                  </label>
                  <Input
                    id="code"
                    type="text"
                    placeholder="123456"
                    value={confirmationCode}
                    onChange={(e) => setConfirmationCode(e.target.value)}
                    required
                    disabled={isLoading}
                    className="text-center text-2xl tracking-widest"
                    data-testid="register-verification-code-input"
                  />
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-sm">
                    {error}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={isLoading} data-testid="register-verify-button">
                  {isLoading ? (
                    <>
                      <Loader2Icon className="h-4 w-4 animate-spin mr-2" />
                      {t("auth.verifying")}
                    </>
                  ) : (
                    t("auth.verifyAndSignIn")
                  )}
                </Button>
              </form>
            </>
          )}

          <div className="mt-6 text-center text-sm">
            <span className="text-muted-foreground">{t("auth.alreadyHaveAccount")} </span>
            <Link href="/login" className="text-primary hover:underline">
              {t("auth.signIn")}
            </Link>
          </div>
        </div>

        <div className="mt-4 text-center">
          <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">
            {t("auth.backHome")}
          </Link>
        </div>
      </div>
    </div>
  );
}
