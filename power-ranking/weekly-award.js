'use strict';

const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { AttachmentBuilder, EmbedBuilder } = require('discord.js');

GlobalFonts.registerFromPath(path.join(__dirname, '..', 'assets', 'award-bold.ttf'), 'Award');
const TEMPLATE = path.join(__dirname, '..', 'assets', 'loco-der-woche.png');
const TEXT_VERSION = 2;
const SQUAD_AWARD = { title: 'Loco der Woche', clubName: 'Loco Squad', roleId: '1426495393742454834' };
const DEVILS_AWARD = { title: 'Devil der Woche', clubName: 'Loco Devils XI', roleId: '1587445552847523942' };
const DEVILS_TEMPLATE = path.join(__dirname, '..', 'assets', 'devil-der-woche.png');
const DEVILS_LAYOUT = { portraitX: 627, portraitY: 516, portraitRadius: 210, nameY: 795, pointsY: 919, statsY: 1055, weekY: 1181 };
const LOCOLINHO_AWARD = { title: 'Locolinho der Woche', clubName: 'Locolinho', roleId: '1570482104788197409' };

async function drawLocolinhoLayout(ctx) {
  const stadium = await loadImage(path.join(__dirname, '..', 'assets', 'locolinho-award-stadium.jpg'));
  ctx.drawImage(stadium, 0, 0, 1254, 1254);

  fitText(ctx, 'LOCOLINHO', 627, 119, 1080, 112, '#fff5e8');
  fitText(ctx, 'DER WOCHE', 627, 223, 1050, 100, '#ffd56a');

  const gold = ctx.createLinearGradient(395, 340, 835, 755);
  gold.addColorStop(0, '#9e5823');
  gold.addColorStop(0.45, '#fff0ab');
  gold.addColorStop(1, '#bd7129');
  ctx.save();
  ctx.shadowColor = '#ff471e';
  ctx.shadowBlur = 28;
  ctx.beginPath();
  ctx.arc(627, 503, 205, 0, Math.PI * 2);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 12;
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.moveTo(225, 719);
  ctx.lineTo(1029, 719);
  ctx.lineTo(975, 826);
  ctx.lineTo(279, 826);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#180e18';
  ctx.fillRect(280, 729, 694, 87);

  fitText(ctx, 'POWER RANKING · PLATZ 1', 627, 860, 700, 31, '#ffd78d');
  for (const [x, label] of [[274, 'SPIELE'], [628, 'Ø RATING'], [979, 'MOTM']]) {
    ctx.fillStyle = '#190e1a';
    ctx.fillRect(x - 135, 973, 270, 144);
    ctx.fillStyle = gold;
    ctx.fillRect(x - 135, 973, 270, 4);
    fitText(ctx, label, x, 1086, 230, 25, '#ffbd92');
  }
}

function weekDetails(key) {
  const match = /^(\d{4})-W(\d{2})$/.exec(key);
  if (!match) throw new Error(`Ungültige Rankingwoche: ${key}`);
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) throw new Error(`Ungültige Rankingwoche: ${key}`);
  const monday = new Date(Date.UTC(year, 0, 4, 12));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + (week - 1) * 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const nextMonday = new Date(monday);
  nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);
  const date = (value) => value.toLocaleDateString('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
  return { label: `KW ${week}`, range: `${date(monday)} – ${date(sunday)}`, starts: date(monday), ends: date(nextMonday) };
}

function number(value) {
  return Number(value || 0).toLocaleString('de-DE', { maximumFractionDigits: 2 });
}

function fitText(ctx, value, x, y, maxWidth, size, color = '#ffffff') {
  const text = String(value).replace(/[\r\n]/g, ' ');
  while (size > 12) {
    ctx.font = `bold ${size}px Award`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, maxWidth);
}

let devilsForegroundCache;
function devilsForeground(background) {
  if (devilsForegroundCache) return devilsForegroundCache;
  const frame = createCanvas(background.width, background.height);
  const context = frame.getContext('2d');
  context.drawImage(background, 0, 0);
  const pixels = context.getImageData(0, 0, frame.width, frame.height);
  const sx = frame.width / 1254, sy = frame.height / 1254;
  // Keep the horned frame and trident in front of the portrait. Only the dark
  // circular placeholder becomes transparent; all other template art stays intact.
  for (let y = Math.floor((DEVILS_LAYOUT.portraitY - 215) * sy); y < (DEVILS_LAYOUT.portraitY + 215) * sy; y++) {
    for (let x = Math.floor((627 - 215) * sx); x < (627 + 215) * sx; x++) {
      if ((x/sx-627)**2 + (y/sy-DEVILS_LAYOUT.portraitY)**2 > 215**2) continue;
      const at = (y * frame.width + x) * 4;
      const value = Math.max(pixels.data[at], pixels.data[at+1], pixels.data[at+2]);
      if (value < 65) pixels.data[at+3] = 0;
      else if (value < 90) pixels.data[at+3] = Math.round(pixels.data[at+3] * (value-65)/25);
    }
  }
  context.putImageData(pixels, 0, 0);
  devilsForegroundCache = frame;
  return frame;
}

async function renderAward(row, key, displayName, avatarUrl, branding = SQUAD_AWARD) {
  const isLocolinho = branding === LOCOLINHO_AWARD;
  const isDevils = branding === DEVILS_AWARD;
  const background = isLocolinho ? null : await loadImage(isDevils ? DEVILS_TEMPLATE : TEMPLATE);
  const canvas = createCanvas(background?.width ?? 1254, background?.height ?? 1254);
  const ctx = canvas.getContext('2d');
  if (background) ctx.drawImage(background, 0, 0);
  else await drawLocolinhoLayout(ctx);
  // Coordinates refer to the approved square template's 1254px design grid.
  ctx.scale(canvas.width / 1254, canvas.height / 1254);
  ctx.save();
  const portraitY = isDevils ? DEVILS_LAYOUT.portraitY : isLocolinho ? 503 : 554;
  const portraitRadius = isDevils ? DEVILS_LAYOUT.portraitRadius : isLocolinho ? 199 : 205;
  const portraitSize = portraitRadius * 2;
  if (!isLocolinho && !isDevils) {
    // The Squad template crops the lower edge of the portrait above the nameplate.
    ctx.beginPath();
    ctx.rect(400, 340, 454, 365);
    ctx.clip();
  }
  ctx.beginPath();
  ctx.arc(627, portraitY, portraitRadius, 0, Math.PI * 2);
  ctx.clip();
  let avatar = null;
  if (avatarUrl) {
    try {
      const response = await fetch(avatarUrl, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      avatar = await loadImage(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error('[power-ranking] Profilbild nicht geladen:', error.message);
    }
  }
  if (avatar) {
    const side = Math.min(avatar.width, avatar.height);
    ctx.drawImage(avatar, (avatar.width - side) / 2, (avatar.height - side) / 2, side, side, 627 - portraitRadius, portraitY - portraitRadius, portraitSize, portraitSize);
  } else {
    ctx.fillStyle = '#171717';
    ctx.fillRect(627 - portraitRadius, portraitY - portraitRadius, portraitSize, portraitSize);
    const initials = [...String(displayName || row.playerName)].slice(0, 2).join('').toUpperCase();
    fitText(ctx, initials, 627, portraitY, 300, 110);
  }
  ctx.restore();
  if (isDevils) ctx.drawImage(devilsForeground(background), 0, 0, 1254, 1254);
  fitText(ctx, displayName || row.playerName, 627, isDevils ? DEVILS_LAYOUT.nameY : 771, isDevils ? 750 : 720, 45);
  fitText(ctx, number(row.points), 627, isDevils ? DEVILS_LAYOUT.pointsY : 909, 540, 46, '#ffd56a');
  fitText(ctx, number(row.matches), 274, isDevils ? DEVILS_LAYOUT.statsY : 1036, 265, 37);
  fitText(ctx, number(row.averageRating), 628, isDevils ? DEVILS_LAYOUT.statsY : 1036, 265, 37);
  fitText(ctx, number(row.manOfTheMatch), 979, isDevils ? DEVILS_LAYOUT.statsY : 1036, 265, 37);
  const week = weekDetails(key);
  fitText(ctx, `${week.label} · ${week.range}`, 627, isDevils ? DEVILS_LAYOUT.weekY : 1162, 905, isDevils ? 27 : 31);
  return canvas.toBuffer('image/png');
}

async function verifyDevilsTemplate() {
  const image = await loadImage(DEVILS_TEMPLATE);
  if (image.width !== image.height || image.width < 1024) throw new Error('Devils award template has invalid dimensions');
  return { width: image.width, height: image.height };
}

function awardMarker(key, branding = SQUAD_AWARD) { return `${branding.title} · ${key}`; }

function awardPayload(ranking, key, image, branding = SQUAD_AWARD) {
  const week = weekDetails(key);
  const filename = branding === DEVILS_AWARD ? 'devil-der-woche.png' : 'loco-der-woche.png';
  const embed = new EmbedBuilder()
    .setColor(0xe52525)
    .setTitle(`👑 ${branding.title} · ${week.label}`)
    .setImage(`attachment://${filename}`)
    .setFooter({ text: awardMarker(key, branding) });
  return {
    content: `<@&${branding.roleId}> 👑 **${branding.title.toUpperCase()}** · ${week.label}`,
    embeds: [embed],
    files: [new AttachmentBuilder(image, { name: filename })],
    allowedMentions: { parse: [], roles: [branding.roleId] },
  };
}

function awardTextPayload(ranking, key, branding = SQUAD_AWARD) {
  const winner = ranking[0];
  const week = weekDetails(key);
  const stat = (row, key) => row[key] == null ? 'nicht gespeichert' : number(row[key]);
  const stats = (row) => [
    `🎮 Spiele: **${stat(row, 'matches')}** · ⭐ Ø Rating: **${stat(row, 'averageRating')}** · 🏅 MotM: **${stat(row, 'manOfTheMatch')}**`,
    `⚽ Tore: **${stat(row, 'goals')}** · 🎯 Vorlagen: **${stat(row, 'assists')}** · 🧱 Zu-null: **${stat(row, 'cleanSheets')}**`,
    `🛡️ Tacklings: **${stat(row, 'tacklesMade')}** · 🔄 Erfolgreiche Pässe: **${stat(row, 'passesMade')}** · 🧤 Paraden: **${stat(row, 'saves')}**`,
  ];
  const podium = ranking.slice(1, 3).flatMap((row, index) => [
    `${index === 0 ? '🥈' : '🥉'} **Platz ${index + 2}:** <@${row.discordId}> · **${number(row.points)} Punkte**`,
    ...stats(row), '',
  ]);
  return {
    content: [
      `🔥 **DIESE WOCHE GEHÖRT DIR!**`,
      '',
      `👑 <@${winner.discordId}>, herzlichen Glückwunsch zur Auszeichnung **${branding.title}**!`,
      `**${number(winner.points)} Punkte** auf dem Konto und Platz 1 im Power Ranking. Du hast dir die Krone geholt. Lass dich feiern! 🐺🏆`,
      '',
      '🥇 **PLATZ 1 IN ZAHLEN**',
      ...stats(winner),
      '',
      ...podium,
      ...(podium.length ? ['', 'Auch an euch: starke Leistung, verdient auf dem Podium! 👏'] : []),
      '',
      'Die Punkte werden pro Spiel nach der gespielten Position gewichtet und über die Woche addiert. Pässe zählen je volle 5 pro Spiel.',
      `Neue Woche, neue Chance. **Vamos, ${branding.clubName}!** 🔴⚫`,
      '',
      `📅 **${week.label} · ${week.range}**`,
      `Wertung: ${week.starts}, 07:00 Uhr bis ${week.ends}, 07:00 Uhr (deutsche Zeit).`,
    ].join('\n'),
    allowedMentions: { parse: [], users: ranking.slice(0, 3).map((row) => row.discordId) },
  };
}

async function publishAward({ target, guild, botId, key, archive, savePublication, render = renderAward, branding = SQUAD_AWARD }) {
  if (branding.textOnly) {
    if (archive.publicationStatus !== 'pending') return;
    if (!archive.ranking?.length) { savePublication({ publicationStatus: 'empty' }); return; }
    const recent = await target.messages.fetch({ limit: 100 });
    const marker = awardMarker(key, branding);
    const existing = [...recent.values()].find(m => m.author?.id === botId && m.embeds?.some(e => e.title === marker));
    const payload = awardTextPayload(archive.ranking, key, branding);
    payload.embeds = [{ title: marker, color: 0xb51d26 }];
    const message = existing || await target.send(payload);
    savePublication({ publicationStatus: 'posted', messageId: message.id, textMessageId: message.id, textVersion: TEXT_VERSION });
    return;
  }
  if (archive.publicationStatus === 'posted' && archive.textVersion !== TEXT_VERSION && archive.textMessageId) {
    const message = await target.messages.fetch(archive.textMessageId).catch((error) => {
      if (error.code === 10008) return null;
      throw error;
    });
    if (message?.author.id === botId) {
      await message.edit({ ...awardTextPayload(archive.ranking, key, branding), allowedMentions: { parse: [] } });
      savePublication({ textVersion: TEXT_VERSION });
    } else if (!message) {
      savePublication({ textVersion: TEXT_VERSION });
    }
    return;
  }
  if (archive.publicationStatus !== 'pending') return;
  if (!archive.ranking?.length) {
    savePublication({ publicationStatus: 'empty' });
    return;
  }
  // A failed state write or timeout after Discord accepted the post must not create a duplicate.
  const messages = await target.messages.fetch({ limit: 100 });
  let existing = messages.find((message) => message.author.id === botId
    && message.embeds.some((embed) => embed.footer?.text === awardMarker(key, branding)));
  if (!existing && archive.messageId) {
    existing = await target.messages.fetch(archive.messageId).catch((error) => {
      if (error.code === 10008) return null;
      throw error;
    });
  }
  if (!existing) {
    const winner = archive.ranking[0];
    const member = await guild.members.fetch(winner.discordId).catch(() => null);
    const image = await render(winner, key, member?.displayName || winner.playerName,
      member?.displayAvatarURL({ extension: 'png', size: 512 }), branding);
    existing = await target.send(awardPayload(archive.ranking, key, image, branding));
  }
  savePublication({ publicationStatus: 'pending', messageId: existing.id });
  const textPayload = awardTextPayload(archive.ranking, key, branding);
  let textMessage = messages.find((message) => message.author.id === botId && message.content === textPayload.content);
  if (!textMessage) textMessage = await target.send(textPayload);
  savePublication({ publicationStatus: 'posted', messageId: existing.id, textMessageId: textMessage.id, textVersion: TEXT_VERSION, postedAt: new Date().toISOString() });
}

module.exports = { verifyDevilsTemplate, DEVILS_AWARD, DEVILS_LAYOUT, LOCOLINHO_AWARD, TEXT_VERSION, weekDetails, renderAward, awardPayload, awardTextPayload, publishAward, awardMarker };
