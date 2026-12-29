# WeChat mini-program

Topka ships a WeChat mini-program client (`apps/miniapp/`, Taro 4 + React) and the
framework-agnostic reader client it is built on (`packages/client-core/`). The
mini-program shows the same daily issue as the web — 今日 (today's fixed issue,
at most 3 items), 往期 (past issues), 单期 (one past issue) — plus project chat:
say what to follow, get a proposal card, and nothing changes until you tap
确认. It reads the existing reader endpoints (`/api/me/today`, `/api/me/issues`,
`/api/projects`, `/api/me/chat…`) with a bearer session token; page views never
trigger a model call, exactly as on the web.

There is no officially run instance of this mini-program: this project ships
the client source only. You publish it under your own mini-program account,
against your own self-hosted Topka.

## Before you start

- **A mini-program account.** Register one in the WeChat public platform
  console (公众平台). Personal-subject accounts do not have the news/information
  (新闻资讯) category, so a news-style mini-program generally needs a
  non-personal subject (企业 / 个体工商户等). Which category you may use is
  decided by WeChat at registration and again at review — check the current
  category rules there before you build around this client.
- **An ICP-filed HTTPS domain for your Topka site.** The mini-program talks to
  `https://your-domain` only: add that exact origin under 开发管理 →
  开发设置 → 服务器域名 → request 合法域名 in the mini-program admin. Bare IPs
  and `localhost` are refused by the platform, and the port must match exactly
  (the default 443 needs no port in the URL).
- **The server login switch on.** WeChat login is off unless the API has both
  credentials (below). Without them the mini-program shows “这个实例没有开启微信
  小程序登录” and the web login keeps working as before.

## Server settings

Set these on the API (see [configuration.md](configuration.md)):

<!-- doc-test: skip lines for .env with placeholder values, not commands -->
```text
WECHAT_MP_APPID=<your mini-program appid>
WECHAT_MP_SECRET=<your mini-program AppSecret>
WECHAT_MP_REMINDER_TEMPLATE_ID=<subscribe-message template id, optional>
```

`WECHAT_MP_APPID` and `WECHAT_MP_SECRET` come from the mini-program admin
(开发管理 → 开发设置 → 开发者ID). `WECHAT_MP_REMINDER_TEMPLATE_ID` is the
一次性订阅消息 template the reader subscribes to from 今日's “提醒我”
button; leave it empty to hide that button. (Advanced: `WECHAT_MP_API_BASE`
overrides the default `https://api.weixin.qq.com` code-exchange endpoint.)

## How login works

1. The mini-program calls `wx.login` (Taro's `Taro.login()`) and sends the
   one-time code to `POST /api/auth/wechat-mp`.
2. The server exchanges the code with WeChat (`code2Session`) for the reader's
   OpenID. **The AppSecret and the returned `session_key` never leave the
   server** — `session_key` is dropped as soon as the response is read; it is
   never stored or returned to any client.
3. An OpenID that is already bound signs in. Otherwise the endpoint answers
   `needs_binding`, and the mini-program offers two ways in: paste a one-time
   bind code, or — when site registration is open — create a new account.
   A signed-in reader generates the 8-character bind code on the web Settings
   page (shown only when WeChat login is enabled), valid 10 minutes, and
   enters it in the mini-program.
4. A successful login returns an ordinary Topka session token. The
   mini-program keeps it in local storage and sends it as
   `Authorization: Bearer …` (`wx.request` does not keep cookies); signing out
   deletes that session server-side.

The H5 build (`npm run miniapp:build:h5`) has no `wx.login`: it reads the same bearer
token from browser storage if present (paste one on the sign-in panel), and also
sends credentials so a same-origin web session cookie works when the H5 build
is served from the site origin.

### Upgrading accounts with duplicate WeChat bindings

One account can have only one WeChat mini-program binding. Migration `0071_wechat_mp_unique_user.sql`
keeps the earliest binding of each account (if two were created at the same time, the one whose
OpenID sorts first) and moves any other bindings to the `user_identities_archive` table. Archived
WeChat identities can no longer sign in to that account. Their pending reminders are cancelled and
saved with the archived binding; the upgrade prints a warning with the number of archived bindings.
Accounts with duplicate bindings are signed out everywhere, so an archived identity cannot keep using an existing session; the retained WeChat identity can sign in again. Accounts themselves are not deleted, and deleting an account also deletes its archived bindings.
Migration `0072_wechat_mp_archived_identities.sql` adds the same archive table to databases that
already ran the original version of `0071`.

## Build and publish

The client has its own `package.json`/`package-lock.json` and installs in
isolation — it is deliberately not part of the root npm workspaces, so the
root lockfile is untouched by it. Its one local dependency,
`@topka/client-core`, is linked from `packages/client-core/` by a `file:`
dependency.

<!-- doc-test: skip needs a network install and your own domain; run it locally -->
```bash
npm --prefix apps/miniapp install
TOPKA_API_BASE=https://your-domain npm run miniapp:build:weapp
npm run miniapp:build:h5   # optional: H5 build outputs to apps/miniapp/dist-h5/
```

`TOPKA_API_BASE` is baked in at build time (Taro `defineConstants`); empty
means same origin, which only works for the H5 build. `project.config.json`
ships with appid `touristappid` — set your own appid there (or in WeChat
DevTools) before uploading.

Upload `apps/miniapp/dist/` to your mini-program account, either by opening the
folder in [WeChat DevTools](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
and clicking 上传， or in CI with
[miniprogram-ci](https://www.npmjs.com/package/miniprogram-ci) and an upload
key (开发管理 → 开发设置 → 小程序代码上传密钥； keep the key out of git):

<!-- doc-test: skip needs your appid and upload key; run it in CI with secrets -->
```bash
# ci.upload({ appid, privateKeyPath, projectPath: "apps/miniapp/dist", … })
```

Submitting the version for review （提交审核） and answering WeChat's review
questions is done by the account owner — only the account holder can do it,
and category/qualification checks happen there.

## Client layout

- `packages/client-core/` — typed reader client over an injected HTTP adapter
  and token store, plus score-free view models (`toIssueView`). Internal
  selection scores are never copied into a view model or shown anywhere.
  Tests: `node --test packages/client-core/tests/client-core.test.ts`.
- `apps/miniapp/src/pages/` — `today` （今日 + 展开摘要 + 往期 / 提醒我）, `chat`
  （对话建项目 + 提案卡片 + 我的项目抽屉 + 退出登录）, `archive` （往期列表）,
  `issue` （单期）, `bind` （绑定码 / 开放注册建号）. Top navigation switches
  between 今日 and 对话 (no bottom tab bar), matching the mobile screenshots in
  the README.

Reminders: tapping “提醒我” in 今日's footer calls `wx.requestSubscribeMessage` with
the configured template and reports the accepted ids to
`POST /api/me/reminders`; once granted, the footer button shows “已设提醒”. To send the
morning reminder, load `examples/plugins/wechat-subscribe-notify` on the
worker (`TOPKA_PLUGINS=examples/plugins/wechat-subscribe-notify`). The worker
schedule `wechat.reminders` runs at 08:10 Asia/Taipei, after the 08:00 issue
is fixed. It uses one unused grant per reader, only for a grant made before
today, and only when today's issue has a number. It needs
`WECHAT_MP_APPID`, `WECHAT_MP_SECRET` and `WECHAT_MP_REMINDER_TEMPLATE_ID`.
The default template fields are `thing1` and `time2`; `WECHAT_MP_REMINDER_DATA`
can override them with `{date}`, `{count}` and `{no}`.

## Build-toolchain advisories

`apps/miniapp/` installs Taro 4 (`@tarojs/cli`, `@tarojs/vite-runner`) in
isolation from the root workspace. Safe `overrides` pin patched versions of
transitive packages (`lodash-es`, `serialize-javascript`, `swiper`, `esbuild`,
`adm-zip`, `vite` 5.4.x, etc.); the remaining advisories reported by
`npm audit` / Dependabot come from build-time dev dependencies pulled by Taro 4
itself (`@tarojs/cli`'s `download-git-repo` → `decompress`/`git-clone`, and
`@tarojs/vite-runner`'s `html-minifier`/`vite` 5 peer constraint) and never
ship in the compiled mini-program or H5 bundle.
