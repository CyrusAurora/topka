// Shared top bar: fixed on the paper ground, beside the WeChat capsule on weapp
// (status-bar / capsule metrics in device px, passed as inline styles so Taro's
// px unit conversion never scales them) and a clean 48px bar on H5. The spacer
// below keeps page content clear of the fixed bar.
import { useMemo } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { isWeapp } from "../lib/client";
import { useStrings } from "../lib/i18n";

interface NavMetrics {
  statusBarHeight: number;
  contentHeight: number;
  padRight: number;
  totalHeight: number;
}

export function navMetrics(): NavMetrics {
  let statusBarHeight = 0;
  let contentHeight = 48;
  let padRight = 0;
  if (isWeapp) {
    try {
      const taro = Taro as unknown as {
        getWindowInfo?: () => { statusBarHeight?: number; windowWidth?: number };
        getSystemInfoSync: () => { statusBarHeight?: number; windowWidth?: number };
        getMenuButtonBoundingClientRect?: () => { top: number; height: number; left: number } | null;
      };
      const info = taro.getWindowInfo ? taro.getWindowInfo() : taro.getSystemInfoSync();
      statusBarHeight = info?.statusBarHeight ?? 0;
      const windowWidth = info?.windowWidth ?? 375;
      try {
        const cap = taro.getMenuButtonBoundingClientRect?.();
        if (cap && cap.height > 0) {
          const topGap = Math.max(0, cap.top - statusBarHeight);
          contentHeight = cap.height + topGap * 2;
          padRight = Math.max(0, windowWidth - cap.left);
        }
      } catch {
        // No capsule metrics this host: keep the default content height.
      }
    } catch {
      // Fall through to the default metrics.
    }
  }
  return { statusBarHeight, contentHeight, padRight, totalHeight: statusBarHeight + contentHeight };
}

export default function NavBar({
  mode = "tabs",
  active = "today",
  title,
}: {
  mode?: "tabs" | "back";
  active?: "today" | "chat";
  title?: string;
}) {
  const t = useStrings();
  const metrics = useMemo(navMetrics, []);

  const go = (to: "today" | "chat") => {
    if (mode !== "tabs" || active === to) return;
    const url = to === "today" ? "/pages/today/index" : "/pages/chat/index";
    void Taro.reLaunch({ url }).catch(() => undefined);
  };

  const back = async () => {
    try {
      await Taro.navigateBack();
    } catch {
      await Taro.reLaunch({ url: "/pages/today/index" }).catch(() => undefined);
    }
  };

  return (
    <View>
      <View className={mode === "tabs" && active === "chat" ? "navbar" : "navbar navbar-guard"}>
        <View
          className="navbar-row"
          style={{
            paddingTop: metrics.statusBarHeight,
            height: metrics.contentHeight,
            ...(metrics.padRight > 0 ? { paddingRight: metrics.padRight } : {}),
          }}
        >
          {mode === "back" ? (
            <>
              <View className="nav-back" onClick={() => void back()}>
                <View className="nav-chev" />
              </View>
              {title ? <Text className="nav-title">{title}</Text> : null}
            </>
          ) : (
            <>
              <Text className={`nav-tab${active === "today" ? " on" : ""}`} onClick={() => go("today")}>
                {t.navToday}
              </Text>
              <Text className={`nav-tab${active === "chat" ? " on" : ""}`} onClick={() => go("chat")}>
                {t.navChat}
              </Text>
            </>
          )}
        </View>
      </View>
      <View className="nav-spacer" style={{ height: metrics.totalHeight }} />
    </View>
  );
}
