// One issue item, magazine style: italic serif number (hollow once read), the
// two title halves and two core halves as stacked lines, a source meta line with
// a CSS +/− toggle, and an expanded pane with the summary, the source host and
// the original-link actions. Tapping the row marks the item read (fire-and-forget
// POST /api/me/issues/read via client-core) and opens the pane; the score never
// exists on the view model (see @topka/client-core toIssueView).
import { useState } from "react";
import { Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { formatRelativeItemDate, originalLinkAction, type IssueItemView } from "@topka/client-core";
import { api } from "../lib/client";
import { mutePrefillUrl } from "../lib/nav";
import { useLocale, useStrings } from "../lib/i18n";

export async function copyOriginalLink(url: string | undefined): Promise<boolean> {
  const text = originalLinkAction(url);
  if (!text) return false;
  await Taro.setClipboardData({ data: text });
  return true;
}

function stop(e: unknown): void {
  (e as { stopPropagation?: () => void })?.stopPropagation?.();
}

export default function IssueItem({
  item,
  index,
  issueDate,
  multi = false,
}: {
  item: IssueItemView;
  index: number;
  issueDate: string;
  multi?: boolean;
}) {
  const t = useStrings();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [readLocal, setReadLocal] = useState(false);
  const read = readLocal || item.read;

  const when = formatRelativeItemDate(item.publishedAt, issueDate, locale);
  const source = item.sourceName ?? t.unknownSource;

  const toggle = () => {
    setOpen((v) => !v);
    setReadLocal(true);
    void api.markRead(item.id).catch(() => undefined);
  };

  const onCopy = async (e: unknown) => {
    stop(e);
    if (await copyOriginalLink(item.originalUrl)) {
      setCopied(true);
      Taro.showToast({ title: t.copiedToast, icon: "success" });
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const onMute = (e: unknown) => {
    stop(e);
    if (!item.tag) return;
    void Taro.reLaunch({ url: mutePrefillUrl(item.tag, t.mutePrefill(item.tag)) }).catch(() => undefined);
  };

  const titleHalves =
    item.titleA || item.titleB ? (
      <>
        {item.titleA ? <Text className="half">{item.titleA}</Text> : null}
        {item.titleB ? <Text className="half">{item.titleB}</Text> : null}
      </>
    ) : (
      item.title
    );
  const coreHalves = item.coreA || item.coreB ? (
    <>
      {item.coreA ? <Text className="half">{item.coreA}</Text> : null}
      {item.coreB ? <Text className="half">{item.coreB}</Text> : null}
    </>
  ) : item.core ? (
    item.core
  ) : null;

  return (
    <View className={`issue-item${open ? " open" : ""}${read ? " read" : ""}`}>
      <View className="issue-head" onClick={toggle}>
        <Text className="issue-no">{String(index + 1).padStart(2, "0")}</Text>
        <View className="issue-body">
          <Text className="issue-title">{titleHalves}</Text>
          {coreHalves ? <Text className="issue-core">{coreHalves}</Text> : null}
          <View className="issue-meta">
            <Text className="meta-src">
              {source}
              {when ? ` · ${when}` : ""}
            </Text>
            {multi && item.projectTarget ? <Text className="meta-pj">· {item.projectTarget}</Text> : null}
            <View className="issue-toggle" />
          </View>
        </View>
      </View>
      {open ? (
        <View className="issue-more">
          <View className="issue-more-pad">
            <Text className="issue-lab">{t.summaryLabel}</Text>
            <Text className="issue-summary">{item.summary ?? t.summaryPending}</Text>
            {item.originalUrl || item.host ? (
              <View className="issue-src-row">
                <Text className="issue-host">{item.host ?? ""}</Text>
                {item.originalUrl ? (
                  <Text className={`issue-copy hit${copied ? " done" : ""}`} onClick={(e) => void onCopy(e)}>
                    {copied ? t.copied : t.copyLink}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <View className="issue-acts">
              {item.tag ? (
                <Text className="issue-mute hit" onClick={onMute}>
                  {t.muteTopic(item.tag)}
                </Text>
              ) : (
                <Text />
              )}
              <Text
                className="issue-close hit"
                onClick={(e) => {
                  stop(e);
                  setOpen(false);
                }}
              >
                {t.collapse}
              </Text>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}
