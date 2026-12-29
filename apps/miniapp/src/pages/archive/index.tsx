// 往期: the reader's past fixed issues, newest first. Tap a day to read 单期.
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { formatIssueMastheadDate, type IssueSummary } from "@topka/client-core";
import LoginPanel from "../../components/LoginPanel";
import NavBar from "../../components/NavBar";
import { projectLabelOf } from "../../components/Masthead";
import { api } from "../../lib/client";
import { useLocale, useStrings } from "../../lib/i18n";
import { goToday } from "../../lib/nav";
import { errorDetail, markSignedIn, useSession, sessionNow } from "../../lib/session";

interface State {
  phase: "loading" | "ready" | "failed";
  archive: IssueSummary[];
  issueCount: number;
  projectTargets: string[];
  detail: string;
}

/** Archive rows preview a card by its first title half; a dangling separator reads as a typo. */
function previewTitle(title: string): string {
  return title.replace(/\s*[：:，,、；;]\s*$/, "");
}

export default function ArchivePage() {
  const session = useSession();
  const locale = useLocale();
  const t = useStrings();
  const [state, setState] = useState<State>({ phase: "loading", archive: [], issueCount: 0, projectTargets: [], detail: "" });

  const load = useCallback(async () => {
    try {
      const [out, projects] = await Promise.all([
        api.pastIssues(),
        api.projects().catch(() => null),
      ]);
      markSignedIn();
      const targets = (projects?.projects ?? []).map((p) => p.target);
      setState({
        phase: "ready",
        archive: out.archive ?? [],
        issueCount: out.issueCount ?? 0,
        projectTargets: targets,
        detail: "",
      });
    } catch (e) {
      setState((cur) => ({ ...cur, phase: "failed", detail: errorDetail(e, t.failedTitle) }));
    }
  }, [t]);

  useEffect(() => {
    if (session.kind === "signed_in") void load();
  }, [session.kind, load]);

  useDidShow(() => {
    if (sessionNow().kind === "signed_in") void load();
  });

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
        <View className="m-empty">
          <Text className="e-t">{t.loadingArchive}</Text>
        </View>
      </View>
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
  } else if (!state.archive.length) {
    body = (
      <View className="m-list">
        <View className="a-empty">{t.archiveEmpty}</View>
        <View className="btn dark btn-block" onClick={goToday}>
          <Text>{t.archiveEmptyCta}</Text>
        </View>
      </View>
    );
  } else {
    body = (
      <View className="m-list">
        {state.archive.map((row) => {
          const { date, weekday } = formatIssueMastheadDate(row.date, locale);
          const no = row.no ? `No. ${String(row.no).padStart(3, "0")}` : "";
          return (
            <View
              key={row.date}
              className="a-row"
              onClick={() => void Taro.navigateTo({ url: `/pages/issue/index?date=${encodeURIComponent(row.date)}` })}
            >
              <View className="a-date">
                <Text className="a-d">{date}</Text>
                <Text className="a-s">{no ? `${weekday} · ${no}` : weekday}</Text>
              </View>
              <View className="a-ts">
                {(row.titles ?? []).slice(0, 3).map((title, i) => (
                  <View key={i}>{previewTitle(title)}</View>
                ))}
              </View>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View className="m-page">
      <NavBar mode="back" />
      <View className="m-head">
        <View className="m-row">
          <Text className="m-title">{t.archive}</Text>
          {state.archive.length > 0 ? <Text className="a-count">{t.archiveCount(state.archive.length)}</Text> : null}
        </View>
        {projectLabelOf(state.projectTargets, t.projectsCount) ? (
          <Text className="m-proj arch-label">{projectLabelOf(state.projectTargets, t.projectsCount)}</Text>
        ) : null}
        <View className="m-rule" />
      </View>
      {body}
    </View>
  );
}
