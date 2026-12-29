# Handoff: WeChat mini-program (in progress)

This file is temporary and is removed before the work lands on main.

## Done

- WeChat mini-program login on the API. `POST /api/auth/wechat-mp` exchanges the `wx.login` code with WeChat (`code2Session`) for the OpenID. The AppSecret and `session_key` stay on the server. A bound OpenID signs in. Otherwise a one-time 8-character bind code links the OpenID to an existing account, or a new account is created only when registration is open. The reply is a session token used as `Authorization: Bearer`. Login is off unless `WECHAT_MP_APPID` and `WECHAT_MP_SECRET` are set.
- Reader routes accept that bearer token as well as the session cookie.
- A signed-in reader can create a bind code on the web Settings page when mini-program login is enabled. The code lasts 10 minutes and works once.
- Morning reminder grants are stored when the mini-program reports an accepted subscription. The worker schedule `wechat.reminders` (08:10 Asia/Taipei) sends one subscribe message per reader when `examples/plugins/wechat-subscribe-notify` is loaded on the worker.
- `packages/client-core`: framework-agnostic reader client and view models that do not include internal scores.
- `apps/miniapp`: Taro 4 + React client with today's issue, past issues, issue detail with copy-original-link, project chat with propose/confirm, and account/reminder status. It has its own install and is not a root workspace.
- Docs for self-hosters: `docs/miniapp.md`. No official mini-program instance is run.
- Local CI gate passed on the commit that removes this file.

## Left

- Land this work on main and confirm main CI is green.
- Checks that need a real device or WeChat DevTools: `wx.login`, bind-code entry, `wx.requestSubscribeMessage`, and receiving the next morning's subscribe message.

## How to test

<!-- doc-test: skip needs the mini-program install and a domain -->
```bash
npm ci
npm run typecheck
npm test
cd apps/miniapp && npm install
npm run miniapp:build:weapp
npm run miniapp:build:h5
```

Targeted tests: `tests/wechat-mp.test.ts`, `tests/wechat-reminder.test.ts`, `tests/client-core.test.ts`.
