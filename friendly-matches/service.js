'use strict';
const { MIN_MATCH_SECONDS, isPublishableMatch, isActive, localParts, POLL_MS, candidates, parseMatch, CLUB_ID, CHANNEL_ID, PLATFORM } = require('./model');
const { getFriendlyMatches } = require('../power-ranking/ea-client');
const store = require('./store');
const { createLineupResolver, lineupSignature } = require('./lineup');
const { buildPayload, LAYOUT_VERSION } = require('./renderer');
const repairMatches = require('./repair-matches.json');
const IMAGE_REPAIR_VERSION = 2;
const previewRequest = require('./preview-request.json');
const { EmbedBuilder } = require('discord.js');
const { buildAnalysis, ANALYSIS_VERSION } = require('./analysis');

// Discord history is also checked, covering a restart after send() but before the local save.
async function recoverPosted(channel, botId, now) {
  const posted = {};
  let before;
  const oldest = now.getTime() - 14 * 60 * 60 * 1000;
  for (let page = 0; page < 10; page++) {
    const messages = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (!messages.size) return posted;
    let oldestMessage = null;
    for (const message of messages.values()) {
      if (!oldestMessage || message.createdTimestamp < oldestMessage.createdTimestamp) oldestMessage = message;
      if (message.author?.id !== botId) continue;
      for (const embed of message.embeds || []) {
        const match = /^Friendly Match · (.+)$/.exec(embed.footer?.text || '');
        if (match) {
          const layout = (message.embeds || []).map(e => /^Friendly Layout · (\d+)$/.exec(e.footer?.text || '')).find(Boolean);
          const files = [...(message.attachments?.values() || [])];
          const imagesPresent = ['ergebnis', 'loco-squad', 'gegner'].every(prefix => files.some(f => f.name === `${prefix}.png` || f.name?.startsWith(`${prefix}-`)) && (message.embeds || []).some(e => e.image?.url?.includes(prefix)));
          const analysis = (message.embeds || []).find(e => e.title?.startsWith('🔎 Matchanalyse · '));
          posted[match[1]] = { imagesPresent, messageId: message.id, postedAt: new Date(message.createdTimestamp).toISOString(), layoutVersion: Math.max(layout ? Number(layout[1]) : 1, analysis ? 4 : 1), analysisPresent: Boolean(analysis), analysisVersion: Number(/^Analyse v(\d+)/.exec(analysis?.footer?.text || '')?.[1] || 1) };
        }
      }
    }
    if (messages.size < 100 || oldestMessage.createdTimestamp < oldest) return posted;
    before = oldestMessage.id;
  }
  throw new Error('Friendly-Match-Verlauf zu groß für einen sicheren Abgleich.');
}
function embedLength(embeds) {
  return embeds.reduce((sum, e) => sum + (e.title?.length || 0) + (e.description?.length || 0) + (e.footer?.text?.length || 0)
    + (e.author?.name?.length || 0) + (e.fields || []).reduce((n, f) => n + f.name.length + f.value.length, 0), 0);
}
function restoreAttachmentReferences(message, embeds) {
  const attachments = [...(message.attachments?.values() || [])];
  const byName = new Map();
  for (const attachment of attachments) if (!byName.has(attachment.name)) byName.set(attachment.name, attachment);
  for (const embed of embeds) {
    for (const key of ['image', 'thumbnail']) {
      const url = embed.data[key]?.url;
      if (!url || url.startsWith('attachment://')) continue;
      const exact = attachments.find(a => a.url === url || a.proxyURL === url);
      let filename;
      try { filename = decodeURIComponent(new URL(url).pathname.split('/').pop()); } catch { continue; }
      const attachment = exact || byName.get(filename);
      if (!attachment) continue;
      // Keep retained uploads on their actual CDN URL; attachment:// is reserved for new multipart uploads.
      const reference = attachment.url;
      if (key === 'image') embed.setImage(reference); else embed.setThumbnail(reference);
      byName.set(attachment.name, attachment);
    }
  }
  // Retain the existing uploads, choosing one ID per filename; no second upload is required.
  return [...byName.values()].map(a => ({ id: a.id, filename: a.name }));
}
function knownShortDuration(entry, match, message) {
  // Prefer exact EA seconds. Rounded legacy minutes below 50 also prove a short match.
  const seconds = match?.durationSeconds ?? entry.durationSeconds;
  if (Number.isFinite(seconds) && seconds > 0) return seconds < MIN_MATCH_SECONDS ? seconds : null;
  for (const embed of message?.embeds || []) {
    const duration = /Spieldauer(?:\s+ca\.)?\s+(\d+)\s*[′’']/i.exec(embed.description || '');
    if (duration && Number(duration[1]) < 50) return Number(duration[1]) * 60;
  }
  return null;
}
function assertImagePayload(payload) {
  const files=payload.files||[];
  const refs=(payload.embeds||[]).map(e=>(e.toJSON?.()||e).image?.url).filter(Boolean);
  if(files.length!==3 || files.some(f=>!Buffer.isBuffer(f.attachment)||f.attachment.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||!refs.includes(`attachment://${f.name}`))) throw Error('Ergebnis- und Bewertungsgrafiken unvollständig; Nachricht bleibt unverändert.');
}
async function backfillAnalysis(channel, botId, rawMatches, data, save, options = {}) {
  let updated = 0;
  const available = new Map(Object.entries(data.matchCache || {}).map(([id, entry]) => [id, parseMatch(entry.raw, options.club)]).filter(([,m]) => m));
  for (const raw of rawMatches) { const m = parseMatch(raw, options.club); if (m) available.set(m.id, m); }
  for (const [id, entry] of Object.entries(data.posted)) {
    if (entry.suppressed) continue;
    const match = available.get(id);
    const short = knownShortDuration(entry, match);
    const now = options.now || new Date();
    const age = match ? now.getTime() - Date.parse(match.timestamp) : Infinity;
    const refreshPositions = options.resolveLineup && match && age >= 0 && age <= 72 * 3600000;
    if (options.positionRefreshOnly && !refreshPositions) continue;
    try {
      let positionsChanged = false;
      if (refreshPositions) {
        await options.resolveLineup(match);
        // A temporary missing lineup must not erase already recorded positions.
        positionsChanged = Boolean(match.lineupSource) && lineupSignature(match) !== entry.lineupSignature;
      }
      if (options.positionRefreshOnly && !positionsChanged) continue;
      if (!positionsChanged && entry.imagesPresent !== false && entry.imageRepairVersion === IMAGE_REPAIR_VERSION && entry.durationPolicyVersion === 1 && short === null && (entry.layoutVersion || 1) >= LAYOUT_VERSION && entry.analysisPresent && ((entry.analysisVersion || 1) >= ANALYSIS_VERSION || !available.has(id))) continue;
      const message = await channel.messages.fetch(entry.messageId);
      if (message.author?.id !== botId || !message.embeds?.some(e => e.footer?.text === `Friendly Match · ${id}`)) throw new Error('Nachricht stimmt nicht mit Bot und Match-ID überein.');
      const shortSeconds = knownShortDuration(entry, match, message);
      if (shortSeconds !== null) {
        await message.delete();
        entry.suppressed = true;
        entry.durationSeconds = shortSeconds;
        entry.durationPolicyVersion = 1;
        save(data);
        console.log(`[friendly-matches] Kurzspiel ${id} unter 50 Minuten entfernt.`);
        continue;
      }
      entry.durationPolicyVersion = 1;
      if (match?.durationSeconds > 0) entry.durationSeconds = match.durationSeconds;
      if (match && (positionsChanged || entry.imagesPresent === false || entry.imageRepairVersion !== IMAGE_REPAIR_VERSION || (entry.layoutVersion || 1) < LAYOUT_VERSION || (entry.analysisVersion || 1) < ANALYSIS_VERSION)) {
        if (options.enrichMatch) await options.enrichMatch(match);
        const payload = await (options.buildPayload || buildPayload)(match);
        assertImagePayload(payload);
        await message.edit({ ...payload, attachments: [] });
        entry.lineupSignature = lineupSignature(match);
        entry.layoutVersion = LAYOUT_VERSION;
        entry.imageRepairVersion = IMAGE_REPAIR_VERSION;
        entry.imagesPresent = true;
        entry.analysisPresent = true;
        entry.analysisVersion = ANALYSIS_VERSION;
        save(data);
        updated++;
        console.log(`[friendly-matches] Post ${id}: alle drei Grafiken und Loco-Analyse wiederhergestellt.`);
        if (positionsChanged) {
          const labels = match.own.players.map(player => `${player.name}=${player.lineupPosition || player.position}`).join(', ');
          console.log(`[friendly-matches] Positionen aktualisiert Club ${match.own.id} Match ${id}: ${labels}`);
        }
        continue;
      }
      const before = message.embeds.map(e => typeof e.toJSON === 'function' ? e.toJSON() : e);
      const embeds = before.map(e => EmbedBuilder.from(e));
      const analysisIndex = embeds.findIndex(e => e.data.title?.startsWith('🔎 Matchanalyse · '));
      if (available.has(id) && (analysisIndex < 0 || (entry.analysisVersion || 1) < ANALYSIS_VERSION)) {
        const others = embeds.filter((_, index) => index !== analysisIndex);
        const analysis = buildAnalysis(available.get(id), Math.max(500, 6000 - embedLength(others.map(e => e.toJSON()))));
        if (analysisIndex < 0) embeds.push(analysis); else embeds[analysisIndex] = analysis;
      }
      const attachments = restoreAttachmentReferences(message, embeds);

      if (embeds.length > 10 || embedLength(embeds.map(e => e.toJSON())) > 6000) throw new Error('Discord-Embed-Limit würde überschritten.');
      for (const e of embeds) if (match && /^Friendly Layout · \d+$/.test(e.data.footer?.text || '')) e.setFooter({ text: `Friendly Layout · ${LAYOUT_VERSION}` });
      if (JSON.stringify(before) !== JSON.stringify(embeds.map(e => e.toJSON()))) {
        await message.edit({ embeds, ...(message.attachments ? { attachments } : {}), allowedMentions: { parse: [] } });
        updated++;
        console.log(`[friendly-matches] Bestehender Post ${id}: Bildverweise repariert und verfügbare Matchanalyse ergänzt.`);
      }
      if (match) entry.layoutVersion = LAYOUT_VERSION;

      entry.analysisPresent = embeds.some(e => e.data.title?.startsWith('🔎 Matchanalyse · '));
      entry.analysisVersion = Number(/^Analyse v(\d+)/.exec(embeds.find(e => e.data.title?.startsWith('🔎 Matchanalyse · '))?.data.footer?.text || '')?.[1] || 1);
      save(data);
    } catch (error) {
      console.error(`[friendly-matches] Post ${id} konnte nicht nachgepflegt werden:`, error.message);
    }
  }
  return updated;
}

function createService(client, options = {}) {
  const { club = {}, ...overrides } = options;
  const { clubId = CLUB_ID, channelId = CHANNEL_ID, platform = PLATFORM } = club;
  const parse = raw => parseMatch(raw, club);
  const deps = {
    enrichMatch: createLineupResolver(client, undefined, { clubId }),
    repairMatches,
    load: store.load, save: store.save, fetchMatches: getFriendlyMatches, buildPayload, previewRequest, onMatches: () => {},
    getChannel: () => client.channels.fetch(channelId),
    recover: (channel, now) => recoverPosted(channel, client.user.id, now),
    ...overrides,
  };
  let running = false;
  let lastSlot = null;
  let previewDone = false;
  return {
    async tick(now = new Date()) {
      const p = localParts(now);
      // One last check at 04:00 captures the final games of the evening.
      const closing = Number(p.hour) === 4 && Number(p.minute) === 0;
      const upgrade = deps.upgradeUntil && now.getTime() < Date.parse(deps.upgradeUntil);
      const latestPreview = deps.previewRequest?.latest && !previewDone && now.getTime() < new Date(deps.previewRequest.expiresAt).getTime();
      const positionRefreshOnly = !isActive(now) && !closing && !latestPreview && !upgrade;
      if (running || (positionRefreshOnly && !deps.enrichMatch.resolveLineup)) return;
      const slot = Math.floor(now.getTime() / POLL_MS);
      if (slot === lastSlot) return;
      lastSlot = slot;
      running = true;
      try {
        const data = deps.load();
        data.matchCache ||= {};
        if (positionRefreshOnly) {
          const channel = await deps.getChannel();
          if (!channel?.messages?.fetch) throw Error(`Statistikkanal ${channelId} nicht lesbar.`);
          return await backfillAnalysis(channel, client.user.id, [], data, deps.save, {
            buildPayload: deps.buildPayload, enrichMatch: deps.enrichMatch,
            resolveLineup: deps.enrichMatch.resolveLineup, club, now, positionRefreshOnly: true,
          });
        }
        for (const raw of deps.repairMatches || []) { const m = parse(raw); if (m && !data.matchCache[m.id] && now.getTime() - Date.parse(m.timestamp) < 30*86400000) data.matchCache[m.id] = { raw }; }
        const previewKey = deps.previewRequest?.key;
        if (latestPreview && previewKey && data.previewRequests?.[previewKey]) {
          previewDone = true;
          if (!isActive(now) && !closing) return;
        }
        const channel = await deps.getChannel();
        if (!channel?.isTextBased() || typeof channel.send !== 'function') throw new Error(`Statistikkanal ${channelId} nicht erreichbar.`);
        const recovered = await deps.recover(channel, now);
        for (const [id, entry] of Object.entries(recovered)) data.posted[id] = { ...data.posted[id], ...entry };
        const raw = await deps.fetchMatches(clubId, platform, 50);
        for (const row of raw) { const m = parse(row); if (m) data.matchCache[m.id] = { raw: row }; }
        for (const [id, entry] of Object.entries(data.matchCache)) if (now.getTime() - Date.parse(parse(entry.raw)?.timestamp) > 30*86400000) delete data.matchCache[id];
        deps.save(data);
        await deps.onMatches(Object.values(data.matchCache).map(entry => entry.raw), now);
        const matches = !isActive(now) && !closing ? [] : candidates(Object.values(data.matchCache).map(entry => entry.raw), now, data.posted, club);
        const latest = deps.previewRequest?.latest ? raw.map(parse).filter(Boolean)
          .filter(m => Date.parse(m.timestamp) <= now.getTime()).sort((a,b) => b.timestamp.localeCompare(a.timestamp))[0] : null;
        const resolvedRequest = deps.previewRequest?.latest
          ? (latest && isPublishableMatch(latest) ? { ...deps.previewRequest, matchId: latest.id } : null)
          : deps.previewRequest;
        if (latestPreview && !resolvedRequest) console.log('[friendly-matches] Letzter-Friendly-Test wartet: EA liefert kein auswertbares Friendly für den konfigurierten Club.');
        const refresh = resolvedRequest;
        const existing = refresh && data.posted[refresh.matchId];
        if (refresh?.refreshLayoutVersion && existing && (existing.layoutVersion || 1) < refresh.refreshLayoutVersion
          && now.getTime() < new Date(refresh.expiresAt).getTime()) {
          const preview = raw.map(parse).find(match => match?.id === refresh.matchId);
          if (!existing.suppressed && isPublishableMatch(preview)) {
            const message = await channel.messages.fetch(existing.messageId);
            if (message.author?.id !== client.user.id) throw new Error('Vorschau-Nachricht gehört nicht diesem Bot.');
            await message.edit({ ...await deps.buildPayload(await deps.enrichMatch(preview)), attachments: [] });
            existing.layoutVersion = LAYOUT_VERSION;
            deps.save(data);
            console.log(`[friendly-matches] Vorschau ${preview.id} auf Layout ${existing.layoutVersion} aktualisiert.`);
          }
        }
        // A short-lived, explicitly requested preview may bypass the evening filter once.
        // It uses the normal match marker, so Discord recovery also prevents replay after redeploy.
        const request = resolvedRequest;
        if (request && now.getTime() < new Date(request.expiresAt).getTime() && !data.posted[request.matchId]) {
          const preview = raw.map(parse).find(match => match?.id === request.matchId);
          if (isPublishableMatch(preview) && new Date(preview.timestamp) <= now && !matches.some(match => match.id === preview.id)) {
            matches.push(preview);
            matches.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
          }
        }
        // Keep only the last 30 days of IDs; older matches are excluded by the session filter.
        for (const [id, entry] of Object.entries(data.posted)) {
          if (new Date(entry.postedAt).getTime() < now.getTime() - 30 * 86400000) delete data.posted[id];
        }
        deps.save(data);
        for (const match of matches) {
          await deps.enrichMatch(match);
          const message = await channel.send(await deps.buildPayload(match));
          data.posted[match.id] = { messageId: message.id, postedAt: now.toISOString(), matchAt: match.timestamp, lineupSignature: lineupSignature(match), durationSeconds: match.durationSeconds, durationPolicyVersion: 1, imageRepairVersion: IMAGE_REPAIR_VERSION, imagesPresent: true, layoutVersion: LAYOUT_VERSION, analysisPresent: true, analysisVersion: ANALYSIS_VERSION };
          deps.save(data);
          console.log(`[friendly-matches] ${match.id}: ${match.own.name} ${match.own.goals}:${match.opponent.goals} ${match.opponent.name} gepostet.`);
        }
        if (latestPreview && resolvedRequest && data.posted[resolvedRequest.matchId]) {
          data.previewRequests = { ...(data.previewRequests || {}), [previewKey]: { matchId: resolvedRequest.matchId, completedAt: now.toISOString() } };
          deps.save(data); previewDone = true;
          console.log(`[friendly-matches] Letzter-Friendly-Test abgeschlossen: ${resolvedRequest.matchId}.`);
        }
        if (client.user?.id) await backfillAnalysis(channel, client.user.id, raw, data, deps.save, { buildPayload: deps.buildPayload, enrichMatch: deps.enrichMatch, resolveLineup: deps.enrichMatch.resolveLineup, club, now });
        return matches.length;
      } finally { running = false; }
    },
  };
}
module.exports = { assertImagePayload, IMAGE_REPAIR_VERSION, createService, recoverPosted, backfillAnalysis, restoreAttachmentReferences };
