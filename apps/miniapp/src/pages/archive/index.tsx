// 往期: the reader's past fixed issues, newest first. Tap a day to read 单期.
import { useCallback, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { formatDateLabel, type IssueSummary } from "@topka/client-core";
import LoginPanel from "../../components/LoginPanel";
import { api } from "../../lib/client";
import { errorDetail, useSession } from "../../lib/session";

interface State {
  phase: "loading" | "ready" | "failed";
  archive: IssueSummary[];
  issueCount: number;
  detail: string;
}

export default function ArchivePage() {
  const session = useSession();
  const [state, setState] = useState<State>({ phase: "loading", archive: [], issueCount: 0, detail: "" });

  const load = useCallback(async () => {
    try {
      const out = await api.pastIssues();
      setState({ phase: "ready", archive: out.archive ?? [], issueCount: out.issueCount ?? 0, detail: "" });
    } catch (e) {
      setState({ phase: "failed", archive: [], issueCount: 0, detail: errorDetail(e, "翻往期失败了，请稍后再试。") });
    }
  }, []);

  useDidShow(() => {
    void load();
  });

  let body: React.ReactNode;
  if (session.kind !== "signed_in") {
    body = <LoginPanel />;
  } else if (state.phase === "loading") {
    body = (
      <View className="empty">
        <Text className="empty-title">正在翻往期……</Text>
      </View>
    );
  } else if (state.phase === "failed") {
    body = (
      <View className="empty">
        <Text className="empty-title">翻往期失败了，请稍后再试。</Text>
        <Text className="note">{state.detail}</Text>
        <Button className="btn-primary" onClick={() => void load()}>
          再试一次
        </Button>
      </View>
    );
  } else if (!state.archive.length) {
    body = (
      <View className="empty">
        <Text className="empty-title">还没有往期</Text>
        <Text className="empty-sub">每天一期，之后都会留在这里。</Text>
        <Button className="btn-primary" onClick={() => Taro.switchTab({ url: "/pages/today/index" })}>
          看今天的
        </Button>
      </View>
    );
  } else {
    body = (
      <View>
        {state.archive.map((row) => (
          <View
            key={row.date}
            className="arch-item"
            onClick={() => Taro.navigateTo({ url: `/pages/issue/index?date=${encodeURIComponent(row.date)}` })}
          >
            <View className="arch-date">
              <Text>{formatDateLabel(row.date)}</Text>
              <Text className="arch-sub">{row.no ? `No. ${String(row.no).padStart(3, "0")}` : ""}</Text>
            </View>
            <View className="arch-main">
              <Text className="arch-titles">
                {(row.titles ?? []).slice(0, 3).join(" · ") || "这一天没有出这一期"}
              </Text>
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View className="page">
      <View className="masthead">
        <Text className="page-title">往期</Text>
        <Text className="masthead-sub">{state.phase === "ready" && state.issueCount > 0 ? `共 ${state.issueCount} 期` : ""}</Text>
      </View>
      {body}
      <View className="foot">
        <Text className="foot-link" onClick={() => Taro.switchTab({ url: "/pages/today/index" })}>
          回今日
        </Text>
      </View>
    </View>
  );
}
