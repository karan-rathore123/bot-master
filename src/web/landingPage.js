// The landing page people see when they open the bot's web address (GET /).
// It shows the Ping logo and one button per chat app.
import { readFileSync } from 'node:fs';

const embed = (file, type) => `data:${type};base64,${readFileSync(new URL(file, import.meta.url)).toString('base64')}`;
const avatar = embed('./ping-avatar.jpg', 'image/jpeg');
// The PING! logo (licensed from Shutterstock by the owner), with its grey background removed.
const logo = embed('./ping-logo.png', 'image/png');

// Used when the app isn't running on this server (e.g. Discord runs on another computer)
// and no LANDING_* setting is given, so the buttons still open the real bot.
export const DEFAULT_LINKS = {
  whatsappNumber: '917318441878',
  telegramUsername: '',
  discordInviteUrl: 'https://discord.com/oauth2/authorize?client_id=1579486780749783071&scope=bot+applications.commands&permissions=274878008320',
};

/**
 * Builds the three links. Settings in .env win; otherwise the bot fills them in itself
 * once Telegram and Discord have connected. A missing link shows as "Coming soon".
 */
export function buildLinks({ whatsappNumber, telegramUsername, discordInviteUrl } = {}) {
  const digits = String(whatsappNumber || '').replace(/\D/g, '');
  const tg = String(telegramUsername || '').trim().replace(/^@/, '');
  return {
    whatsapp: digits ? `https://wa.me/${digits}` : '',
    telegram: tg ? `https://t.me/${encodeURIComponent(tg)}` : '',
    discord: /^https:\/\//.test(discordInviteUrl || '') ? discordInviteUrl : '',
  };
}

const escapeAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const icons = {
  whatsapp: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.7.3-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>',
  telegram: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.9 4.3 18.7 19.5c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.5 13.3l-4.7-1.5c-1-.3-1-1 .2-1.5L20.5 3.1c.9-.3 1.6.2 1.4 1.2Z"/></svg>',
  discord: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 5.3A16.6 16.6 0 0 0 15.4 4l-.5 1a15.4 15.4 0 0 0-5.8 0l-.5-1a16.6 16.6 0 0 0-4.1 1.3C1.9 9.2 1.2 13 1.5 16.8a16.7 16.7 0 0 0 5.1 2.6l1.1-1.8a10.8 10.8 0 0 1-1.7-.8l.4-.3a11.9 11.9 0 0 0 11.2 0l.4.3-1.7.8 1.1 1.8a16.6 16.6 0 0 0 5.1-2.6c.4-4.4-.7-8.2-3.1-11.5ZM8.7 14.5c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z"/></svg>',
};

function button(app, label, href, delay, action = 'Open chat') {
  const style = `style="animation-delay:${delay}s"`;
  if (!href) {
    return `<span class="btn btn-${app} off" ${style}>${icons[app]}<span>${label}<small>Coming soon</small></span></span>`;
  }
  return `<a class="btn btn-${app}" ${style} href="${escapeAttr(href)}" target="_blank" rel="noopener">${icons[app]}<span>${label}<small>${action}</small></span></a>`;
}

export function renderLandingPage(links = {}) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ping - MasterAI</title>
<meta name="description" content="Ping - MasterAI: chat, make images and set reminders on WhatsApp, Telegram and Discord.">
<link rel="icon" href="${avatar}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;800&display=swap" rel="stylesheet">
<style>
  :root { --yellow: #ffc94d; --yellow-deep: #f5a623; --navy: #1b2a6b; --ink: #111; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 32px 16px;
    font-family: Nunito, system-ui, sans-serif; color: var(--ink);
    background: radial-gradient(circle at 50% 30%, #ffe08a 0%, var(--yellow) 45%, var(--yellow-deep) 100%);
    overflow-x: hidden;
  }
  main { width: 100%; max-width: 420px; text-align: center; }
  .avatar {
    width: 132px; height: 132px; border-radius: 50%; border: 6px solid var(--ink);
    box-shadow: 0 10px 0 var(--ink), 0 18px 30px rgba(0,0,0,.25);
    animation: pop .7s cubic-bezier(.2,1.6,.4,1) both, float 3.5s ease-in-out 1.4s infinite;
  }
  .logo { margin: 18px 0 0; line-height: 0; }
  .logo img {
    width: min(60vw, 220px); height: auto;
    animation: drop .8s cubic-bezier(.3,1.7,.5,1) .5s both, wobble 4s ease-in-out 2s infinite;
  }
  .tag { margin: 6px 0 2px; font-weight: 800; font-size: 20px; letter-spacing: 3px; text-transform: uppercase; animation: fade .5s 1.1s both; }
  .sub { margin: 0 0 28px; font-weight: 600; opacity: .8; animation: fade .5s 1.2s both; }
  .links { display: grid; gap: 14px; }
  .btn {
    display: flex; align-items: center; gap: 14px; padding: 14px 20px; border-radius: 18px;
    background: var(--ink); color: #fff; text-decoration: none; text-align: left;
    font-weight: 800; font-size: 19px; border: 3px solid var(--ink);
    box-shadow: 0 6px 0 rgba(0,0,0,.35); transition: transform .15s, box-shadow .15s;
    animation: rise .5s cubic-bezier(.2,1.3,.4,1) both;
  }
  .btn svg { width: 34px; height: 34px; flex: none; fill: currentColor; }
  .btn small { display: block; font-size: 13px; font-weight: 600; opacity: .7; }
  .btn-whatsapp svg { color: #25d366; }
  .btn-telegram svg { color: #2aabee; }
  .btn-discord svg { color: #5865f2; }
  a.btn:hover, a.btn:focus-visible { transform: translateY(-3px); box-shadow: 0 9px 0 rgba(0,0,0,.35); outline: none; }
  a.btn:active { transform: translateY(3px); box-shadow: 0 2px 0 rgba(0,0,0,.35); }
  .btn.off { opacity: .45; cursor: default; }
  footer { margin-top: 28px; font-size: 13px; font-weight: 600; opacity: .7; animation: fade .5s 2s both; }
  @keyframes pop { from { transform: scale(0) rotate(-20deg); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes float { 50% { transform: translateY(-8px); } }
  @keyframes drop { from { transform: translateY(-120px) scale(.4) rotate(-8deg); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes wobble { 50% { transform: rotate(-2deg) scale(1.03); } }
  @keyframes rise { from { transform: translateY(30px); opacity: 0; } to { transform: none; opacity: 1; } }
  @keyframes fade { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
</style>
</head>
<body>
<main>
  <img class="avatar" src="${avatar}" alt="Ping - MasterAI avatar">
  <h1 class="logo"><img src="${logo}" alt="Ping!"></h1>
  <p class="tag">MasterAI</p>
  <p class="sub">Chat, make pictures and set reminders. Pick your app:</p>
  <nav class="links">
    ${button('whatsapp', 'WhatsApp', links.whatsapp, 1.4)}
    ${button('telegram', 'Telegram', links.telegram, 1.55)}
    ${button('discord', 'Discord', links.discord, 1.7, 'Add to your server')}
  </nav>
  <footer>Made by Karan Singh</footer>
</main>
</body>
</html>`;
}
