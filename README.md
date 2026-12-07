# Bot Master

An AI chat bot for Telegram and Discord, powered by Google Gemini.

- **Chat**: just type a message and it answers like Gemini. It remembers the last few messages of your conversation.
- **Images**: `/create_image <description>` makes a picture and sends it right in the chat (Cloudflare Workers AI by default, or Gemini).
- **Search**: `/find <topic>` searches the web (Gemini with Google Search) and replies with a short answer and a photo from Wikipedia.
- **Reminders**: `/reminder <when> <what>` saves a reminder and the bot messages you when it's due.

The bot logic is kept separate from each chat app. Telegram and Discord run together from one `npm start`;
Slack or WhatsApp can be added later as small adapters.

## Commands

| Command | What it does | Example |
|---|---|---|
| (any text) | Chat with the AI | `explain recursion simply` |
| `/create_image` | Make a picture | `/create_image a cat astronaut on the moon` |
| `/find` | Search the web, answer with a photo | `/find taj mahal` |
| `/reminder` | Set a reminder | `/reminder tomorrow 9am pay fees` |
| `/reminders` | List upcoming reminders | |
| `/delete` | Delete a reminder by its number in `/reminders` | `/delete 2` |
| `/new` | Forget the conversation and start fresh | |
| `/help` | Show the commands | |

Reminder times understand phrases like `in 30 minutes`, `tomorrow 9am`, `friday 6pm`, or `15 Dec at 6pm`.
Times use the timezone in `DEFAULT_TIMEZONE` (India by default).

In group chats the bot only answers when you mention it (`@yourbot ...`) or reply to one of its messages. Commands work everywhere.

On Discord the same commands are slash commands: type `/` and pick one from the list. See [Using it on Discord](#using-it-on-discord).

## What you need

1. **Node.js 20 or newer**
2. **A Telegram bot token** and/or **a Discord bot token**. You need at least one.
   - Telegram: talk to [@BotFather](https://t.me/BotFather), send `/newbot`, and copy the token.
   - Discord: see [Discord setup](#discord-setup) below.
3. **A Gemini API key** for chat: create one at [Google AI Studio](https://aistudio.google.com/apikey).
   Note: a Gemini Pro (app) subscription does *not* pay for API use. The API has its own free tier and billing.
4. **A Cloudflare account** for images (free). Gemini image models are not on the free API tier, so the bot uses
   Cloudflare Workers AI for `/create_image`. See [Cloudflare setup](#cloudflare-setup-for-images) below.
5. **A MongoDB database** for saving chats and reminders. The free tier of [MongoDB Atlas](https://www.mongodb.com/atlas) is enough.
   Without it the bot still runs, but forgets everything when it restarts.

## About the free Gemini tier

Free Gemini API keys have per-model limits, and some models have no free quota at all. If the chat model
answers "not found" or "quota exceeded", the bot automatically tries the models in `GEMINI_CHAT_FALLBACK_MODELS`
and keeps using the first one that works. The terminal shows `[gemini] using model ...` when that happens.

If every Gemini model is out of quota, chat switches to Cloudflare Workers AI (Llama 3.3) using the same
Cloudflare keys as images, and skips Gemini for 10 minutes before trying it again. If that fails too,
the bot asks people to use a command instead.

`/find` uses Gemini's Google Search grounding, which has a small free daily allowance. When it runs out,
`/find` still answers with Wikipedia's summary and photo.

## Cloudflare setup for images

1. Sign up or log in at [dash.cloudflare.com](https://dash.cloudflare.com).
2. **Account ID**: open **Workers & Pages** (or **AI > Workers AI**) and copy the **Account ID** shown on the right.
   It is also the long ID in the dashboard address: `dash.cloudflare.com/<account id>/...`.
3. **API token**: go to **My Profile > API Tokens > Create Token**, pick the **Workers AI** template
   (or a custom token with the permission *Account > Workers AI > Read*), create it and copy the token. It is shown only once.
4. Put both in `.env`:
   ```
   CLOUDFLARE_ACCOUNT_ID=your-account-id
   CLOUDFLARE_API_TOKEN=your-token
   ```

The free plan includes a daily Workers AI allowance, enough for many FLUX schnell images a day. When it is used up,
`/create_image` tells users to try again later. The bot's per-user image limits help it last.

## Discord setup

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and log in.
2. Click **New Application**, name it (for example *Bot Master*), accept the terms and click **Create**.
3. In the left menu open **Bot**.
   - Click **Reset Token**, confirm, and copy the token. It is shown only once.
   - Put it in `.env` as `DISCORD_TOKEN=your-token`.
   - **Privileged Gateway Intents**: you don't need to turn any of them on. Discord always lets a bot read
     DMs sent to it and messages that mention it, which is all Bot Master uses.
   - Leave **Public Bot** on if friends should be able to add it to their servers, or turn it off to keep it to yourself.
4. **Invite the bot to your server.** Easiest: run `npm start` and copy the invite link the terminal prints
   (`[discord] invite link: ...`). Open it, pick your server and click **Authorize**.
   Or build it yourself: open **OAuth2** in the left menu, copy the **Client ID**, and open
   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_CLIENT_ID&scope=bot+applications.commands&permissions=274878008320
   ```
   That asks for: View Channels, Send Messages, Send Messages in Threads, Attach Files and Read Message History.
   You need the *Manage Server* permission in a server to add a bot to it.
5. **Slash commands register themselves.** Each time the bot starts it sends its command list to Discord and the
   terminal shows `[discord] logged in as ... Slash commands registered.` If the commands don't show up when you
   type `/`, press **Ctrl+R** in the Discord app to reload it.

Nothing else is needed: no web address, port forwarding or webhook. The bot connects out to Discord, like it does with Telegram.

### Using it on Discord

- **Commands**: type `/` in a server channel or in a DM with the bot, then pick `create_image`, `find`, `reminder`,
  `reminders`, `delete`, `new` or `help` and fill in the box.
- **Chat**: in a DM just type. In a server, mention the bot (`@Bot Master what is a black hole?`).
  Replying to one of its messages also works when the reply's *@ mention* is on.
- **Reminders** arrive as a **DM** from the bot, even when you set them in a server. Discord only allows this if
  you share a server with the bot and allow DMs from server members (on by default; check
  *Server menu > Privacy Settings > Direct Messages*).
- In servers, the answers to `/reminder`, `/reminders`, `/delete` and `/new` are only visible to you.
  `/create_image` and `/find` answers are visible to the whole channel.
- Chat history, limits and reminders are kept per person per app, so your Discord chat and Telegram chat are separate.

## Run it on your computer

```bash
npm install
cp .env.example .env     # then open .env and fill in your keys
npm start
```

Open your bot in Telegram and send `/start`, or type `/help` in Discord.
The terminal shows which apps connected, for example `Bot is running on telegram and discord`.

## Settings (`.env`)

| Name | Required | Default | Meaning |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | one of these two | | Token from BotFather. Telegram starts only when set |
| `DISCORD_TOKEN` | one of these two | | Bot token from the Discord Developer Portal. Discord starts only when set |
| `GEMINI_API_KEY` | yes | | Key from Google AI Studio |
| `MONGODB_URI` | recommended | | MongoDB connection string |
| `GEMINI_CHAT_MODEL` | no | `gemini-3.8-flash` | Model used for chat and `/find` |
| `CHAT_PROVIDERS` | no | `gemini,cloudflare` | Chat services tried in order. Use `cloudflare` alone to skip Gemini |
| `CLOUDFLARE_TEXT_MODEL` | no | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | Cloudflare model used for chat when Gemini is unavailable |
| `GEMINI_CHAT_FALLBACK_MODELS` | no | `gemini-3.6-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite` | Tried in order if the chat model has no quota for your key |
| `CLOUDFLARE_ACCOUNT_ID` | for images | | Your Cloudflare account ID |
| `CLOUDFLARE_API_TOKEN` | for images | | Cloudflare API token with Workers AI access |
| `IMAGE_PROVIDER` | no | auto | `cloudflare` or `gemini`. Auto picks Cloudflare when its two values are set |
| `CLOUDFLARE_IMAGE_MODEL` | no | `@cf/black-forest-labs/flux-1-schnell` | Cloudflare model for `/create_image` |
| `GEMINI_IMAGE_MODEL` | no | `gemini-3.1-flash-image` | Gemini model for `/create_image` when `IMAGE_PROVIDER=gemini` (needs billing) |
| `DEFAULT_TIMEZONE` | no | `Asia/Kolkata` | Timezone for reminder times |
| `CHAT_HISTORY_LIMIT` | no | `20` | Messages remembered per user |
| `CHAT_LIMIT_PER_MINUTE` / `CHAT_LIMIT_PER_DAY` | no | `10` / `200` | Chat limits per user |
| `IMAGE_LIMIT_PER_HOUR` / `IMAGE_LIMIT_PER_DAY` | no | `3` / `10` | Image limits per user |
| `FIND_LIMIT_PER_MINUTE` / `FIND_LIMIT_PER_DAY` | no | `3` / `30` | `/find` limits per user |
| `MAX_PENDING_REMINDERS` | no | `25` | Upcoming reminders allowed per user |
| `PORT` | no | `3000` | Port for the health check (`GET /` returns `ok`) |

The limits stop one person from using up your Gemini quota or bill. Set a limit to `0` to turn it off.

**Never commit `.env`.** It is already in `.gitignore`. If a key ever ends up on GitHub, create a new one and delete the old one.

## Deploy (Render, Railway, or similar)

1. Create a new **Web Service** (Render) or service (Railway) from this repo.
2. Build command: `npm install`. Start command: `npm start`.
3. Add the settings above as environment variables in the host's dashboard.
4. Run **only one** copy of the bot. Telegram allows one polling connection per token, and two Discord copies
   would both answer every command.

On Render's free plan the service sleeps when idle, which pauses reminders. Use a paid instance, or a free uptime pinger hitting the health URL, if reminders need to be on time.

## Tests

```bash
npm test
```

## How the code is organised

```
src/
  index.js                  starts everything
  config.js                 reads settings from .env
  core/                     logic shared by every chat app
    botCore.js              chat, images, reminders, limits
    gemini.js               talks to the Gemini API
    chatRouter.js           tries chat services in order (Gemini, then Cloudflare)
    cloudflareText.js       chat with Cloudflare Workers AI (Llama)
    cloudflareImages.js     makes images with Cloudflare Workers AI
    wikipedia.js            finds photos and summaries for /find (free, no key)
    reminderParser.js       understands "tomorrow 9am pay fees"
    scheduler.js            sends reminders when they're due
    rateLimiter.js          per-user limits
  store/
    mongoStore.js           saves chats and reminders in MongoDB
    memoryStore.js          in-memory version for tests and local trials
  adapters/
    telegram/               turns Telegram messages into core calls
    discord/                turns Discord slash commands and messages into core calls
test/                       automated tests
```

## Adding another chat app later

Each app gets a folder in `src/adapters/` that:

1. Turns an incoming message into a user object `{ platform: 'slack', userId, chatId, name }` and calls the core:
   `core.chat(user, text)`, `core.createImage(user, prompt)`, `core.addReminder(user, args)`, `core.listReminders(user)`, `core.deleteReminder(user, args)`.
2. Sends back the replies the core returns: `{ type: 'text', text }` or `{ type: 'image', buffer, caption }`.
3. Provides a `send(chatId, text)` function, added to `senders` in `src/index.js` so reminders can be delivered on that app.

`src/adapters/discord/discordAdapter.js` is a complete example. Slack (Bolt) can be added the same way in one file. WhatsApp needs the WhatsApp Business Cloud API from Meta, which requires a verified Meta business account and a public webhook URL.
