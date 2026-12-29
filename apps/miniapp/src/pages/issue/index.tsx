// 单期: one past issue by date (往期 → 单期). The same masthead and expandable
// items as 今日, with a footer naming the day and a way back to today.
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import { useDidShow, useRouter } from "@tarojs/taro";
import { ApiError, toIssueView, type IssueView } from "@topka/client-core";
import IssueItem from "../../components/IssueItem";
import LoginPanel from "../../components/LoginPanel";
import Masthead, { projectLabelOf } from "../../components/Masthead";
import NavBar from "../../components/NavBar";
import { api } from "../../lib/client";
import { monthDayLabel, useLocale, useStrings } from "../../lib/i18n";
import { goToday } from "../../lib/nav";
import { errorDetail, markSignedIn, useSession, sessionNow } from "../../lib/session";

type Phase = "loading" | "ready" | "failed" | "not-found";
interface State {
  phase: Phase;
  view: IssueView | null;
  projectTargets: string[];
  detail: string;
}

const SKELETON = [1, 2, 3];

export default function IssuePage() {
  const session = useSession();
  const locale = useLocale();
  const t = useStrings();
  const router = useRouter();
  const date = String(router.params.date ?? "");
  const [state, setState] = useState<State>({ phase: "loading", view: null, projectTargets: [], detail: "" });

  const load = useCallback(async () => {
    if (!date) {
      setState((cur) => ({ ...cur, phase: "not-found", view: null }));
      return;
    }
    setState((cur) => ({ ...cur, phase: "loading", view: null }));
    try {
      const [out, projects] = await Promise.all([
        api.issue(date),
        api.projects().catch(() => null),
      ]);
      markSignedIn();
      const targets = (projects?.projects ?? []).map((p) => p.target);
      setState({
        phase: "ready",
        view: toIssueView(out.issue),
        projectTargets: targets,
        detail: "",
      });
    } catch (e) {
      const notFound = e instanceof ApiError && e.status === 404;
      setState((cur) => ({
        ...cur,
        phase: notFound ? "not-found" : "failed",
        view: null,
        detail: errorDetail(e, t.failedTitle),
      }));
    }
  }, [date, t]);

  useEffect(() => {
    if (session.kind === "signed_in") void load();
  }, [session.kind, load]);

  useDidShow(() => {
    if (sessionNow().kind === "signed_in") void load();
  });

  const view = state.view;
  // Mirrors 今日: each item names its project only when the reader follows several.
  const itemMulti = state.projectTargets.length > 1;
  const projectLabel = projectLabelOf(state.projectTargets, t.projectsCount);

  let body: React.ReactNode;
  if (session.kind !== "signed_in" && session.kind !== "loading") {
    body = (
      <View className="m-list">
        <LoginPanel />
      </View>
    );
  } else if (state.phase === "loading" || session.kind === "loading") {
    body = (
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
    );
  } else if (state.phase === "not-found") {
    body = (
      <View className="m-list">
        <View className="m-empty">
          <Text className="e-t">{t.issueMissingTitle}</Text>
        </View>
      </View>
    );
  } else if (state.phase === "failed" || !view) {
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
  } else if (!view.items.length) {
    body = (
      <>
        <Masthead dateISO={view.date || date} no={view.no} projectLabel={projectLabel} showSubline />
        <View className="m-list">
          <View className="m-empty">
            <Text className="e-t">{t.issueZeroTitle}</Text>
          </View>
        </View>
      </>
    );
  } else {
    body = (
      <>
        <Masthead dateISO={view.date || date} no={view.no} projectLabel={projectLabel} showSubline />
        <View className={`m-list${view.items.length > 1 ? " fill" : ""}`}>
          {view.items.map((item, i) => (
            <IssueItem key={item.id} item={item} index={i} issueDate={view.date || date} multi={itemMulti} />
          ))}
        </View>
      </>
    );
  }

  const footDate = monthDayLabel(view?.date || date, locale);
  const showFooter = state.phase === "ready" && session.kind === "signed_in";

  return (
    <View className="m-page">
      <NavBar mode="back" />
      {body}
      {showFooter ? (
        <View className="m-foot">
          <View className="f-row">
            <Text className="f-l">{t.issueFooter(footDate)}</Text>
            <View className="f-r">
              <Text className="f-a hit" onClick={goToday}>
                {t.backToday}
              </Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}
