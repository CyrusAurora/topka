// 单期: one past issue by date (往期 → 单期). Same cards as 今日.
import { useCallback, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import { ApiError, formatDateLabel, toIssueView, type IssueView } from "@topka/client-core";
import IssueItem from "../../components/IssueItem";
import LoginPanel from "../../components/LoginPanel";
import { api } from "../../lib/client";
import { errorDetail, useSession } from "../../lib/session";

type Phase = "loading" | "ready" | "failed" | "not-found";
interface State {
  phase: Phase;
  view: IssueView | null;
  detail: string;
}

export default function IssuePage() {
  const session = useSession();
  const router = useRouter();
  const date = String(router.params.date ?? "");
  const [state, setState] = useState<State>({ phase: "loading", view: null, detail: "" });

  const load = useCallback(async () => {
    if (!date) {
      setState({ phase: "not-found", view: null, detail: "" });
      return;
    }
    setState((cur) => ({ phase: "loading", view: null, detail: cur.detail }));
    try {
      const out = await api.issue(date);
      setState({ phase: "ready", view: toIssueView(out.issue), detail: "" });
    } catch (e) {
      const detail = errorDetail(e, "这一期暂时打不开，请稍后再试。");
      const notFound = e instanceof ApiError && e.status === 404;
      setState({ phase: notFound ? "not-found" : "failed", view: null, detail });
    }
  }, [date]);

  useDidShow(() => {
    void load();
  });

  let body: React.ReactNode;
  if (session.kind !== "signed_in") {
    body = <LoginPanel />;
  } else if (state.phase === "loading") {
    body = (
      <View className="empty">
        <Text className="empty-title">正在翻这一期……</Text>
      </View>
    );
  } else if (state.phase === "not-found") {
    body = (
      <View className="empty">
        <Text className="empty-title">这一天没有你的这一期。</Text>
        <Text className="empty-sub">那天没有够格的内容。</Text>
      </View>
    );
  } else if (state.phase === "failed" || !state.view) {
    body = (
      <View className="empty">
        <Text className="empty-title">这一期暂时打不开，请稍后再试。</Text>
        <Text className="note">{state.detail}</Text>
        <Button className="btn-primary" onClick={() => void load()}>
          再试一次
        </Button>
      </View>
    );
  } else if (!state.view.items.length) {
    body = (
      <View className="empty">
        <Text className="empty-title">这一天没有出这一期</Text>
        <Text className="empty-sub">没有内容的一天不占一期。</Text>
      </View>
    );
  } else {
    body = (
      <View>
        {state.view.items.map((item, i) => (
          <IssueItem key={item.id} item={item} index={i} />
        ))}
      </View>
    );
  }

  return (
    <View className="page">
      <View className="masthead">
        <Text className="masthead-date">{formatDateLabel(date || state.view?.date || "")}</Text>
        <Text className="masthead-no">{state.view?.no ? `No. ${String(state.view.no).padStart(3, "0")}` : ""}</Text>
      </View>
      {body}
      <View className="foot">
        <Text className="foot-link" onClick={() => Taro.switchTab({ url: "/pages/archive/index" })}>
          回往期列表
        </Text>
      </View>
    </View>
  );
}
