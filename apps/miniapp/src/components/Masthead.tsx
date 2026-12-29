// The issue masthead shared by 今日 and 单期: oversized serif day + weekday at
// left, italic issue number over the project label at right, the double rule,
// and (on a finished issue) the AI-summary disclaimer line.
import { Text, View } from "@tarojs/components";
import { formatIssueMastheadDate } from "@topka/client-core";
import { todayLocalISODate, useLocale, useStrings } from "../lib/i18n";

export { todayLocalISODate };

export function issueNoLabel(no: number | null | undefined): string {
  return no ? `No. ${String(no).padStart(3, "0")}` : "";
}

/** One tracked project names itself; several collapse to a count ("" when none). */
export function projectLabelOf(targets: string[], projectsCountLabel: (n: number) => string): string {
  if (targets.length === 1) return targets[0] ?? "";
  if (targets.length > 1) return projectsCountLabel(targets.length);
  return "";
}

export default function Masthead({
  dateISO,
  no,
  projectLabel,
  showSubline = false,
}: {
  dateISO: string;
  no?: number | null;
  projectLabel?: string;
  showSubline?: boolean;
}) {
  const locale = useLocale();
  const t = useStrings();
  const { date, weekday } = formatIssueMastheadDate(dateISO || todayLocalISODate(), locale);
  const noLabel = issueNoLabel(no);
  return (
    <View className="m-head">
      <View className="m-row">
        <Text className="m-date">
          {date}
          <Text className="m-wd">{weekday}</Text>
        </Text>
        {noLabel || projectLabel ? (
          <View className="m-issue">
            {noLabel ? <Text className="m-no">{noLabel}</Text> : null}
            {projectLabel ? <Text className="m-proj">{projectLabel}</Text> : null}
          </View>
        ) : null}
      </View>
      <View className="m-rule" />
      {showSubline ? (
        <View className="m-sub">
          <Text>{t.disclaimer}</Text>
        </View>
      ) : null}
    </View>
  );
}
