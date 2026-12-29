# WeChat subscribe-message plugin

Sends the mini-program's morning reminder ("明早提醒我") as a WeChat subscribe message.

A reader who accepts the subscription in the mini-program leaves one grant. Each morning at 08:10
Asia/Taipei, after the day's issue is fixed at 08:00, the worker uses one grant per reader whose
issue for today has items, and sends one message. WeChat allows one message per accepted
subscription, so the reader taps the button again to get another morning.

## Usage

Set the mini-program credentials and the template id on the worker, and load the plugin there:

<!-- doc-test: skip needs your own mini-program credentials -->
```bash
WECHAT_MP_APPID=<mini-program appid>
WECHAT_MP_SECRET=<mini-program secret>
WECHAT_MP_REMINDER_TEMPLATE_ID=<subscribe-message template id>
TOPKA_PLUGINS=examples/plugins/wechat-subscribe-notify
```

The default message fills `thing1` ("今天这一期有 N 条") and `time2` (the date). If your template
uses other keys, set `WECHAT_MP_REMINDER_DATA` to a JSON object of key to text; `{date}`,
`{count}` and `{no}` are replaced. See docs/miniapp.md.
