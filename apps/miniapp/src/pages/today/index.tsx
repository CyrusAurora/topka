// 今日: today's fixed issue (at most 3 items, fixed at 08:00 in the reader's zone).
// Tap a card to expand its summary and copy the original link; on WeChat the
// reader can also ask for tomorrow-morning's reminder (wx subscribe message).
import { useCallback, useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { formatDateLabel, toIssueView, type IssueView } from "@topka/client-core";
import IssueItem from "../../components/IssueItem";
import LoginPanel from "../../components/LoginPanel";
import { api, isWeapp } from "../../lib/client";
import { errorDetail, markSignedIn, useSession } from "../../lib/session";

type Phase = "loading" | "ready" | "failed";
interface State {
  phase: Phase;
  view: IssueView | null;
  projectsCount: number;
  detail: string;
}

export default function TodayPage() {
  const session = useSession();
  const [state, setState] = useState<State>({ phase: "loading", view: null, projectsCount: 0, detail: "" });
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [remindBusy, setRemindBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const today = await api.today();
      markSignedIn();
      setState({ phase: "ready", view: toIssueView(today), projectsCount: today.projects?.length ?? 0, detail: "" });
    } catch (e) {
      const detail = errorDetail(e, "这一期暂时打不开，请稍后再试。");
      setState({ phase: "failed", view: null, projectsCount: 0, detail });
      return;
    }
    if (isWeapp) {
      try {
        const [status, reminders] = await Promise.all([api.wechatStatus(), api.reminders()]);
        setTemplateId(reminders.templateId ?? status.reminderTemplateId ?? null);
        setPending(reminders.pending);
      } catch {
        // The reminder button is an extra; today's issue already loaded.
      }
    }
  }, []);

  useDidShow(() => {
    void load();
  });

  const signedIn = session.kind === "signed_in";
  const day = state.view?.date || formatDateLabel(new Date().toISOString().slice(0, 10));

  const onRemind = async () => {
    if (!templateId) return;
    setRemindBusy(true);
    try {
      const subscribe = Taro.requestSubscribeMessage as (o: { tmplIds: string[] }) => Promise<unknown>;
      const res = (await subscribe({ tmplIds: [templateId] })) as Record<string, string>;
      const accepted = Object.entries(res)
        .filter(([id, v]) => id === templateId && v === "accept")
        .map(([id]) => id);
      if (!accepted.length) {
        Taro.showToast({ title: "没有订上提醒，下次也可以再试", icon: "none" });
        return;
      }
      const out = await api.recordReminderGrants(accepted);
      setPending(out.pending);
      Taro.showToast({ title: "明早提醒已订上", icon: "success" });
    } catch (e) {
      Taro.showToast({ title: errorDetail(e, "订提醒失败，请稍后再试"), icon: "none" });
    } finally {
      setRemindBusy(false);
    }
  };

  let body: React.ReactNode;
  if (!signedIn) {
    body = <LoginPanel />;
  } else if (state.phase === "loading") {
    body = (
      <View className="empty">
        <Text className="empty-title">正在翻今天的这一期……</Text>
      </View>
    );
  } else if (state.phase === "failed") {
    body = (
      <View className="empty">
        <Text className="empty-title">这一期暂时打不开，请稍后再试。</Text>
        <Text className="note">{state.detail}</Text>
        <Button className="btn-primary" onClick={() => void load()}>
          再试一次
        </Button>
      </View>
    );
  } else if (!state.view || !state.view.items.length) {
    body =
      state.projectsCount === 0 ? (
        <View className="empty">
          <Text className="empty-title">你想跟踪什么？</Text>
          <Text className="empty-sub">说一个方向，每天早上 8:00 给你 3 件最该知道的事。</Text>
          <Button
            className="btn-primary"
            onClick={() => Taro.switchTab({ url: "/pages/projects/index" })}
          >
            去项目里说一句
          </Button>
        </View>
      ) : (
        <View className="empty">
          <Text className="empty-title">{state.view ? "今天没有值得打扰你的" : "第一期正在准备"}</Text>
          <Text className="empty-sub">
            {state.view ? "关注的来源里没有达到重要更新条件的新内容。明早 8:00 更新。" : "有了新进展就会出现在这里，之后每天早上 8:00 更新。"}
          </Text>
        </View>
      );
  } else {
    body = (
      <View>
        {state.view.items.slice(0, 3).map((item, i) => (
          <IssueItem key={item.id} item={item} index={i} />
        ))}
      </View>
    );
  }

  return (
    <View className="page">
      <View className="masthead">
        <Text className="masthead-date">{formatDateLabel(day)}</Text>
        <Text className="masthead-no">{state.view?.no ? `No. ${String(state.view.no).padStart(3, "0")}` : ""}</Text>
      </View>
      {body}
      {signedIn && isWeapp && templateId ? (
        <View>
          <Button className="btn-ghost remind-btn" loading={remindBusy} disabled={remindBusy} onClick={() => void onRemind()}>
            明早提醒我{pending !== null && pending > 0 ? `（还有 ${pending} 次待发）` : ""}
          </Button>
        </View>
      ) : null}
      <View className="foot">
        <Text className="foot-note">明早 8:00 更新</Text>
        <Text className="foot-link" onClick={() => Taro.switchTab({ url: "/pages/archive/index" })}>
          往期
        </Text>
      </View>
    </View>
  );
}
