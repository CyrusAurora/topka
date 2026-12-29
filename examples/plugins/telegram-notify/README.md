# Telegram alert channel plugin

Sends Topka operations alerts to a Telegram chat, including the daily system report.

## Usage

1. Create a bot with BotFather and note its token.
2. Set the token and the chat ID in the worker's environment, and load the plugin on the worker:

   <!-- doc-test: skip needs a real Telegram bot token and chat id -->
   ```bash
   TELEGRAM_BOT_TOKEN=<bot token>
   TELEGRAM_CHAT_ID=<chat id>
   TOPKA_PLUGINS=examples/plugins/telegram-notify
   ```

   The same text is not sent twice within 30 minutes, and at most 20 alerts are sent per hour
   (`TELEGRAM_MAX_PER_HOUR` changes the cap). Optional settings: `TELEGRAM_API_BASE` for a
   self-hosted Bot API server. Without the token or the chat ID the channel reports itself disabled.
