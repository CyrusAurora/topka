// Page routes (no tabBar: 今日 ⇄ 对话 replaces pages with reLaunch, 往期 and
// 单期 push so the back chevron returns). The chat page reads `prefill` from its
// router params (the 「不想再看到这类」 shortcut from an expanded issue item).
import Taro from "@tarojs/taro";

export const URL_TODAY = "/pages/today/index";
export const URL_CHAT = "/pages/chat/index";
export const URL_ARCHIVE = "/pages/archive/index";

export function mutePrefillUrl(_tag: string, prefillText: string): string {
  return `${URL_CHAT}?prefill=${encodeURIComponent(prefillText)}`;
}

export function goToday(): void {
  void Taro.reLaunch({ url: URL_TODAY }).catch(() => undefined);
}

export function goChat(prefill?: string): void {
  const url = prefill ? `${URL_CHAT}?prefill=${encodeURIComponent(prefill)}` : URL_CHAT;
  void Taro.reLaunch({ url }).catch(() => undefined);
}

export function goArchive(): void {
  void Taro.navigateTo({ url: URL_ARCHIVE }).catch(() => undefined);
}
