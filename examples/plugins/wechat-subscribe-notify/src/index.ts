// WeChat subscribe-message plugin: sends the mini-program's morning reminder. Load it on the worker:
//   TOPKA_PLUGINS=examples/plugins/wechat-subscribe-notify
// Needs WECHAT_MP_APPID, WECHAT_MP_SECRET and WECHAT_MP_REMINDER_TEMPLATE_ID. Without them it does
// nothing. See README.md and docs/miniapp.md.
import { definePlugin } from "@topka/plugin-sdk";
import { registerReminderSender, sendSubscribeMessage } from "@topka/backend/accounts/wechat-reminder";

export default definePlugin({
  name: "topka-plugin-wechat-subscribe-notify",
  apply(ctx) {
    registerReminderSender(sendSubscribeMessage);
    if (typeof ctx.effect === "function") ctx.effect(() => () => registerReminderSender(null));
  },
});
