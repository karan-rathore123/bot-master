# PING - MasterAI
# LIVE LINK : https://ping-masterai.onrender.com/
An AI chat bot for Telegram, Discord and WhatsApp, powered by Google Gemini.

- **Chat**: just type a message and it answers like Gemini. It remembers the last few messages of your conversation.
- **Images**: `/create_image <description>` makes a picture and sends it right in the chat (Cloudflare Workers AI by default, or Gemini).
- **Search**: `/find <topic>` searches the web (Gemini with Google Search) and replies with a short answer and a photo from Wikipedia.
- **Reminders**: `/reminder <when> <what>` saves a reminder and the bot messages you when it's due.

The bot logic is kept separate from each chat app. Telegram, Discord and WhatsApp run together from one `npm start`;
Slack can be added later as a small adapter.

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

On WhatsApp you type the commands as normal messages, for example `/find taj mahal` or `/reminder 5pm gym`. See [WhatsApp setup](#whatsapp-setup).

## What you need

1. **Node.js 20 or newer**
2. **At least one chat app**: a Telegram bot token, a Discord bot token, and/or WhatsApp settings from Meta.
   - Telegram: talk to [@BotFather](https://t.me/BotFather), send `/newbot`, and copy the token.
   - Discord: see [Discord setup](#discord-setup) below.
   - WhatsApp: see [WhatsApp setup](#whatsapp-setup) below.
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

## WhatsApp setup

WhatsApp uses Meta's official **WhatsApp Cloud API**. It is different from Telegram and Discord in two ways:

- **Meta sends messages to the bot** through a *webhook*: a public web address. On your own PC you get one from a
  free tunnel (step 5). Once the bot is hosted online, you use the host's address instead.
- **The 24-hour rule.** A bot may send normal messages only within 24 hours of the person's last message. After that,
  Meta only allows pre-approved *message templates*. Bot Master handles this for reminders automatically (step 7).

### 1. Create the Meta app (about 10 minutes)

1. Go to [developers.facebook.com](https://developers.facebook.com/), log in with Facebook, and click **Get Started**
   to register as a developer if you haven't yet.
2. Click **My Apps > Create App**. Pick the use case **Connect with customers through WhatsApp**
   (or app type **Business** if you are asked for a type). Name it, for example *Bot Master*.
3. When asked for a business portfolio, pick yours or let Meta create one. Finish creating the app.
4. In the app's left menu open **WhatsApp > API Setup** (sometimes called *Quickstart*). Meta gives you a free
   **test phone number**.

### 2. Allow your own number (the test number can message up to 5 numbers)

On the **API Setup** page, find the **To** box, click **Manage phone number list**, add your WhatsApp number with the
country code (for example `+91 98xxxxxxxx`) and type in the code WhatsApp sends you.
Only numbers on this list can talk to the bot while you use the test number.

### 3. Copy the four values into `.env`

| `.env` name | Where to find it |
|---|---|
| `WHATSAPP_PHONE_NUMBER_ID` | **WhatsApp > API Setup**, under the test number: *Phone number ID* (a long number, not the phone number itself) |
| `WHATSAPP_ACCESS_TOKEN` | **WhatsApp > API Setup > Generate access token**. This one expires after **24 hours**; see step 4 for a permanent one |
| `WHATSAPP_APP_SECRET` | **App settings > Basic > App secret > Show** |
| `WHATSAPP_VERIFY_TOKEN` | **Make this up yourself**, any password-like text, for example `bm-verify-83jd02`. You'll type the same text into Meta in step 6 |

### 4. Make a permanent access token (recommended)

The token from the API Setup page stops working after a day (the bot then logs *"The access token is invalid or expired"*). For a token that doesn't expire:

1. Open [business.facebook.com/settings](https://business.facebook.com/settings) and pick your business.
2. **Users > System users > Add**. Give it a name and the **Admin** role.
3. Click the new user, then **Assign assets**: pick **Apps > Bot Master** (full control) and
   **WhatsApp accounts > your account** (full control).
4. Click **Generate token**, pick the Bot Master app, set expiry to **Never**, and tick the permissions
   `whatsapp_business_messaging` and `whatsapp_business_management`.
5. Copy the token into `WHATSAPP_ACCESS_TOKEN`.

### 5. Start the bot and a tunnel (for testing on your PC)

In one Git Bash window start the bot:

```bash
npm start
```

You should see `[whatsapp] using number +1 555 ...` and `Web server on port 3000: landing page at http://localhost:3000/ (plus /health and the WhatsApp webhook)`.

In a **second** window start a tunnel so Meta can reach your PC. Cloudflare's is free and needs no account:

```bash
winget install --id Cloudflare.cloudflared      # once (or download it from Cloudflare's website)
cloudflared tunnel --url http://localhost:3000
```

It prints an address like `https://random-words.trycloudflare.com`. Keep both windows open.
This address changes every time you restart cloudflared, so repeat step 6 each time.

ngrok works too: sign up at [ngrok.com](https://ngrok.com/), install it, run `ngrok config add-authtoken YOUR_TOKEN`
once, then `ngrok http 3000`. Its free plan gives you one fixed address, so you only set up step 6 once.

### 6. Connect the webhook in Meta

1. In the app's left menu open **WhatsApp > Configuration**.
2. Under **Webhook** click **Edit**:
   - **Callback URL**: your tunnel address plus `/webhooks/whatsapp`, for example
     `https://random-words.trycloudflare.com/webhooks/whatsapp`
   - **Verify token**: exactly the text you put in `WHATSAPP_VERIFY_TOKEN`
3. Click **Verify and save**. The bot's terminal shows `[whatsapp] webhook verified by Meta.`
   (If Meta says it couldn't verify, check that the bot and the tunnel are both running and the token matches.)
4. Under **Webhook fields** click **Manage** and **Subscribe** to **messages**.

Now send `hi` from your phone to the test number in WhatsApp. The bot answers. Try `/help`, `/find taj mahal`,
`/create_image a cat astronaut` and `/reminder in 2 minutes drink water`.

**If the bot logs `#131030 Recipient phone number not in allowed list`:** the terminal also prints
`[whatsapp] text message from 91XXXXXXXXXX` and `[to 91XXXXXXXXXX]`. That is the exact number Meta gave the bot.
In **WhatsApp > API Setup**, in the **same app** whose Phone Number ID is in `.env`, open the **To** box >
**Manage phone number list**, delete your number, add it again with the country code, and enter the new code.
Then send `hi` again. Sending Meta's sample message from API Setup does not by itself prove the number is on the list
used by your access token, so re-adding it is the fix.

### 7. Reminder template (for reminders more than 24 hours away)

Reminders due within 24 hours of your last message arrive as normal messages. For later ones, create a template once:

1. Open [WhatsApp Manager](https://business.facebook.com/wa/manage/message-templates/) **> Message templates > Create template**.
2. Category **Utility**. Name **`reminder_alert`** (lowercase and underscores only). Language **English**.
3. **Body**: `⏰ Reminder: {{1}}`. When asked for a sample for `{{1}}`, type something like `pay fees`.
   Leave header, footer and buttons empty.
4. Submit. Approval usually takes minutes, sometimes a few hours. The status changes to **Active**.
5. In `.env` set `WHATSAPP_REMINDER_TEMPLATE=reminder_alert`. If you picked a language other than plain
   *English*, set `WHATSAPP_TEMPLATE_LANGUAGE` to its code (for example `en_US` for English (US), `hi` for Hindi).

The bot remembers when each person last wrote. Inside the 24 hours it sends a normal message; after that it uses the
template. If Meta still refuses a normal message because the window closed, the bot resends it with the template.
Without a template, late reminders are attempted as normal messages and WhatsApp will usually refuse them.
Meta charges a small fee for template messages outside the free window; see Meta's WhatsApp pricing page for your country.

### Going live with your own number

The test number only talks to the 5 numbers on your list. A real number can be messaged by anyone.

1. **Free up the number.** It must be able to get an SMS or call, and it can't be in use on the normal WhatsApp or
   WhatsApp Business app. If it is, open WhatsApp on that phone > **Settings > Account > Delete account** first.
2. **Add it to Meta.** In the app dashboard open **WhatsApp > API Setup**, click **Add phone number**, fill in the
   display name (the name people see, it must relate to your business or brand) and verify the number with the code.
3. **Register it for the API.** API Setup now shows a new **Phone number ID** for it. Pick any 6-digit PIN (this
   becomes the number's two-step verification PIN, so note it down) and run:
   ```bash
   curl -X POST "https://graph.facebook.com/v26.0/NEW_PHONE_NUMBER_ID/register" \
     -H "Authorization: Bearer YOUR_ACCESS_TOKEN" -H "Content-Type: application/json" \
     -d '{"messaging_product":"whatsapp","pin":"123456"}'
   ```
   It should print `{"success":true}`.
4. **Point the bot at it.** Set `WHATSAPP_PHONE_NUMBER_ID` to the new ID. The access token, app secret and verify
   token stay the same. If Meta put the number in a *different* WhatsApp Business Account, give your System User
   full control of that account too (Business Settings > System users > Assign assets) and run the
   `subscribed_apps` call below with that account's ID.
5. **Make sure Meta sends real messages to the app** (once per WhatsApp Business Account):
   ```bash
   curl -X POST "https://graph.facebook.com/v26.0/YOUR_WABA_ID/subscribed_apps" -H "Authorization: Bearer YOUR_ACCESS_TOKEN"
   ```
6. **Host it online** (see [Deploy](#deploy-render-railway-or-similar)) and change the Callback URL in
   **WhatsApp > Configuration** to `https://your-app.onrender.com/webhooks/whatsapp`.
7. If messages from other people don't arrive, open **App settings > Basic**, add a **Privacy Policy URL**, and
   switch **App mode** at the top of the dashboard from *Development* to *Live*.

Display names are reviewed by Meta, usually within a day or two. Without **business verification**, Meta limits how
many people the bot can *start* conversations with per day; replying to people who message it is not affected.

## Run it on your computer

```bash
npm install
cp .env.example .env     # then open .env and fill in your keys
npm start
```

Open your bot in Telegram and send `/start`, type `/help` in Discord, or send `/help` to your WhatsApp test number.
The terminal shows which apps connected, for example `Bot is running on telegram, discord, whatsapp`.

If `git pull` complains that `package-lock.json` would be overwritten, throw away the local copy and pull again:

```bash
git checkout -- package-lock.json
git pull
npm install
```

## Settings (`.env`)

| Name | Required | Default | Meaning |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | one chat app | | Token from BotFather. Telegram starts only when set |
| `DISCORD_TOKEN` | one chat app | | Bot token from the Discord Developer Portal. Discord starts only when set |
| `WHATSAPP_ACCESS_TOKEN` | one chat app | | Meta access token. WhatsApp starts only when this and the Phone Number ID are set |
| `WHATSAPP_PHONE_NUMBER_ID` | for WhatsApp | | Phone Number ID from WhatsApp > API Setup |
| `WHATSAPP_APP_SECRET` | for WhatsApp | | App secret, used to check that webhook calls really come from Meta |
| `WHATSAPP_VERIFY_TOKEN` | for WhatsApp | | Text you make up and also type into Meta's webhook settings |
| `WHATSAPP_REMINDER_TEMPLATE` | recommended | | Name of your approved template for reminders after 24 hours, e.g. `reminder_alert` |
| `WHATSAPP_TEMPLATE_LANGUAGE` | no | `en` | Language code of that template |
| `WHATSAPP_GRAPH_VERSION` | no | `v26.0` | Meta Graph API version |
| `GEMINI_API_KEY` | yes | | Key from Google AI Studio |
| `ENABLED_APPS` | no | all | Only start these apps, e.g. `discord` or `telegram,whatsapp`. Lets you run Discord on a different host from the rest; each copy only sends its own apps' reminders |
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
| `PORT` | no | `3000` | Port for the web server: landing page (`GET /`), health check (`/health` returns `ok`) and the WhatsApp webhook (`/webhooks/whatsapp`) |
| `LANDING_WHATSAPP_NUMBER` | no | the bot's WhatsApp number | Phone number for the landing page's WhatsApp button (`wa.me` link) |
| `LANDING_TELEGRAM_USERNAME` | no | the bot's username | Username for the Telegram button (`t.me` link) |
| `LANDING_DISCORD_INVITE_URL` | no | the bot's invite link | Link for the Discord button |

The limits stop one person from using up your Gemini quota or bill. Set a limit to `0` to turn it off.

**Never commit `.env`.** It is already in `.gitignore`. If a key ever ends up on GitHub, create a new one and delete the old one.

## Landing page

Open the bot's web address (locally http://localhost:3000/, on Render `https://<your-app>.onrender.com/`) to see
the Ping page: the logo pops in, then one button each for WhatsApp, Telegram and Discord. The bot fills the links
by itself when each app connects, so there is nothing to set up. A button for an app that is not running says
"Coming soon". The code is in `src/web/landingPage.js`.

## Deploy (Render, Railway, or similar)

These steps use Render's free plan. Railway works the same way.

1. **MongoDB Atlas**: open **Network Access > Add IP Address > Allow access from anywhere** (`0.0.0.0/0`).
   Hosts don't have a fixed address, so without this the bot can't reach the database.
2. Sign in at [render.com](https://render.com) with GitHub. Click **New > Web Service** and pick the `bot-master` repo.
3. Settings: Language **Node**, Branch **main**, Build command `npm install`, Start command `npm start`,
   Instance type **Free**.
4. Under **Environment Variables**, add every line of your `.env` (Render's **Add from .env** button lets you paste
   the whole file). Leave out `PORT`: Render sets it.
5. Click **Deploy**. When the log shows `Bot is running on ...`, copy the address at the top
   (like `https://bot-master-xxxx.onrender.com`). Opening it in a browser shows `ok`.
6. Set the WhatsApp Callback URL in Meta to that address plus `/webhooks/whatsapp`.
7. **Stop the bot on your PC.** Run only one copy: Telegram allows one connection per token, and two Discord copies
   would both answer every command.
8. **Keep it awake.** A free Render service sleeps after 15 minutes without web visits, and then Telegram, Discord
   and reminders stop. Sign up at [UptimeRobot](https://uptimerobot.com) (free), add an **HTTP(s)** monitor for your
   Render address with a **5 minute** interval. One always-on service fits in Render's 750 free hours a month.
   A paid instance avoids this.

Every `git push` to `main` redeploys the bot automatically.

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
    whatsapp/               WhatsApp webhook, Cloud API calls, 24-hour rule and templates
test/                       automated tests
```

## Adding another chat app later

Each app gets a folder in `src/adapters/` that:

1. Turns an incoming message into a user object `{ platform: 'slack', userId, chatId, name }` and calls the core:
   `core.chat(user, text)`, `core.createImage(user, prompt)`, `core.addReminder(user, args)`, `core.listReminders(user)`, `core.deleteReminder(user, args)`.
2. Sends back the replies the core returns: `{ type: 'text', text }` or `{ type: 'image', buffer, caption }`.
3. Provides a `send(chatId, text)` function, added to `senders` in `src/index.js` so reminders can be delivered on that app.

`src/adapters/discord/discordAdapter.js` is a complete example. Slack (Bolt) can be added the same way in one file.
`src/adapters/whatsapp/whatsappAdapter.js` shows an app that receives messages through a webhook on the bot's web server.
