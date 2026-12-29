# Email alert channel plugin

Sends Topka operations alerts by SMTP, including the daily system report.

## Usage

Set the SMTP server, sender and recipients in the worker's environment, and load the plugin on the
worker:

<!-- doc-test: skip needs a real SMTP server and mailbox credentials -->
```bash
ALERT_EMAIL_SMTP_HOST=smtp.example.com
ALERT_EMAIL_SMTP_PORT=465
ALERT_EMAIL_SMTP_SECURITY=tls
ALERT_EMAIL_SMTP_USER=alerts@example.com
ALERT_EMAIL_SMTP_PASSWORD=<password>
ALERT_EMAIL_FROM=alerts@example.com
ALERT_EMAIL_TO=ops@example.com
TOPKA_PLUGINS=examples/plugins/email-notify
```

`ALERT_EMAIL_SMTP_SECURITY` is `tls` (implicit TLS, default port 465), `starttls` (default port 587)
or `none`. Plain `none` is refused for any host except `localhost` / `127.0.0.1`. When
`ALERT_EMAIL_SMTP_USER` is set, the plugin authenticates with AUTH LOGIN. The same text is not sent
twice within 30 minutes, and at most 20 alerts are sent per hour (`ALERT_EMAIL_MAX_PER_HOUR` changes
the cap). Without a host, a sender or a recipient the channel reports itself disabled.
