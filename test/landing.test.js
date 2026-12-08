import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLinks, renderLandingPage } from '../src/web/landingPage.js';

test('buildLinks makes wa.me, t.me and Discord links', () => {
  const links = buildLinks({ whatsappNumber: '+91 98765 43210', telegramUsername: '@PingBot', discordInviteUrl: 'https://discord.com/oauth2/authorize?client_id=1' });
  assert.equal(links.whatsapp, 'https://wa.me/919876543210');
  assert.equal(links.telegram, 'https://t.me/PingBot');
  assert.equal(links.discord, 'https://discord.com/oauth2/authorize?client_id=1');
  assert.deepEqual(buildLinks({ discordInviteUrl: 'javascript:alert(1)' }), { whatsapp: '', telegram: '', discord: '' });
});

test('landing page shows links, and "Coming soon" for missing ones', () => {
  const html = renderLandingPage(buildLinks({ telegramUsername: 'PingBot' }));
  assert.match(html, /href="https:\/\/t\.me\/PingBot"/);
  assert.equal((html.match(/Coming soon/g) || []).length, 2);
  assert.match(html, /data:image\/jpeg;base64,/);
});

test('default links open the real WhatsApp and Discord bot', async () => {
  const { DEFAULT_LINKS } = await import('../src/web/landingPage.js');
  const links = buildLinks(DEFAULT_LINKS);
  assert.equal(links.whatsapp, 'https://wa.me/917318441878');
  assert.match(links.discord, /client_id=1579486780749783071/);
  assert.match(renderLandingPage(links), /Made by Karan Singh/);
});
