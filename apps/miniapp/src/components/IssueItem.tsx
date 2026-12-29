// One issue card, magazine style: tap to expand the summary, copy the original link.
// The view model carries no scores (see @topka/client-core toIssueView).
import { useState } from "react";
import { Button, Text, View } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { formatDateLabel, originalLinkAction, type IssueItemView } from "@topka/client-core";

export async function copyOriginalLink(url: string | undefined): Promise<boolean> {
  const text = originalLinkAction(url);
  if (!text) return false;
  await Taro.setClipboardData({ data: text });
  return true;
}

export default function IssueItem({ item, index }: { item: IssueItemView; index: number }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const when = item.publishedAt ? formatDateLabel(item.publishedAt.slice(0, 10)) : "";
  const meta = [item.sourceName ?? "来源未知", when, item.projectTarget ?? ""].filter(Boolean).join(" · ");

  const onCopy = async (e: unknown) => {
    (e as { stopPropagation?: () => void })?.stopPropagation?.();
    if (await copyOriginalLink(item.originalUrl)) {
      setCopied(true);
      Taro.showToast({ title: "已复制原文链接", icon: "success" });
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <View className={`issue-item${open ? " open" : ""}`}>
      <View className="issue-head" onClick={() => setOpen((v) => !v)}>
        <Text className="issue-no">{String(index + 1).padStart(2, "0")}</Text>
        <View className="issue-body">
          <Text className="issue-title">{item.title}</Text>
          {item.core ? <Text className="issue-core">{item.core}</Text> : null}
          <Text className="issue-meta">{meta}</Text>
        </View>
        <Text className="issue-toggle">{open ? "收起" : "展开"}</Text>
      </View>
      {open ? (
        <View className="issue-more">
          <Text className="issue-summary">{item.summary ?? "摘要还在路上，先看原文出处。"}</Text>
          {item.originalUrl ? (
            <View className="issue-actions">
              <Button className="btn-copy" onClick={onCopy}>
                {copied ? "已复制 ✓" : "复制原文链接"}
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
