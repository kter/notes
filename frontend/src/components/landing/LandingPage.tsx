/**
 * 未ログインユーザー向けのランディングページ。
 * アプリの機能紹介とサインイン・登録への導線を提供する。
 *
 * 主なエクスポート:
 * - LandingPage: トップレベルのランディングページコンポーネント
 *
 * 呼び出し関係: app/page.tsx などルートページから使用される。
 */
"use client";

import { Button } from "@/components/ui/button";
import { 
  FileTextIcon, 
  SparklesIcon, 
  FolderIcon, 
  MessageSquareIcon,
  ArrowRightIcon 
} from "lucide-react";
import Link from "next/link";
import { useTranslation } from "@/hooks/useTranslation";

export function LandingPage() {
  const { t } = useTranslation();

  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-900">
      {/* Header */}
      <header className="container mx-auto px-6 py-6">
        <nav className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileTextIcon className="h-8 w-8 text-primary" />
            <span className="text-xl font-bold">{t("landing.appName")}</span>
          </div>
          <div className="flex items-center gap-1 sm:gap-4">
            <Button asChild variant="ghost" className="max-sm:px-2" data-testid="landing-header-login-button">
              <Link href="/login">{t("auth.signIn")}</Link>
            </Button>
            <Button asChild className="max-sm:px-2" data-testid="landing-header-register-button">
              <Link href="/register">{t("landing.getStarted")}</Link>
            </Button>
          </div>
        </nav>
      </header>

      {/* Hero Section */}
      <main className="container mx-auto px-6 py-20">
        <div className="text-center max-w-3xl mx-auto">
          <h1 className="text-4xl sm:text-5xl md:text-6xl wrap-anywhere font-bold mb-6 bg-gradient-to-r from-white to-zinc-400 bg-clip-text text-transparent">
            {t("landing.heroTitle")}
          </h1>
          <p className="text-xl text-muted-foreground mb-8">
            {t("landing.heroDescription")}
          </p>
          <div className="flex flex-wrap gap-4 justify-center">
            <Button asChild size="lg" className="gap-2" data-testid="landing-hero-register-button">
              <Link href="/register">
                {t("landing.startFree")}
                <ArrowRightIcon className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline" data-testid="landing-hero-login-button">
              <Link href="/login">{t("auth.signIn")}</Link>
            </Button>
          </div>
        </div>

        {/* Features Grid */}
        <div className="grid md:grid-cols-3 gap-8 mt-24">
          <FeatureCard
            icon={<FolderIcon className="h-8 w-8" />}
            title={t("landing.foldersTitle")}
            description={t("landing.foldersDescription")}
          />
          <FeatureCard
            icon={<SparklesIcon className="h-8 w-8" />}
            title={t("landing.summaryTitle")}
            description={t("landing.summaryDescription")}
          />
          <FeatureCard
            icon={<MessageSquareIcon className="h-8 w-8" />}
            title={t("landing.chatTitle")}
            description={t("landing.chatDescription")}
          />
        </div>
      </main>

      {/* Footer */}
      <footer className="container mx-auto px-6 py-8 mt-20 border-t border-border/50">
        <p className="text-center text-muted-foreground text-sm">
          {t("landing.footer")}
        </p>
      </footer>
    </div>
  );
}

/**
 * 機能紹介カード。アイコン・タイトル・説明文を受け取り、グリッド内の一要素として描画する。
 */
function FeatureCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="p-6 rounded-xl bg-zinc-800/50 border border-zinc-700/50 hover:border-zinc-600/50 transition-colors">
      <div className="text-primary mb-4">{icon}</div>
      <h2 className="text-lg font-semibold mb-2">{title}</h2>
      <p className="text-muted-foreground">{description}</p>
    </div>
  );
}
