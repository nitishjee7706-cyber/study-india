# Study India — MVP

A mobile-friendly learning website / installable PWA with an admin content manager and Telegram channel sync for **new** channel posts.

## Requirements
- Node.js 18+
- A Telegram bot token from @BotFather
- The bot must be added to your private channel as an administrator with permission to post/read channel updates.
- Your channel numeric ID (often begins with `-100`).

## Run locally
1. Install Node.js.
2. Copy `.env.example` to `.env`.
3. Set a strong `ADMIN_PASSWORD` and a random `SESSION_SECRET`.
4. Add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHANNEL_ID`.
5. Run `npm install`, then `npm start`.
6. Open http://localhost:3000

## Telegram history limitation — important
The Telegram Bot API does **not** let a bot fetch the old message history of a private channel. This MVP automatically imports new channel posts after the bot is added and configured. To import older lectures and PDFs, use Telegram Desktop's export feature and upload the files through the Admin content manager, or plan a separate MTProto-based importer with a properly authorized Telegram account.

## Security / production checklist
- Never put the bot token in frontend code or share it publicly.
- Use HTTPS and a strong admin password.
- Add proper student accounts, role-based access, backups, upload scanning, and storage limits before public launch.
- For large videos, use object storage / a video streaming service rather than local disk.
- Telegram file download URLs contain the bot token. This MVP stores them as server-originated links for quick testing; for production, proxy downloads through the backend and do not expose token-bearing URLs.
- The current admin password header is a starter implementation, not a full production authentication system. Add secure sessions, CSRF protection, and audit logging before launch.
- The progress table/API is scaffolded; student authentication and per-user progress UI are a next phase.


## Current Telegram integration behavior
- Polls for new channel posts and persists the update offset across restarts.
- Stores Telegram file IDs and serves media through a backend proxy, keeping the bot token out of browser URLs.
- Protected posts are listed but media access is blocked; disable protection and repost content you are authorized to share.
- Run only one instance/poller for a bot token. Do not keep manually calling getUpdates in a browser while the app server is polling, because Telegram updates are consumed by polling clients.
