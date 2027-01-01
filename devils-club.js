'use strict';
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'devilsSetup.json');
const CATEGORY = '1587446279062036632';
const ROLE = '1587445552847523942';
const VM = '1587445717809627137';
const name = 'Loco Devils XI';
function load() { return fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null; }
function save(data) { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(data, null, 2)); fs.renameSync(FILE + '.tmp', FILE); }
function config() {
  const data = load();
  if (!data?.completedAt) return null;
  // The original setup linked the former Devils XI TC club. Keep its Discord
  // channels, but use the verified Loco Devils XI club for match statistics.
  const club = String(data.clubId) === '21821'
    ? { clubId: '3012401', eaName: name }
    : {};
  return { ...data, ...club, name, roleId: ROLE, vmRoleId: VM, clubName: name,
    channelId: data.channels.stats, firstWeek: '2026-12-28' };
}
function styled(text) {
  return [...text].map(c => /[A-Z]/.test(c) ? String.fromCodePoint(0x1d63c + c.charCodeAt(0) - 65) : /[a-z]/.test(c) ? String.fromCodePoint(0x1d656 + c.charCodeAt(0) - 97) : c).join('');
}
const specs = [
  ['adminLineup','🛠️','Admin-Aufstellung-Loco-Devils-XI','admin'],
  ['adminRanking','⚙️','Admin-Power-Ranking-Loco-Devils-XI','admin'],
  ['announcements','📢','Ankündigungen','text'], ['chat','💬','Loco-Devils-XI-Chat','chat'],
  ['roster','📋','Kaderliste','text'], ['concept','🧠','Spielkonzept','text'],
  ['facilities','🏟️','Club-Facilities','text'], ['lineup','📋','Aufstellung','text'], ['stats','📊','Spielstatistiken','text'],
  ['form','📈','Spieler-Formkurve','text'], ['hall','🏆','Ruhmeshalle','text'],
  ['ranking','⚡','Loco-Devils-XI-Power-Ranking','text'], ['award','👑','Devil-der-Woche','text'],
  ['matchday','🎙️','Loco Devils XI Matchday','voice'], ['chill','🎙️','Loco Devils XI Chillzone','voice'],
];
async function provisionOnce() {
  if (load()?.completedAt) return;
  require('dotenv').config({ quiet: true });
  const { REST, Routes, PermissionFlagsBits: P } = require('discord.js');
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  const category = await rest.get(Routes.channel(CATEGORY));
  if (category.type !== 4 || !category.guild_id) throw Error('Devils category invalid');
  const guildId = category.guild_id;
  const route = Routes.guildChannels(guildId);
  const roles = await rest.get(Routes.guildRoles(guildId));
  for (const id of [ROLE, VM]) if (!roles.some(r => r.id === id)) throw Error('Devils role missing: ' + id);
  const me = await rest.get(Routes.user('@me'));
  const bits = keys => keys.reduce((n,k) => n | (P[k] || 0n), 0n).toString();
  const read = bits(['ViewChannel','ReadMessageHistory','AddReactions','UseApplicationCommands']);
  const write = bits(['SendMessages','SendMessagesInThreads','CreatePublicThreads','CreatePrivateThreads','AttachFiles','EmbedLinks','SendVoiceMessages','SendPolls']);
  const voice = bits(['Connect','Speak','Stream','UseVAD','UseEmbeddedActivities','UseSoundboard','UseExternalSounds']);
  const manager = bits(['ViewChannel','ReadMessageHistory','AddReactions','UseApplicationCommands','SendMessages','SendMessagesInThreads','CreatePublicThreads','CreatePrivateThreads','AttachFiles','EmbedLinks','ManageMessages','ManageThreads','ManageChannels','PinMessages','MentionEveryone','Connect','Speak','Stream','UseVAD','MoveMembers','MuteMembers','DeafenMembers','ManageRoles','SendPolls']);
  const botRoles = roles.filter(r => r.tags?.bot_id && /loco.*(vote|secretary)/i.test(r.name));
  const overwrites = kind => [
    { id: guildId, type: 0, allow: '0', deny: P.ViewChannel.toString() },
    { id: ROLE, type: 0, allow: kind === 'admin' ? '0' : (BigInt(read) | (kind === 'chat' ? BigInt(write) : 0n) | (kind === 'voice' ? BigInt(voice) : 0n)).toString(), deny: kind === 'admin' ? P.ViewChannel.toString() : kind === 'chat' ? '0' : write },
    { id: VM, type: 0, allow: manager, deny: '0' },
    { id: me.id, type: 1, allow: manager, deny: '0' },
    ...botRoles.map(r => ({ id: r.id, type: 0, allow: manager, deny: '0' })),
  ];
  const initial = await rest.get(route);
  const state = load() || { categoryId: CATEGORY, guildId, channels: {} };
  // Reuse the same glyph style as the existing club, including its separator.
  const sample = initial.find(c => /📋/.test(c.name) && c.parent_id === '1544644642811936849');
  const separator = sample?.name.includes('︱') ? '︱' : '┃';
  const fancy = sample ? /[\u{1D400}-\u{1D7FF}]/u.test(sample.name) : true;
  await rest.patch(Routes.channel(CATEGORY), { body: { permission_overwrites: overwrites('text') } });
  for (const [key,emoji,label,kind] of specs) {
    const channelName = emoji + separator + (kind === 'voice' ? label : fancy ? styled(label) : label.toLowerCase());
    const current = await rest.get(route);
    const matches = current.filter(c => c.parent_id === CATEGORY && (c.id === state.channels[key] || c.name === channelName));
    if (matches.length > 1) throw Error('Duplicate Devils channel: ' + key);
    const body = { name: channelName, type: kind === 'voice' ? 2 : 0, parent_id: CATEGORY, permission_overwrites: overwrites(kind) };
    // Create with inherited category permissions first. Discord validates permissions
    // in a guild-level POST differently from an existing channel overwrite PATCH.
    const channel = matches[0] || await rest.post(route, { body: { name: body.name, type: body.type, parent_id: CATEGORY } });
    state.channels[key] = channel.id; save(state);
    await rest.patch(Routes.channel(channel.id), { body: { permission_overwrites: body.permission_overwrites } });
  }
  await rest.patch(route, { body: specs.map(([key],position) => ({ id: state.channels[key], position })) });
  const verified = await rest.get(route);
  for (const [key,,,kind] of specs) {
    const channel = verified.find(c => c.id === state.channels[key]);
    if (!channel || channel.parent_id !== CATEGORY || channel.type !== (kind === 'voice' ? 2 : 0)) throw Error('Devils channel verification failed: ' + key);
    for (const expected of overwrites(kind)) {
      const actual = channel.permission_overwrites.find(o => o.id === expected.id && o.type === expected.type);
      if (!actual || actual.allow !== expected.allow || actual.deny !== expected.deny) throw Error('Devils permissions verification failed: ' + key);
    }
  }
  try {
    const clubs = await require('./power-ranking/ea-client').searchClubs('Devils XI TC', 'common-gen5');
    const exact = clubs.filter(c => c.name.trim().toLowerCase() === 'devils xi tc');
    if (exact.length === 1) { state.clubId = exact[0].clubId; state.eaName = exact[0].name; }
    else console.warn('[devils-setup] EA exact club not unique:', JSON.stringify(clubs));
  } catch (e) { console.warn('[devils-setup] EA search:', e.message); }
  state.completedAt = new Date().toISOString(); save(state);
  console.log('[devils-setup] VERIFIED ' + JSON.stringify(state));
}
module.exports = { config, provisionOnce, specs, styled, ROLE, VM, CATEGORY };
