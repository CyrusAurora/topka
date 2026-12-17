// The built-in alert channels, one plugin each, in the order alerts go out: the generic webhook first,
// then the Feishu alert chat.
import { definePlugin } from "@topka/plugin-sdk";
import { sendAlertToChat } from "../notify/feishu.ts";
import { sendWebhookAlert } from "../notify/webhook.ts";

export const notifyWebhook = definePlugin({
  name: "topka-notify-webhook",
  inject: ["notify"],
  apply(ctx) {
    ctx.notify.register({ channel: "webhook", send: ({ text, now }) => sendWebhookAlert(text, now) });
  },
});

export const notifyFeishu = definePlugin({
  name: "topka-notify-feishu",
  inject: ["notify"],
  apply(ctx) {
    ctx.notify.register({ channel: "feishu", send: ({ text }) => sendAlertToChat(text) });
  },
});
