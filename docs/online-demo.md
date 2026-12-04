# Online demo

<https://cyrusaurora.github.io/topka/> runs Topka's reader pages as a static site. Nothing to install
and no account.

- **Today and Archive** show a week of sample issues on embodied AI, in Chinese or English with the
  page: card titles, summaries, sources and links to the original papers and articles. The newest issue
  is always today's (the day turns at 08:00, as on a real instance); the others keep their spacing.
- **Chat** runs the demo model in your browser: answer a few questions and it creates a project.
  Projects and settings stay in your browser.
- **Accounts, model keys, reminders and feedback** need a server: [self-host](self-hosting.md).

## Where the issues come from

The sample lives in the repository, `apps/web/demo/sample/<zh-CN|en>/`, in the same shape as the
reader API's answers: `meta.json`, `today.json` (`/api/me/today`), `issues.json` (`/api/me/issues`)
and `issues/<date>.json` (`/api/me/issues/:date`). Both languages carry the same issues.
`apps/web/demo/sample-data.ts` moves every date by the days between the newest sample issue and the
visitor's day. No server is involved and nothing is fetched from anywhere but the site itself.

`scripts/pages-check.ts` checks the files before every build: only those file names, valid JSON, and
no email address, UUID, key or token, private address or local path.

## How it builds

`.github/workflows/pages.yml` runs `scripts/build-demo.ts --base /<repo>/` and deploys it on every push
to `main` and once a week (issue pages get their own copy of `index.html` for the next 180 days of
dates, so a direct link answers 200). It costs nothing: GitHub Pages and Actions are free on a public
repository, and the demo calls no model.

Locally:

<!-- doc-test: skip builds the web app and starts Chrome; the Check job runs the same three commands -->
```bash
node scripts/pages-check.ts apps/web/demo/sample
node scripts/build-demo.ts --base /topka/
node scripts/check-demo.ts --serve apps/web/build-demo --base /topka/
```

`check-demo.ts` clicks through the demo in Chrome in both languages (today, past issues, demo Chat to a
confirmed project, About). Point it at a deployed copy with `--url https://you.github.io/topka/`.

## Your own fork

Fork the repository and enable Pages with "GitHub Actions" as the source; the next push deploys the
demo under `/<fork name>/`. To show other issues, replace the files under `apps/web/demo/sample/` (keep
both languages and the same dates in each).
