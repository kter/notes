/**
 * ユーザーの位置情報を取得し、Open-Meteo API から現在の気象情報を取得して表示するウィジェット。
 * 30 分ごとに天気を自動更新し、ホバー時にツールチップで詳細を表示する。
 *
 * 主なエクスポート:
 * - WeatherWidget: 現在気温と天気アイコンを表示するコンポーネント
 *
 * 呼び出し関係: EditorStatusBar から使用される。
 */
"use client";

import { memo, useSyncExternalStore } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

const CONSENT_KEY = "weather-geolocation-consent";

type WeatherState =
  | { status: "idle" | "loading" | "error" | "consent-needed" }
  | { status: "success"; temperature: number; weatherCode: number; updatedAt: Date };

type WeatherConditionKey =
  | "clearSky"
  | "mainlyClear"
  | "partlyCloudy"
  | "overcast"
  | "fog"
  | "drizzle"
  | "rain"
  | "snow"
  | "rainShowers"
  | "thunderstorm"
  | "unknown";

// WMO 天気コードから絵文字と翻訳キーへのマッピング
const WMO_MAP: Record<number, { emoji: string; labelKey: WeatherConditionKey }> = {
  0:  { emoji: "☀️",  labelKey: "clearSky" },
  1:  { emoji: "🌤️", labelKey: "mainlyClear" },
  2:  { emoji: "⛅",  labelKey: "partlyCloudy" },
  3:  { emoji: "☁️",  labelKey: "overcast" },
  45: { emoji: "🌫️", labelKey: "fog" },
  48: { emoji: "🌫️", labelKey: "fog" },
  51: { emoji: "🌦️", labelKey: "drizzle" },
  53: { emoji: "🌦️", labelKey: "drizzle" },
  55: { emoji: "🌦️", labelKey: "drizzle" },
  61: { emoji: "🌧️", labelKey: "rain" },
  63: { emoji: "🌧️", labelKey: "rain" },
  65: { emoji: "🌧️", labelKey: "rain" },
  71: { emoji: "❄️",  labelKey: "snow" },
  73: { emoji: "❄️",  labelKey: "snow" },
  75: { emoji: "❄️",  labelKey: "snow" },
  80: { emoji: "🌦️", labelKey: "rainShowers" },
  81: { emoji: "🌦️", labelKey: "rainShowers" },
  82: { emoji: "🌦️", labelKey: "rainShowers" },
  95: { emoji: "⛈️",  labelKey: "thunderstorm" },
  96: { emoji: "⛈️",  labelKey: "thunderstorm" },
  99: { emoji: "⛈️",  labelKey: "thunderstorm" },
};

/** WMO 天気コードに対応する絵文字と翻訳キーを返す。未知のコードは "❓" / "unknown" にフォールバックする。 */
function getWeatherInfo(code: number): { emoji: string; labelKey: WeatherConditionKey } {
  return WMO_MAP[code] ?? { emoji: "❓", labelKey: "unknown" };
}

const idleWeather: WeatherState = { status: "idle" };
let weatherState: WeatherState = idleWeather;
const weatherListeners = new Set<() => void>();
let stopWeather: (() => void) | undefined;

function setWeatherState(state: WeatherState) {
  weatherState = state;
  weatherListeners.forEach((notify) => notify());
}

function startWeather() {
  if (!navigator.geolocation) {
    setWeatherState({ status: "error" });
    return;
  }

  let stopped = false;
  let request: AbortController | undefined;
  let refresh: ReturnType<typeof setInterval> | undefined;
  stopWeather = () => {
    stopped = true;
    request?.abort();
    clearInterval(refresh);
  };
  setWeatherState({ status: "loading" });

  const fetchWeather = async (lat: number, lon: number) => {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    setWeatherState({ status: "loading" });

    try {
      const response = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weathercode&temperature_unit=celsius`,
        { signal: controller.signal }
      );
      if (!response.ok) throw new Error("weather fetch failed");
      const data = await response.json();
      if (controller.signal.aborted) return;

      setWeatherState({
        status: "success",
        temperature: data.current.temperature_2m,
        weatherCode: data.current.weathercode,
        updatedAt: new Date(),
      });
    } catch {
      if (!controller.signal.aborted) setWeatherState({ status: "error" });
    }
  };

  navigator.geolocation.getCurrentPosition(
    ({ coords: { latitude, longitude } }) => {
      if (stopped) return;
      void fetchWeather(latitude, longitude);
      refresh = setInterval(() => void fetchWeather(latitude, longitude), 30 * 60 * 1000);
    },
    () => {
      if (!stopped) setWeatherState({ status: "error" });
    },
    { timeout: 10_000 }
  );
}

function subscribeToWeather(notify: () => void) {
  weatherListeners.add(notify);
  if (weatherState.status === "idle") {
    if (localStorage.getItem(CONSENT_KEY) === "granted") {
      startWeather();
    } else {
      setWeatherState({ status: "consent-needed" });
    }
  }

  return () => {
    weatherListeners.delete(notify);
    if (weatherListeners.size > 0) return;

    // React can replace every widget in the same commit (e.g. when switching notes).
    queueMicrotask(() => {
      if (weatherListeners.size > 0) return;
      stopWeather?.();
      stopWeather = undefined;
      weatherState = idleWeather;
    });
  };
}

function grantConsent() {
  if (weatherState.status !== "consent-needed") return;
  localStorage.setItem(CONSENT_KEY, "granted");
  startWeather();
}

/**
 * 天気情報をコンパクトに表示するウィジェット。
 * 未同意の場合は位置情報の用途を説明するチップを表示し、同意後に天気データを取得・表示する。
 * 取得成功時のみ気温を描画し、ホバーでツールチップに詳細（気温・天気状況・最終更新時刻）を表示する。
 */
export const WeatherWidget = memo(function WeatherWidget() {
  const { t } = useTranslation();
  const state = useSyncExternalStore(subscribeToWeather, () => weatherState, () => idleWeather);

  if (state.status === "consent-needed") {
    return (
      <Dialog>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            className="h-auto gap-1 bg-accent/50 px-2 py-1 font-mono text-xs text-muted-foreground"
            aria-label={t("weather.locationConsent")}
            data-testid="weather-consent-chip"
          >
            <span aria-hidden="true">📍 ?</span>
          </Button>
        </DialogTrigger>
        <DialogContent showCloseButton={false}>
          <DialogTitle>{t("weather.locationConsent")}</DialogTitle>
          <DialogDescription>{t("weather.locationDescription")}</DialogDescription>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">{t("common.cancel")}</Button>
            </DialogClose>
            <Button onClick={grantConsent} data-testid="weather-consent-allow">
              {t("weather.allowLocation")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  if (state.status !== "success") {
    return null;
  }

  const { temperature, weatherCode, updatedAt } = state;
  const { emoji, labelKey } = getWeatherInfo(weatherCode);
  const conditionLabel = t(`weather.condition.${labelKey}` as Parameters<typeof t>[0]);

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            className="flex items-center gap-1.5 text-xs font-mono cursor-help bg-accent/50 hover:bg-accent px-2 py-1 rounded-md transition-colors"
            data-testid="weather-widget"
          >
            <span>{emoji}</span>
            <span className="text-muted-foreground">{Math.round(temperature)}°</span>
          </div>
        </TooltipTrigger>
        <TooltipContent align="center" sideOffset={5}>
          <div className="space-y-1 text-sm font-sans">
            <p className="font-semibold">{t("weather.title")}</p>
            <p>{conditionLabel}</p>
            <p className="text-muted-foreground">
              {t("weather.temperature")}: {Math.round(temperature)}°C
            </p>
            <p className="text-muted-foreground text-xs">
              {t("weather.lastUpdated")}:{" "}
              {updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </p>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
});
