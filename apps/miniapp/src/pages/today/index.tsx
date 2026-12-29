// 今日: today's fixed issue (at most 3 items, fixed at 08:00 in the reader's zone).
// Masthead + hairline-separated items; tapping a row expands it and marks it read.
// Signed-out readers get the inline editorial sign-in panel instead.
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { toIssueView, type IssueView } from "@topka/client-core";
import IssueItem from "../../components/IssueItem";
import LoginPanel from "../../components/LoginPanel";
import Masthead, { projectLabelOf, todayLocalISODate } from "../../components/Masthead";
import NavBar from "../../components/NavBar";
import { api, isWeapp } from "../../lib/client";
import { loadLocaleFromMe, useStrings } from "../../lib/i18n";
import { goArchive, goChat } from "../../lib/nav";
import { errorDetail, markSignedIn, useSession, sessionNow } from "../../lib/session";

type Phase = "loading" | "ready" | "failed";
interface State {
  phase: Phase;
  view: IssueView | null;
  projectTargets: string[];
  detail: string;
}

const SKELETON = [1, 2, 3];

export default function TodayPage() {
  const session = useSession();
  const t = useStrings();
  const [state, setState] = useState<State>({ phase: "loading", view: null, projectTargets: [], detail: "" });
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [bound, setBound] = useState(false);
  const [pending, setPending] = useState<number | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [remindBusy, setRemindBusy] = useState(false);

  const load = useCallback(async () => {
    let today;
    try {
      today = await api.today();
    } catch (e) {
      setState((cur) => ({ ...cur, phase: "failed", detail: errorDetail(e, t.failedTitle) }));
      return;
    }
    markSignedIn();
    void loadLocaleFromMe();
    const targets = (today.projects ?? []).map((p) => p.target);
    setState({ phase: "ready", view: toIssueView(today, today.opened), projectTargets: targets, detail: "" });
    // Reminder state is an extra on top of the issue; a failure only hides the button.
    try {
      const [status, reminders] = await Promise.all([
        api.wechatStatus().catch(() => null),
        api.reminders().catch(() => null),
      ]);
      setTemplateId(reminders?.templateId ?? status?.reminderTemplateId ?? null);
      setBound(reminders?.bound ?? false);
      setPending(reminders?.pending ?? null);
    } catch {
      // ignore: the issue already loaded
    }
  }, [t]);

  useEffect(() => {
    if (session.kind === "signed_in") void load();
  }, [session.kind, load]);

  useDidShow(() => {
    if (sessionNow().kind === "signed_in") void load();
  });

  const signedIn = session.kind === "signed_in";
  const loading = session.kind === "loading" || (signedIn && state.phase === "loading");
  const view = state.view;
  const targets = state.projectTargets;
  const projectLabel = projectLabelOf(targets, t.projectsCount);
  const multi = targets.length > 1;
  const dayISO = view?.date || todayLocalISODate();
  const reminderSet = subscribed || (pending !== null && pending > 0);
  const showRemind = Boolean(templateId) || (isWeapp && bound);

  const onRemind = async () => {
    if (remindBusy) return;
    if (!isWeapp) {
      Taro.showToast({ title: t.remindH5, icon: "none" });
      return;
    }
    if (!templateId) {
      Taro.showToast({ title: t.reminderSet, icon: "none" });
      return;
    }
    setRemindBusy(true);
    try {
      const subscribe = Taro.requestSubscribeMessage as (o: { tmplIds: string[] }) => Promise<unknown>;
      const res = (await subscribe({ tmplIds: [templateId] })) as Record<string, string>;
      const accepted = Object.entries(res)
        .filter(([id, v]) => id === templateId && v === "accept")
        .map(([id]) => id);
      if (!accepted.length) {
        Taro.showToast({ title: t.remindDeclined, icon: "none" });
        return;
      }
      const out = await api.recordReminderGrants(accepted);
      setPending(out.pending);
      setSubscribed(true);
      Taro.showToast({ title: t.remindOk, icon: "success" });
    } catch (e) {
      Taro.showToast({ title: errorDetail(e, t.remindDeclined), icon: "none" });
    } finally {
      setRemindBusy(false);
    }
  };

  const footer = (
    <View className="m-foot">
      <View className="f-row">
        <Text className="f-l">{t.updateEveryMorning}</Text>
        <View className="f-r">
          <Text className="f-a hit" onClick={goArchive}>
            {t.archive}
          </Text>
          {showRemind ? (
            <Text className={`f-remind hit${reminderSet ? " set" : ""}`} onClick={() => void onRemind()}>
              {reminderSet ? t.reminderSet : t.remindMe}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );

  let body: React.ReactNode;
  if (!signedIn && session.kind !== "loading") {
    body = (
      <View className="m-list">
        <LoginPanel />
      </View>
    );
  } else if (loading) {
    body = (
      <>
        <Masthead dateISO={todayLocalISODate()} />
        <View className="m-list">
          {SKELETON.map((n) => (
            <View key={n} className="sk-item">
              <View className="sk sk-n" />
              <View className="sk-b">
                <View className="sk sk-l" style={{ width: "88%" }} />
                <View className="sk sk-l" style={{ width: "52%" }} />
                <View className="sk sk-l" style={{ width: "76%", height: 12 }} />
              </View>
            </View>
          ))}
        </View>
      </>
    );
  } else if (state.phase === "failed") {
    body = (
      <View className="m-list">
        <View className="m-empty">
          <Text className="e-t">{t.failedTitle}</Text>
          <Text className="e-s">{state.detail}</Text>
          <View className="btn dark btn-block" onClick={() => void load()}>
            <Text>{t.retry}</Text>
          </View>
        </View>
      </View>
    );
  } else if (!view || !view.items.length) {
    if (targets.length === 0) {
      body = (
        <>
          <Masthead dateISO={dayISO} />
          <View className="m-list">
            <View className="m-empty m-first">
              <Text className="e-t">{t.firstTitle}</Text>
              <Text className="e-s">{t.firstSub}</Text>
              <View className="f-cta" onClick={() => goChat()}>
                <Text>{t.goChat}</Text>
              </View>
            </View>
          </View>
        </>
      );
    } else if (!view?.date) {
      body = (
        <View className="m-list">
          <View className="m-empty">
            <Text className="e-t">{t.preparingTitle}</Text>
            <Text className="e-s">{t.preparingText(targets.length === 1 ? targets[0] ?? "" : "")}</Text>
          </View>
        </View>
      );
    } else {
      body = (
        <>
          <Masthead dateISO={view.date} no={view.no} projectLabel={projectLabel} showSubline />
          <View className="m-list">
            <View className="m-empty">
              <Text className="e-t">{t.zeroTitle}</Text>
              <Text className="e-s">{t.zeroSub}</Text>
            </View>
          </View>
          {footer}
        </>
      );
    }
  } else {
    body = (
      <>
        <Masthead dateISO={view.date} no={view.no} projectLabel={projectLabel} showSubline />
        <View className={`m-list${view.items.length > 1 ? " fill" : ""}`}>
          {view.items.slice(0, 3).map((item, i) => (
            <IssueItem key={item.id} item={item} index={i} issueDate={view.date} multi={multi} />
          ))}
        </View>
        {footer}
      </>
    );
  }

  return (
    <View className="m-page">
      <NavBar mode="tabs" active="today" />
      {body}
    </View>
  );
}
