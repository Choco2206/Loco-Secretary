'use strict';

// Daily automatic ranking: 20:00–04:00 Europe/Berlin.

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const { getClubMembers, getFriendlyMatches, searchClubs } = require('./power-ranking/ea-client');
const squadStore = require('./power-ranking/store');
const { MAX_POINTS_PER_MATCH, POSITION_LABELS, SCORING, normalizePosition, scorePerformance } = require('./power-ranking/scoring');
const { publishAward, TEXT_VERSION, LOCOLINHO_AWARD, DEVILS_AWARD, verifyDevilsTemplate } = require('./power-ranking/weekly-award');

function createRanking({ channels: CHANNELS, roleId, store, clubName, componentPrefix = '', awardBranding, title = 'Loco Power Ranking', vmRoleId }) {
const adminTitle = `👑 ${title} · Admin`;
const rankingTitle = `👑 ${title}`;
const componentId = (id) => componentPrefix + id;
const OWNER_USER_ID = '1425580097661833443';
const ACCENT_COLOR = 0xe84a8a;
const POLL_INTERVAL_MS = 10 * 60 * 1000;
const MAX_SESSION_MS = 12 * 60 * 60 * 1000;
const PLAYER_PAGE_SIZE = 20;
const pendingClubSearches = new Map();
const pendingPlayerSelections = new Map();
const pendingAdminPlayerSelections = new Map();
let captureRunning = false;
let refreshRunning = false;
let weeklyRunning = false;
let scheduleRunning = false;

function isAdmin(interaction) {
  return (vmRoleId && interaction.channelId === CHANNELS.admin && (interaction.member?.roles?.cache?.has(vmRoleId) || interaction.member?.roles?.includes?.(vmRoleId)))
    || interaction.user.id === OWNER_USER_ID
    || (clubName === 'Locolinho' && interaction.channelId === CHANNELS.admin && interaction.user.id === '1509591285567328336')
    || interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
}

function berlinDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function scheduledWindow(now = new Date()) {
  const hour = Number(berlinDateParts(now).hour);
  const start = new Date(now);
  start.setUTCSeconds(0, 0);
  // Walk real hours to preserve Berlin boundaries across both DST changes.
  while (Number(berlinDateParts(start).hour) !== 20) start.setUTCHours(start.getUTCHours() - 1);
  start.setUTCMinutes(0);
  const end = new Date(start);
  do { end.setUTCHours(end.getUTCHours() + 1); }
  while (Number(berlinDateParts(end).hour) !== 4);
  return { startedAt: start.toISOString(), endedAt: end.toISOString(), active: hour >= 20 || hour < 4 };
}

async function syncScheduledSession(client, guild, now = new Date()) {
  if (scheduleRunning) return;
  scheduleRunning = true;
  try {
    const window = scheduledWindow(now);
    let data = store.load();
    if (!data.club) return;
    if (data.session?.scheduledEndAt && now >= new Date(data.session.scheduledEndAt)) {
      await stopSession(client, guild, 'scheduled_end', data.session.scheduledEndAt);
      data = store.load();
    }
    if (window.active && !data.session && data.lastSession?.scheduleKey !== window.startedAt) {
      store.update(next => {
        next.session = { startedAt: window.startedAt, scheduledEndAt: window.endedAt,
          scheduleKey: window.startedAt, startedBy: 'automatic', baselineMatchIds: [] };
        return next;
      });
      await refreshPanels(client, guild);
      await captureWindow(client, guild, store.load().session);
    } else if (window.active && data.session && !data.session.scheduledEndAt) {
      store.update(next => {
        if (next.session) Object.assign(next.session, { scheduledEndAt: window.endedAt, scheduleKey: window.startedAt });
        return next;
      });
    }
  } finally { scheduleRunning = false; }
}

function formatBerlin(value) {
  if (!value) return '–';
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));
}

function weekKey(value = new Date()) {
  // Durch den Sieben-Stunden-Versatz zählt Montag 00:00–06:59 Uhr noch zur Vorwoche.
  const shifted = new Date(new Date(value).getTime() - 7 * 60 * 60 * 1000);
  const local = berlinDateParts(shifted);
  const date = new Date(Date.UTC(Number(local.year), Number(local.month) - 1, Number(local.day), 12));
  const weekday = date.getUTCDay() || 7;
  const thursday = new Date(date);
  thursday.setUTCDate(thursday.getUTCDate() + 4 - weekday);
  const isoYear = thursday.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4, 12));
  const firstWeekday = firstThursday.getUTCDay() || 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() + 4 - firstWeekday);
  const calendarWeek = 1 + Math.round((thursday - firstThursday) / 604800000);
  return `${isoYear}-W${String(calendarWeek).padStart(2, '0')}`;
}

function eaMatchId(match) {
  return String(match?.matchId ?? match?.match_id ?? match?.id ?? '');
}

function matchTimestamp(match) {
  const raw = match?.timestamp ?? match?.matchTimestamp ?? match?.match_timestamp ?? match?.date;
  if (raw === null || raw === undefined || raw === '') return null;
  if (/^\d+$/.test(String(raw))) {
    const number = Number(raw);
    return new Date(number < 100000000000 ? number * 1000 : number).toISOString();
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function clubMap(match) {
  return match?.clubs || match?.teams || {};
}

function clubEntry(match, clubId) {
  return Object.entries(clubMap(match)).find(([key, club]) =>
    String(key) === String(clubId)
      || String(club?.clubId ?? club?.club_id ?? club?.details?.clubId ?? '') === String(clubId));
}

function clubGoals(club) {
  const value = Number(club?.goals ?? club?.score ?? club?.goalsFor);
  return Number.isFinite(value) ? value : null;
}

function parseMatch(match, configuredClub, sessionStartedAt) {
  const id = eaMatchId(match);
  const ownEntry = clubEntry(match, configuredClub.clubId);
  if (!id || !ownEntry) return null;
  const [rawClubId, ownClub] = ownEntry;
  const opponentEntry = Object.entries(clubMap(match)).find(([key, club]) =>
    String(key) !== String(rawClubId)
      && String(club?.clubId ?? club?.club_id ?? club?.details?.clubId ?? key) !== String(configuredClub.clubId));
  const [, opponentClub = {}] = opponentEntry || [];
  const friendly = require('./friendly-matches/model').parseMatch(match, { clubId: String(configuredClub.clubId) });
  const ownGoals = friendly?.own.goals ?? clubGoals(ownClub);
  const opponentGoals = friendly?.opponent.goals ?? clubGoals(opponentClub);
  const players = match?.players?.[rawClubId]
    || match?.players?.[configuredClub.clubId]
    || {};
  const performances = [];

  for (const [playerId, player] of Object.entries(players || {})) {
    const position = normalizePosition(player?.pos ?? player?.position);
    const playerName = player?.playername ?? player?.playerName ?? player?.name;
    const rating = Number(player?.rating);
    if (!position || !playerName || !Number.isFinite(rating)) continue;
    const cleanSheets = Math.max(
      Number(player.cleansheetsany) || 0,
      Number(player.cleansheetsdef) || 0,
      Number(player.cleansheetsgk) || 0,
      opponentGoals === 0 ? 1 : 0
    );
    const row = {
      playerId: String(playerId),
      playerName: String(playerName),
      position,
      rating,
      goals: Number(player.goals) || 0,
      assists: Number(player.assists) || 0,
      manOfTheMatch: Number(player.man_of_the_match ?? player.mom) || 0,
      tacklesMade: Number(player.tacklesmade ?? player.tacklesMade) || 0,
      saves: Number(player.saves ?? player.gkSaves) || 0,
      cleanSheets,
      passesMade: Number(player.passesmade ?? player.passesMade) || 0,
    };
    row.points = scorePerformance(row);
    performances.push(row);
  }

  return {
    id,
    clubId: String(configuredClub.clubId),
    timestamp: matchTimestamp(match) || new Date().toISOString(),
    capturedAt: new Date().toISOString(),
    sessionStartedAt,
    ownGoals,
    opponentGoals,
    opponentName: String(opponentClub?.name ?? opponentClub?.clubName ?? opponentClub?.details?.name ?? 'Unbekannter Gegner'),
    excluded: false,
    performances,
  };
}

async function fetchMembers(guild) {
  try {
    await guild.members.list({ limit: 1000 });
  } catch (error) {
    console.error('[power-ranking] Mitgliederliste nicht vollständig geladen:', error.message);
  }
  return [...guild.members.cache.values()]
    .filter((member) => !member.user.bot && member.roles.cache.has(roleId));
}

async function channel(client, id) {
  return client.channels.cache.get(id) || client.channels.fetch(id).catch(() => null);
}

function adminButtons(active) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(componentId('pr_club_search')).setLabel('EA-Club suchen').setEmoji('🔎').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(componentId('pr_start')).setLabel('Wertung starten').setEmoji('▶️').setStyle(ButtonStyle.Success).setDisabled(active),
      new ButtonBuilder().setCustomId(componentId('pr_stop')).setLabel('Wertung beenden').setEmoji('⏹️').setStyle(ButtonStyle.Danger).setDisabled(!active),
      new ButtonBuilder().setCustomId(componentId('pr_check')).setLabel('EA jetzt prüfen').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(componentId('pr_manage_matches')).setLabel('Spiele verwalten').setEmoji('📋').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(componentId('pr_admin_link')).setLabel('EA-ID zuweisen').setEmoji('🎮').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(componentId('pr_unlink_player')).setLabel('EA-Link löschen').setEmoji('🔗').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(componentId('pr_refresh')).setLabel('Übersicht aktualisieren').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

function platformMenu() {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(componentId('pr_platform'))
      .setPlaceholder('Plattform auswählen')
      .addOptions([
        { label: 'PS5 / Xbox Series / PC', value: 'common-gen5', description: 'Aktuelle Konsolen- und PC-Generation' },
        { label: 'PS4 / Xbox One', value: 'common-gen4', description: 'Vorherige Konsolengeneration' },
      ])
  );
}

function clubNameModal(platform) {
  return new ModalBuilder()
    .setCustomId(componentId(`pr_club_modal:${platform}`))
    .setTitle('EA-Club suchen')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('club_name')
        .setLabel('Exakter Clubname')
        .setPlaceholder(clubName)
        .setRequired(true)
        .setMaxLength(40)
        .setStyle(TextInputStyle.Short)
    ));
}

async function upsertBotMessage(targetChannel, title, payload, storedId) {
  let message = storedId ? await targetChannel.messages.fetch(storedId).catch(() => null) : null;
  if (!message) {
    const messages = await targetChannel.messages.fetch({ limit: 30 }).catch(() => null);
    message = messages && [...messages.values()].find((item) =>
      item.author?.id === targetChannel.client.user.id && item.embeds?.[0]?.title === title);
  }
  if (message) {
    await message.edit(payload);
    return message;
  }
  return targetChannel.send(payload);
}

async function ensureAdminPanel(client, guild) {
  const target = await channel(client, CHANNELS.admin);
  if (!target?.isTextBased()) return;
  const data = store.load();
  const members = (await fetchMembers(guild)).sort((a, b) => a.displayName.localeCompare(b.displayName, 'de'));
  const lines = members.map((member) => {
    const link = data.links[member.id];
    const valid = link && String(link.clubId) === String(data.club?.clubId);
    return valid
      ? `✅ <@${member.id}> · **${link.playerName}**`
      : `❌ <@${member.id}> · ${link ? 'für diesen Club neu verknüpfen' : 'nicht verknüpft'}`;
  });
  const linked = members.filter((member) => String(data.links[member.id]?.clubId) === String(data.club?.clubId)).length;
  const session = data.session;
  const status = session
    ? `🟢 **Wertung läuft**\nGestartet: ${formatBerlin(session.startedAt)} ${session.startedBy === 'automatic' ? 'automatisch' : 'von <@' + session.startedBy + '>'}`
    : '🔴 **Wertung ausgeschaltet**';
  const club = data.club
    ? `**EA-Club:** ${data.club.name}\n**Plattform:** ${data.club.platformLabel}\n**Interne Club-ID:** ${data.club.clubId}`
    : '**EA-Club:** noch nicht eingerichtet';
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setTitle(adminTitle)
    .setDescription([status, '⏰ Automatisch täglich 20:00–04:00 Uhr · deutsche Zeit · Prüfung alle 10 Minuten', '', club, '', `**Verknüpft: ${linked}/${members.length}**`, lines.join('\n') || `Keine Spieler mit der Rolle ${clubName} gefunden.`].join('\n'))
    .setFooter({ text: 'Die Club-ID wird automatisch über die EA-Clubsuche ermittelt.' })
    .setTimestamp();
  const message = await upsertBotMessage(target, adminTitle, {
    embeds: [embed], components: adminButtons(Boolean(session)), allowedMentions: { parse: [] },
  }, data.messages.admin);
  if (message.id !== data.messages.admin) store.update((next) => { next.messages.admin = message.id; return next; });
}

function aggregateRanking(data, eligibleDiscordIds, targetWeek = weekKey(), { useStoredPoints = false } = {}) {
  const linkByPlayerId = new Map();
  const linkByPlayerName = new Map();
  for (const [discordId, link] of Object.entries(data.links)) {
    if (eligibleDiscordIds.has(discordId)) {
      const linked = { discordId, ...link };
      if (link.playerId) linkByPlayerId.set(`${link.clubId || 'legacy'}:${link.playerId}`, linked);
      if (link.playerName) {
        linkByPlayerName.set(`${link.clubId || 'legacy'}:${normalizePlayerName(link.playerName)}`, linked);
      }
    }
  }
  const rows = new Map();
  for (const match of Object.values(data.matches)) {
    if (match.excluded || weekKey(match.timestamp) !== targetWeek) continue;
    for (const performance of match.performances || []) {
      const link = linkByPlayerId.get(`${match.clubId || 'legacy'}:${performance.playerId}`)
        || linkByPlayerName.get(`${match.clubId || 'legacy'}:${normalizePlayerName(performance.playerName)}`);
      if (!link) continue;
      const row = rows.get(link.discordId) || {
        discordId: link.discordId, playerName: link.playerName, points: 0, matches: 0,
        ratingTotal: 0, goals: 0, assists: 0, saves: 0, cleanSheets: 0,
        manOfTheMatch: 0, tacklesMade: 0, passesMade: 0, positions: {},
      };
      const storedPoints = useStoredPoints || !normalizePosition(performance.position) ? performance.points : null;
      row.points += Number(storedPoints ?? scorePerformance(performance));
      row.matches += 1;
      row.ratingTotal += Number(performance.rating) || 0;
      row.goals += Number(performance.goals) || 0;
      row.assists += Number(performance.assists) || 0;
      row.saves += Number(performance.saves) || 0;
      row.cleanSheets += Number(performance.cleanSheets) || 0;
      row.tacklesMade += Number(performance.tacklesMade) || 0;
      row.passesMade += Number(performance.passesMade) || 0;
      row.manOfTheMatch += Number(performance.manOfTheMatch) || 0;
      row.positions[performance.position] = (row.positions[performance.position] || 0) + 1;
      rows.set(link.discordId, row);
    }
  }
  return [...rows.values()].map((row) => {
    const position = Object.entries(row.positions)
      .sort((a, b) => b[1] - a[1])[0]?.[0] || 'forward';
    return {
      ...row,
      position,
      points: Number(row.points.toFixed(2)),
      pointsPerGame: Number((row.points / row.matches).toFixed(2)),
      averageRating: Number((row.ratingTotal / row.matches).toFixed(2)),
    };
  }).sort((a, b) => b.points - a.points
    || b.matches - a.matches);
}

function points(value) {
  return Number(value || 0).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

function linkButton() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(componentId('pr_link_player')).setLabel('EA-Profil verknüpfen').setEmoji('🎮').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(componentId('pr_show_me')).setLabel('Meine Werte').setEmoji('📊').setStyle(ButtonStyle.Secondary)
  );
}


function scoringExplanationFields() {
  const number = (value) => Number(value).toLocaleString('de-DE');
  const icons = { goalkeeper: '🧤', defender: '🛡️', midfielder: '⚙️', forward: '⚡' };
  const fields = [{
    name: '📖 So werden die Punkte berechnet',
    value: `Die Punkte jedes gewerteten Spiels werden zur Wochensumme addiert. Für jede Position gelten **maximal ${MAX_POINTS_PER_MATCH} Punkte pro Spiel**. EA-Spielnote und Man of the Match werden als Statistik angezeigt. Pässe zählen in vollen 5er-Blöcken je Spiel.`,
  }];
  for (const [position, label] of Object.entries(POSITION_LABELS)) {
    const scoring = SCORING[position];
    const parts = [
      `Tor: **+${number(scoring.goal)}**`,
      `Vorlage: **+${number(scoring.assist)}**`,
    ];
    if (scoring.cleanSheet) parts.push(`Zu null: **+${number(scoring.cleanSheet)}**`);
    if (scoring.tackle) parts.push(`Erfolgreiches Tackling: **+${number(scoring.tackle)}**`);
    if (scoring.fivePasses) parts.push(`Je 5 erfolgreiche Pässe: **+${number(scoring.fivePasses)}**`);
    if (scoring.save) parts.push(`Parade: **+${number(scoring.save)}**`);
    fields.push({ name: `${icons[position]} ${label}`, value: parts.join(' · ') });
  }
  fields.push({
    name: '🏆 Wer steht vorne?',
    value: 'Die höchste Gesamtpunktzahl gewinnt. Bei gleicher Punktzahl zählen zuerst mehr gewertete Spiele. Positionsführende werden nach der am häufigsten gespielten Positionsgruppe zugeordnet. Es zählen nur verknüpfte Spieler mit der passenden Clubrolle und freigegebene Spiele aus den gestarteten Wertungszeiträumen.',
  });
  return fields;
}

async function ensureRanking(client, guild) {
  if (refreshRunning) return;
  refreshRunning = true;
  try {
    const target = await channel(client, CHANNELS.ranking);
    if (!target?.isTextBased()) return;
    const data = store.load();
    const members = await fetchMembers(guild);
    const eligibleIds = new Set(members.map((member) => member.id));
    const ranking = aggregateRanking(data, eligibleIds);
    const currentWeek = weekKey();
    const list = ranking.slice(0, 15).map((row, index) =>
      `**${index + 1}.** <@${row.discordId}> · ${POSITION_LABELS[row.position]} · **${points(row.points)} Pkt.** · ${row.matches} Sp.`);
    const positionIcons = { goalkeeper: '🧤', defender: '🛡️', midfielder: '⚙️', forward: '⚡' };
    const leaders = Object.keys(POSITION_LABELS).map((position) => {
      const leader = ranking.find((row) => row.position === position);
      return leader
        ? `${positionIcons[position]} **${POSITION_LABELS[position]}:** <@${leader.discordId}> · ${points(leader.points)} Pkt.`
        : `${positionIcons[position]} **${POSITION_LABELS[position]}:** noch keine Wertung`;
    });
    const status = data.session ? '🟢 Wertung läuft' : '🔴 Wertung ausgeschaltet';
    const embed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setTitle(rankingTitle)
      .setDescription([
        `**${currentWeek.replace('-W', ' · KW ')}** · ${status}`,
        '', '**GESAMTRANKING**', list.join('\n') || '*Noch keine gewerteten Spiele in dieser Woche.*',
        '', '**POSITIONSFÜHRENDE**', ...leaders,
      ].join('\n'))
      .addFields(...scoringExplanationFields())
      .setFooter({ text: 'Montag 07:00 Uhr beginnt eine neue Rankingwoche.' })
      .setTimestamp();
    const message = await upsertBotMessage(target, rankingTitle, {
      embeds: [embed], components: [linkButton()], allowedMentions: { parse: [] },
    }, data.messages.ranking);
    if (message.id !== data.messages.ranking) store.update((next) => { next.messages.ranking = message.id; return next; });
  } finally {
    refreshRunning = false;
  }
}

async function refreshPanels(client, guild) {
  await ensureAdminPanel(client, guild);
  await ensureRanking(client, guild);
}

async function captureWindow(client, guild, window) {
  if (captureRunning || !window) return { added: 0, skipped: true };
  captureRunning = true;
  try {
    const data = store.load();
    if (!data.club) throw new Error('Es ist noch kein EA-Club eingerichtet.');
    const matches = await getFriendlyMatches(data.club.clubId, data.club.platform, 50);
    const baseline = new Set(window.baselineMatchIds || []);
    const startMs = new Date(window.startedAt).getTime();
    const endMs = window.endedAt || window.scheduledEndAt ? new Date(window.endedAt || window.scheduledEndAt).getTime() : Infinity;
    let added = 0;
    store.update((next) => {
      for (const match of matches) {
        const id = eaMatchId(match);
        if (!id || next.matches[id] || baseline.has(id)) continue;
        const timestamp = matchTimestamp(match);
        const time = timestamp ? new Date(timestamp).getTime() : Date.now();
        if (time < startMs || time > endMs) continue;
        const parsed = parseMatch(match, next.club, window.startedAt);
        if (!parsed) continue;
        next.matches[id] = parsed;
        added += 1;
      }
      if (next.session && String(next.session.startedAt) === String(window.startedAt)) {
        next.session.lastCheckedAt = new Date().toISOString();
      }
      return next;
    });
    if (added) await refreshPanels(client, guild);
    return { added, available: matches.length };
  } finally {
    captureRunning = false;
  }
}

async function startSession(client, guild, userId) {
  const data = store.load();
  if (!data.club) throw new Error('Richte zuerst den EA-Club ein.');
  if (data.session) throw new Error('Die Wertung läuft bereits.');
  const matches = await getFriendlyMatches(data.club.clubId, data.club.platform, 50);
  const session = {
    startedAt: new Date().toISOString(),
    startedBy: userId,
    baselineMatchIds: matches.map(eaMatchId).filter(Boolean),
    lastCheckedAt: new Date().toISOString(),
  };
  store.update((next) => { next.session = session; return next; });
  await refreshPanels(client, guild);
  return session;
}

async function stopSession(client, guild, reason = 'manual', endedAt = new Date().toISOString()) {
  const before = store.load();
  if (!before.session) throw new Error('Die Wertung läuft aktuell nicht.');
  const window = { ...before.session, endedAt };
  const capture = await captureWindow(client, guild, window);
  store.update((next) => {
    next.lastSession = { ...window, stoppedReason: reason };
    next.session = null;
    return next;
  });
  await refreshPanels(client, guild);

  // EA liefert das letzte beendete Spiel gelegentlich verspätet. Drei stille Nachprüfungen fangen das ab.
  for (const delay of [2, 5, 10]) {
    const timer = setTimeout(() => captureWindow(client, guild, window).catch((error) =>
      console.error('[power-ranking] Nachprüfung fehlgeschlagen:', error.message)), delay * 60 * 1000);
    if (typeof timer.unref === 'function') timer.unref();
  }
  return capture;
}

function availablePlayers(matches, clubId) {
  const unique = new Map();
  for (const match of matches) {
    const ownEntry = clubEntry(match, clubId);
    if (!ownEntry) continue;
    const [rawClubId] = ownEntry;
    const players = match?.players?.[rawClubId] || match?.players?.[clubId] || {};
    for (const [playerId, player] of Object.entries(players || {})) {
      const name = player?.playername ?? player?.playerName ?? player?.name;
      if (name) unique.set(String(playerId), String(name));
    }
  }
  return [...unique.entries()].map(([playerId, playerName]) => ({ playerId, playerName }))
    .sort((a, b) => a.playerName.localeCompare(b.playerName, 'de'));
}

function normalizePlayerName(value) {
  return String(value || '').normalize('NFKC').trim().toLocaleLowerCase('de-DE');
}

function mergeClubMembersWithRecentIds(members, recentPlayers) {
  const recentByName = new Map(recentPlayers.map((player) => [normalizePlayerName(player.playerName), player]));
  const unique = new Map();
  for (const member of members || []) {
    const playerName = String(member.playerName || '').trim();
    const normalized = normalizePlayerName(playerName);
    if (!normalized || unique.has(normalized)) continue;
    unique.set(normalized, {
      playerName,
      playerId: recentByName.get(normalized)?.playerId || null,
    });
  }
  return [...unique.values()].sort((a, b) => a.playerName.localeCompare(b.playerName, 'de'));
}

function paginatePlayers(players, requestedPage = 0) {
  const pageCount = Math.max(1, Math.ceil(players.length / PLAYER_PAGE_SIZE));
  const page = Math.max(0, Math.min(Number(requestedPage) || 0, pageCount - 1));
  return {
    page,
    pageCount,
    offset: page * PLAYER_PAGE_SIZE,
    items: players.slice(page * PLAYER_PAGE_SIZE, (page + 1) * PLAYER_PAGE_SIZE),
  };
}

function playerSelectionPayload(players, requestedPage = 0, prefix = 'pr_player') {
  const result = paginatePlayers(players, requestedPage);
  const select = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(componentId(`${prefix}_select`))
      .setPlaceholder(`EA-Profil auswählen · Seite ${result.page + 1}/${result.pageCount}`)
      .addOptions(result.items.map((player, index) => ({
        label: player.playerName.slice(0, 100),
        value: String(result.offset + index),
      })))
  );
  const navigation = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(componentId(`${prefix}_previous`))
      .setLabel('Zurück')
      .setEmoji('⬅️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(result.page === 0),
    new ButtonBuilder()
      .setCustomId(componentId(`${prefix}_next`))
      .setLabel('Weiter')
      .setEmoji('➡️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(result.page >= result.pageCount - 1)
  );
  return {
    content: `Wähle dein eigenes EA-Spielerprofil aus. **Seite ${result.page + 1} von ${result.pageCount}**`,
    components: result.pageCount > 1 ? [select, navigation] : [select],
    page: result.page,
  };
}

async function handlePlayerLink(interaction, client) {
  if (!interaction.member.roles.cache.has(roleId)) {
    return interaction.reply({ content: `Diese Funktion ist nur für Spieler mit der Rolle ${clubName}.`, flags: MessageFlags.Ephemeral });
  }
  const data = store.load();
  if (!data.club) return interaction.reply({ content: 'Der EA-Club wurde noch nicht eingerichtet.', flags: MessageFlags.Ephemeral });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [members, matches] = await Promise.all([
    getClubMembers(data.club.clubId, data.club.platform),
    getFriendlyMatches(data.club.clubId, data.club.platform, 50),
  ]);
  const claimedIds = new Map(Object.entries(data.links)
    .filter(([, link]) => String(link.clubId) === String(data.club.clubId))
    .map(([discordId, link]) => [String(link.playerId), discordId]));
  const claimedNames = new Map(Object.entries(data.links)
    .filter(([, link]) => String(link.clubId) === String(data.club.clubId))
    .map(([discordId, link]) => [normalizePlayerName(link.playerName), discordId]));
  const players = mergeClubMembersWithRecentIds(members, availablePlayers(matches, data.club.clubId))
    .filter((player) => {
      const idOwner = player.playerId ? claimedIds.get(String(player.playerId)) : null;
      const nameOwner = claimedNames.get(normalizePlayerName(player.playerName));
      return (!idOwner || idOwner === interaction.user.id)
        && (!nameOwner || nameOwner === interaction.user.id);
    })
    .slice(0, 50);
  if (!players.length) return interaction.editReply(`EA hat aktuell keine freien Spielerprofile für ${clubName} geliefert.`);
  const selection = { players, page: 0, expiresAt: Date.now() + 10 * 60 * 1000 };
  pendingPlayerSelections.set(interaction.user.id, selection);
  return interaction.editReply(playerSelectionPayload(players, selection.page));
}

function recentMatchesMenu(data) {
  const matches = Object.values(data.matches).sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp))).slice(0, 25);
  if (!matches.length) return null;
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(componentId('pr_match_toggle')).setPlaceholder('Spiel ein-/ausschließen')
      .addOptions(matches.map((match) => ({
        label: `${match.excluded ? '🚫' : '✅'} ${match.ownGoals ?? '?'}:${match.opponentGoals ?? '?'} vs. ${match.opponentName}`.slice(0, 100),
        description: `${formatBerlin(match.timestamp)} · ${match.performances?.length || 0} Spielerwerte`.slice(0, 100),
        value: match.id,
      })))
  );
}

async function archiveWeekIfNeeded(client, guild) {
  if (weeklyRunning) return;
  weeklyRunning = true;
  try {
    await closeRankingWeek(client, guild);
    if (!CHANNELS.playerOfWeek) return;
    const archives = store.load().weeklyArchive;
    const pending = Object.entries(archives).filter(([, archive]) => archive.publicationStatus === 'pending'
      || (archive.publicationStatus === 'posted' && (
        (awardBranding && archive.channelId !== CHANNELS.playerOfWeek)
        || (archive.textMessageId && archive.textVersion !== TEXT_VERSION)
      )));
    if (!pending.length) return;
    const target = await channel(client, CHANNELS.playerOfWeek);
    if (!target?.isTextBased()) throw new Error('Loco-der-Woche-Kanal nicht erreichbar.');
    for (const [key, archive] of pending) {
      if (awardBranding && archive.channelId !== CHANNELS.playerOfWeek) {
        Object.assign(archive, { publicationStatus: 'pending', messageId: null, textMessageId: null });
      }
      // Keep the archived podium and scores; recover only missing counting statistics.
      const data = store.load();
      const recovered = aggregateRanking(data, new Set(archive.ranking.map((row) => row.discordId)), key, { useStoredPoints: true });
      archive.ranking = archive.ranking.map((row) => {
        const source = recovered.find((item) => item.discordId === row.discordId);
        if (!source || source.matches !== row.matches || source.points !== row.points) return row;
        return { ...row,
          tacklesMade: row.tacklesMade ?? source.tacklesMade,
          passesMade: row.passesMade ?? source.passesMade,
        };
      });
      await publishAward({
        target, guild, botId: client.user.id, key, archive, branding: awardBranding,
        savePublication: (publication) => store.update((next) => {
          Object.assign(next.weeklyArchive[key], publication, { ranking: archive.ranking, channelId: target.id });
          return next;
        }),
      });
    }
  } finally {
    weeklyRunning = false;
  }
}

async function closeRankingWeek(client, guild) {
  const current = weekKey();
  const data = store.load();
  const previous = data.currentWeekKey;
  if (!previous) {
    store.update((next) => { next.currentWeekKey = current; return next; });
    return;
  }
  if (previous === current) return;
  const members = await fetchMembers(guild);
  const eligibleIds = new Set(members.map((member) => member.id));
  const ranking = aggregateRanking(data, eligibleIds, previous);
  store.update((next) => {
    next.weeklyArchive[previous] ||= {
      closedAt: new Date().toISOString(), ranking, publicationStatus: 'pending',
    };
    next.currentWeekKey = current;
    return next;
  });
  await ensureRanking(client, guild);
}

function adminPlayerSelectionPayload(selection) {
  const p = playerSelectionPayload(selection.players, selection.page, 'pr_admin_player');
  return { ...p, content: `EA-Club **${selection.clubName}** · ID **${selection.clubId}**\nWähle das EA-Profil für <@${selection.targetId}> aus. **Seite ${p.page + 1}**`, allowedMentions: { parse: [] } };
}

function assignManualProfile(data, targetId, player, adminId, expectedClubId) {
  if (String(data.club?.clubId) !== String(expectedClubId)) throw new Error('Der verbundene Club wurde inzwischen geändert. Bitte erneut zuweisen.');
  const claimed = Object.entries(data.links).find(([id, link]) => id !== targetId && (
    (player.playerId && link.playerId && String(player.playerId) === String(link.playerId))
    || normalizePlayerName(player.playerName) === normalizePlayerName(link.playerName)));
  if (claimed) throw new Error('Dieses EA-Profil ist bereits einem anderen Discord-Spieler zugewiesen. Löse zuerst dessen EA-Verknüpfung.');
  data.links[targetId] = { ...player, clubId: String(data.club.clubId), linkedAt: new Date().toISOString(), linkedBy: adminId, source: 'admin_manual' };
  return data;
}

async function refreshPlayerForms(client) {
  try {
    await require('./player-form-hook').refresh(client, clubName);
    return true;
  } catch (error) {
    console.error('[power-ranking] Formkurven-Aktualisierung fehlgeschlagen:', error.message);
    return false;
  }
}

async function handleInteraction(interaction, client) {
  const customId = interaction.customId || '';
  if (!customId.startsWith(`${componentPrefix}pr_`) || !interaction.guild) return;
  const id = customId.slice(componentPrefix.length);

  try {
    if (interaction.isButton() && id === 'pr_admin_link') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ content: 'Wähle den Loco-Spieler aus, dem du ein EA-Profil zuweisen möchtest. Eine vorhandene Zuordnung dieses Spielers wird ersetzt.',
        components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(componentId('pr_admin_link_user')).setPlaceholder('Loco-Spieler auswählen').setMinValues(1).setMaxValues(1))], flags: MessageFlags.Ephemeral });
    }
    if (interaction.isUserSelectMenu() && id === 'pr_admin_link_user') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      await interaction.deferUpdate();
      const target = await interaction.guild.members.fetch(interaction.values[0]);
      if (target.user.bot || !target.roles.cache.has(roleId)) return interaction.editReply({ content: `Bitte ein Mitglied mit der Rolle ${clubName} auswählen.`, components: [] });
      const data = store.load();
      if (!data.club) return interaction.editReply({ content: 'Der EA-Club wurde noch nicht eingerichtet.', components: [] });
      const result = await Promise.allSettled([getClubMembers(data.club.clubId, data.club.platform), getFriendlyMatches(data.club.clubId, data.club.platform, 50)]);
      if (result[0].status !== 'fulfilled') throw new Error('Die EA-Clubmitglieder konnten nicht geladen werden. Bitte erneut versuchen.');
      const recent = result[1].status === 'fulfilled' ? availablePlayers(result[1].value, data.club.clubId) : [];
      const players = mergeClubMembersWithRecentIds(result[0].value, recent).filter(player => !Object.entries(data.links).some(([discordId, link]) => discordId !== target.id && (
        (player.playerId && link.playerId && String(player.playerId) === String(link.playerId))
        || normalizePlayerName(player.playerName) === normalizePlayerName(link.playerName))));
      if (!players.length) return interaction.editReply({ content: 'Keine freien EA-Profile in der Mitgliederliste des verbundenen Clubs gefunden.', components: [] });
      const selection = { players, page: 0, targetId: target.id, clubId: String(data.club.clubId), clubName: data.club.name, guildId: interaction.guild.id, expiresAt: Date.now() + 10 * 60 * 1000 };
      pendingAdminPlayerSelections.set(interaction.user.id, selection);
      const p = adminPlayerSelectionPayload(selection); selection.page = p.page;
      return interaction.editReply({ content: p.content, components: p.components, allowedMentions: p.allowedMentions });
    }
    if ((interaction.isButton() && ['pr_admin_player_previous', 'pr_admin_player_next'].includes(id))
      || (interaction.isStringSelectMenu() && id === 'pr_admin_player_select')) {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const selection = pendingAdminPlayerSelections.get(interaction.user.id);
      if (!selection || selection.expiresAt < Date.now() || selection.guildId !== interaction.guild.id) {
        pendingAdminPlayerSelections.delete(interaction.user.id);
        return interaction.update({ content: 'Die EA-Auswahl ist abgelaufen. Bitte erneut über EA-ID zuweisen starten.', components: [] });
      }
      if (interaction.isButton()) {
        selection.page += id === 'pr_admin_player_next' ? 1 : -1;
        const p = adminPlayerSelectionPayload(selection); selection.page = p.page;
        return interaction.update({ content: p.content, components: p.components, allowedMentions: p.allowedMentions });
      }
      const index = Number(interaction.values[0]);
      const player = Number.isInteger(index) && index >= 0 ? selection.players[index] : null;
      if (!player) return interaction.update({ content: 'Dieses EA-Profil konnte nicht zugeordnet werden. Bitte erneut starten.', components: [] });
      await interaction.deferUpdate();
      const target = await interaction.guild.members.fetch(selection.targetId);
      if (target.user.bot || !target.roles.cache.has(roleId)) return interaction.editReply({ content: `Dieser Spieler hat die Rolle ${clubName} nicht mehr.`, components: [] });
      store.update(next => assignManualProfile(next, selection.targetId, player, interaction.user.id, selection.clubId));
      pendingAdminPlayerSelections.delete(interaction.user.id);
      await refreshPlayerForms(client);
      await interaction.editReply({ content: `✅ <@${selection.targetId}> ist jetzt mit **${player.playerName}** verbunden. Ranking und Formkurve verwenden diese Zuordnung.`, components: [], allowedMentions: { parse: [] } });
      await refreshPanels(client, interaction.guild);
      return;
    }
    if (interaction.isButton() && id === 'pr_club_search') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      return interaction.reply({ content: 'Wähle zuerst die Plattform des Clubs:', components: [platformMenu()], flags: MessageFlags.Ephemeral });
    }
    if (interaction.isStringSelectMenu() && id === 'pr_platform') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      return interaction.showModal(clubNameModal(interaction.values[0]));
    }
    if (interaction.isModalSubmit() && id.startsWith('pr_club_modal:')) {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const platform = id.split(':')[1];
      const platformLabel = platform === 'common-gen5' ? 'PS5 / Xbox Series / PC' : 'PS4 / Xbox One';
      const clubName = interaction.fields.getTextInputValue('club_name').trim();
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const clubs = (await searchClubs(clubName, platform)).slice(0, 25);
      if (!clubs.length) return interaction.editReply(`EA hat keinen Club mit dem Namen **${clubName}** gefunden.`);
      pendingClubSearches.set(interaction.user.id, { platform, platformLabel, clubs, expiresAt: Date.now() + 10 * 60 * 1000 });
      const menu = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId(componentId('pr_club_select')).setPlaceholder('Gefundenen EA-Club auswählen')
          .addOptions(clubs.map((club) => ({ label: club.name.slice(0, 100), value: club.clubId, description: `EA Club-ID ${club.clubId}`.slice(0, 100) })))
      );
      return interaction.editReply({ content: 'Wähle den richtigen Club aus. Die ID speichert der Bot automatisch:', components: [menu] });
    }
    if (interaction.isStringSelectMenu() && id === 'pr_club_select') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const search = pendingClubSearches.get(interaction.user.id);
      if (!search || search.expiresAt < Date.now()) return interaction.update({ content: 'Die Clubsuche ist abgelaufen. Starte sie bitte erneut.', components: [] });
      const club = search.clubs.find((item) => item.clubId === interaction.values[0]);
      if (!club) return interaction.update({ content: 'Dieser Club konnte nicht mehr zugeordnet werden.', components: [] });
      await interaction.deferUpdate();
      store.update((data) => {
        data.club = { ...club, platform: search.platform, platformLabel: search.platformLabel, linkedAt: new Date().toISOString() };
        data.session = null;
        data.lastSession = null;
        return data;
      });
      pendingClubSearches.delete(interaction.user.id);
      await refreshPanels(client, interaction.guild);
      return interaction.editReply({ content: `✅ **${club.name}** wurde verbunden. Die Club-ID **${club.clubId}** hat der Bot automatisch übernommen.`, components: [] });
    }
    if (interaction.isButton() && id === 'pr_start') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const session = await startSession(client, interaction.guild, interaction.user.id);
      return interaction.editReply(`🟢 Die Wertung läuft ab jetzt. Start: **${formatBerlin(session.startedAt)}**.`);
    }
    if (interaction.isButton() && id === 'pr_stop') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await stopSession(client, interaction.guild);
      return interaction.editReply(`⏹️ Wertung beendet. Bei der Abschlussprüfung wurden **${result.added || 0}** neue Spiele gefunden. Weitere Nachprüfungen laufen automatisch.`);
    }
    if (interaction.isButton() && id === 'pr_check') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const data = store.load();
      const window = data.session || data.lastSession;
      if (!window) return interaction.reply({ content: 'Es gibt noch keinen Wertungszeitraum, den ich prüfen könnte.', flags: MessageFlags.Ephemeral });
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await captureWindow(client, interaction.guild, window);
      return interaction.editReply(`🔄 EA geprüft: **${result.added || 0}** neue Spiele übernommen.`);
    }
    if (interaction.isButton() && id === 'pr_manage_matches') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const menu = recentMatchesMenu(store.load());
      return interaction.reply({ content: menu ? 'Wähle ein Spiel aus. Gewertete Spiele werden ausgeschlossen, ausgeschlossene wieder aktiviert.' : 'Es wurden noch keine Spiele erfasst.', components: menu ? [menu] : [], flags: MessageFlags.Ephemeral });
    }
    if (interaction.isButton() && id === 'pr_unlink_player') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const menu = new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder().setCustomId(componentId('pr_unlink_user')).setPlaceholder('Spieler auswählen').setMinValues(1).setMaxValues(1)
      );
      return interaction.reply({ content: 'Wessen EA-Verknüpfung möchtest du löschen?', components: [menu], flags: MessageFlags.Ephemeral });
    }
    if (interaction.isUserSelectMenu() && id === 'pr_unlink_user') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const userId = interaction.values[0];
      let removed = null;
      store.update((data) => {
        removed = data.links[userId] || null;
        delete data.links[userId];
        return data;
      });
      await interaction.deferUpdate();
      await refreshPlayerForms(client);
      await interaction.editReply({ content: removed ? `✅ Die EA-Verknüpfung von <@${userId}> wurde gelöscht.` : 'Dieser Spieler hatte keine EA-Verknüpfung.', components: [] });
      await refreshPanels(client, interaction.guild);
      return;
    }
    if (interaction.isStringSelectMenu() && id === 'pr_match_toggle') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      const matchId = interaction.values[0];
      let excluded = false;
      store.update((data) => {
        if (!data.matches[matchId]) return data;
        data.matches[matchId].excluded = !data.matches[matchId].excluded;
        excluded = data.matches[matchId].excluded;
        return data;
      });
      await ensureRanking(client, interaction.guild);
      return interaction.update({ content: excluded ? '🚫 Das Spiel wurde aus dem Ranking entfernt.' : '✅ Das Spiel wird wieder im Ranking gewertet.', components: [] });
    }
    if (interaction.isButton() && id === 'pr_refresh') {
      if (!isAdmin(interaction)) return interaction.reply({ content: 'Diese Funktion ist nur für die Teamleitung.', flags: MessageFlags.Ephemeral });
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await refreshPanels(client, interaction.guild);
      const formUpdated = await refreshPlayerForms(client);
      return interaction.editReply(formUpdated ? '✅ Admin-Übersicht, Ranking und Spieler-Formkurven wurden aktualisiert.' : '✅ Admin-Übersicht und Ranking wurden aktualisiert. Die Formkurven konnten gerade nicht aktualisiert werden. Bitte erneut versuchen.');
    }
    if (interaction.isButton() && id === 'pr_link_player') return handlePlayerLink(interaction, client);
    if (interaction.isButton() && ['pr_player_previous', 'pr_player_next'].includes(id)) {
      if (!interaction.member.roles.cache.has(roleId)) return interaction.reply({ content: `Diese Funktion ist nur für Spieler mit der Rolle ${clubName}.`, flags: MessageFlags.Ephemeral });
      const selection = pendingPlayerSelections.get(interaction.user.id);
      if (!selection || selection.expiresAt < Date.now()) {
        pendingPlayerSelections.delete(interaction.user.id);
        return interaction.update({ content: 'Die EA-Spielerauswahl ist abgelaufen. Öffne sie bitte erneut.', components: [] });
      }
      selection.page += id === 'pr_player_next' ? 1 : -1;
      const payload = playerSelectionPayload(selection.players, selection.page);
      selection.page = payload.page;
      selection.expiresAt = Date.now() + 10 * 60 * 1000;
      pendingPlayerSelections.set(interaction.user.id, selection);
      return interaction.update({ content: payload.content, components: payload.components });
    }
    if (interaction.isStringSelectMenu() && id === 'pr_player_select') {
      if (!interaction.member.roles.cache.has(roleId)) return interaction.reply({ content: `Diese Funktion ist nur für Spieler mit der Rolle ${clubName}.`, flags: MessageFlags.Ephemeral });
      const selection = pendingPlayerSelections.get(interaction.user.id);
      if (!selection || selection.expiresAt < Date.now()) {
        pendingPlayerSelections.delete(interaction.user.id);
        return interaction.update({ content: 'Die EA-Spielerauswahl ist abgelaufen. Öffne sie bitte erneut.', components: [] });
      }
      const player = selection.players[Number(interaction.values[0])];
      if (!player) return interaction.update({ content: 'Dieses EA-Profil konnte nicht mehr zugeordnet werden. Öffne die Auswahl bitte erneut.', components: [] });
      const data = store.load();
      const claimedBy = Object.entries(data.links).find(([discordId, link]) =>
        String(link.clubId) === String(data.club.clubId)
          && ((player.playerId && String(link.playerId) === String(player.playerId))
            || normalizePlayerName(link.playerName) === normalizePlayerName(player.playerName))
          && discordId !== interaction.user.id);
      if (claimedBy) return interaction.update({ content: 'Dieses EA-Profil wurde inzwischen bereits verknüpft.', components: [] });
      store.update((next) => {
        next.links[interaction.user.id] = { ...player, clubId: String(data.club.clubId), linkedAt: new Date().toISOString() };
        return next;
      });
      pendingPlayerSelections.delete(interaction.user.id);
      await interaction.deferUpdate();
      await refreshPlayerForms(client);
      await interaction.editReply({ content: `✅ Dein Discord-Profil ist jetzt mit **${player.playerName}** verbunden.`, components: [] });
      await refreshPanels(client, interaction.guild);
      return;
    }
    if (interaction.isButton() && id === 'pr_show_me') {
      if (!interaction.member.roles.cache.has(roleId)) return interaction.reply({ content: `Diese Funktion ist nur für Spieler mit der Rolle ${clubName}.`, flags: MessageFlags.Ephemeral });
      const data = store.load();
      const link = data.links[interaction.user.id];
      if (!link || String(link.clubId) !== String(data.club?.clubId)) return interaction.reply({ content: 'Du hast für den aktuellen EA-Club noch kein Spielerprofil verknüpft.', flags: MessageFlags.Ephemeral });
      const members = await fetchMembers(interaction.guild);
      const ranking = aggregateRanking(data, new Set(members.map((member) => member.id)));
      const index = ranking.findIndex((row) => row.discordId === interaction.user.id);
      if (index < 0) return interaction.reply({ content: `**${link.playerName}** ist verknüpft, hat in dieser Woche aber noch keine gewerteten Spiele.`, flags: MessageFlags.Ephemeral });
      const row = ranking[index];
      return interaction.reply({
        content: [`**Deine Wochenwerte · Platz ${index + 1}**`, `EA-Profil: **${link.playerName}**`, `Punkte: **${points(row.points)}**`, `Spiele: **${row.matches}**`, `Punkte/Spiel: **${points(row.pointsPerGame)}**`, `Ø Rating: **${points(row.averageRating)}**`, `Tore: **${row.goals}** · Assists: **${row.assists}**`].join('\n'),
        flags: MessageFlags.Ephemeral,
      });
    }
  } catch (error) {
    console.error('[power-ranking] Interaction fehlgeschlagen:', error);
    const payload = { content: `Da ist etwas schiefgelaufen: ${error.message}`, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) return interaction.editReply({ content: payload.content, components: [] }).catch(() => null);
    return interaction.reply(payload).catch(() => null);
  }
}

function install() {
  const originalLogin = Client.prototype.login;

  Client.prototype.login = function patchedLogin(...args) {
    const client = this;
    client.once(Events.ClientReady, async () => {
      try {
        store.load();
        const admin = await channel(client, CHANNELS.admin);
        const guild = admin?.guild;
        if (!guild) throw new Error('Admin-Panel-Kanal nicht erreichbar.');
        if (awardBranding === DEVILS_AWARD) {
          const template = await verifyDevilsTemplate();
          console.log(`[devils-award] VERIFIED ${template.width}x${template.height} template; automatic winner avatar and statistics enabled.`);
        }
        await refreshPanels(client, guild);
        await syncScheduledSession(client, guild);
        await archiveWeekIfNeeded(client, guild);
        console.log(`[power-ranking] ${title} aktiv.`);
      } catch (error) {
        console.error('[power-ranking] Start fehlgeschlagen:', error.message);
      }

      const pollTimer = setInterval(async () => {
        try {
          const data = store.load();
          if (!data.session) return;
          const admin = await channel(client, CHANNELS.admin);
          if (!admin?.guild) return;
          if (Date.now() - new Date(data.session.startedAt).getTime() >= MAX_SESSION_MS) {
            await stopSession(client, admin.guild, 'automatic_timeout');
            await admin.send({ content: '⏹️ Die Ranking-Wertung wurde nach 12 Stunden automatisch beendet.', allowedMentions: { parse: [] } });
            return;
          }
          await captureWindow(client, admin.guild, data.session);
        } catch (error) {
          console.error('[power-ranking] Automatische EA-Prüfung fehlgeschlagen:', error.message);
        }
      }, POLL_INTERVAL_MS);
      if (typeof pollTimer.unref === 'function') pollTimer.unref();

      const weekTimer = setInterval(async () => {
        try {
          const admin = await channel(client, CHANNELS.admin);
          if (admin?.guild) { await syncScheduledSession(client, admin.guild); await archiveWeekIfNeeded(client, admin.guild); }
        } catch (error) {
          console.error('[power-ranking] Wochenwechsel fehlgeschlagen:', error.message);
        }
      }, 60 * 1000);
      if (typeof weekTimer.unref === 'function') weekTimer.unref();
    });

    client.on(Events.InteractionCreate, (interaction) => handleInteraction(interaction, client));
    client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
      if (oldMember.roles.cache.has(roleId) !== newMember.roles.cache.has(roleId)) {
        setTimeout(() => refreshPanels(client, newMember.guild).catch(console.error), 1000);
      }
    });
    client.on(Events.GuildMemberRemove, (member) => {
      setTimeout(() => refreshPanels(client, member.guild).catch(console.error), 1000);
    });
    return originalLogin.apply(this, args);
  };
}

return { install, test: {
  scheduledWindow, syncScheduledSession,
  adminButtons, adminPlayerSelectionPayload, assignManualProfile, handleInteraction,
  aggregateRanking,
  availablePlayers,
  matchTimestamp,
  mergeClubMembersWithRecentIds,
  normalizePlayerName,
  paginatePlayers,
  parseMatch,
  weekKey,
} };
}

const squad = createRanking({
  channels: { admin: '1547550736622157844', ranking: '1547550537216426045', playerOfWeek: '1547551244170568046' },
  roleId: '1426495393742454834',
  store: squadStore,
  clubName: 'Loco Squad',
});

const locolinho = createRanking({
  channels: { admin: '1570499656004411572', ranking: '1570488814567428106', playerOfWeek: '1570488841981403226' },
  roleId: '1570482104788197409',
  store: squadStore.locolinho,
  clubName: 'Locolinho',
  componentPrefix: 'locolinho:',
  awardBranding: LOCOLINHO_AWARD,
  title: 'Locolinho Power Ranking',
});

module.exports = function installPowerRankingHook() {
  if (Client.prototype.__locoPowerRankingHookInstalled) return;
  Client.prototype.__locoPowerRankingHookInstalled = true;
  squad.install();
  locolinho.install();
  const config = require('./devils-club').config();
  if (config) createRanking({
    channels: { admin: config.channels.adminRanking, ranking: config.channels.ranking, playerOfWeek: config.channels.award },
    roleId: config.roleId, vmRoleId: config.vmRoleId, store: squadStore.devils,
    clubName: config.name, componentPrefix: 'devils:', title: 'Loco Devils XI Power Ranking',
    awardBranding: DEVILS_AWARD,
  }).install();
};

module.exports._test = squad.test;
