'use strict';
const { localParts, POSITIONS, sessionKey, isActive } = require('./model');
const { decodeSnapshot } = require('./png-lineup');
const CLUB_CHANNELS = {
  '18360': ['1544644644179152956', '1544644649354797087'],
  '492736': ['1570488584996135084', '1570825876088684606'],
};
const devilsConfig = require('../devils-club').config();
if (devilsConfig?.clubId) CLUB_CHANNELS[devilsConfig.clubId] = [devilsConfig.channels.lineup];
const GROUPS = { TW: 'goalkeeper', LIV: 'defender', ZIV: 'defender', RIV: 'defender', LZDM: 'midfielder', RZDM: 'midfielder', ZOM: 'midfielder', LM: 'midfielder', RM: 'midfielder', LZM: 'midfielder', RZM: 'midfielder', ZM: 'midfielder', ZDM: 'midfielder', LV: 'defender', RV: 'defender', IV: 'defender', ST: 'forward', LF: 'forward', RF: 'forward', LS: 'forward', RS: 'forward' };
function positionLabel(player) { return player.lineupPosition || POSITIONS[player.position] || '?'; }
function parseSnapshot(message) {
  if (!message.author?.bot) return null;
  const embed = (message.embeds || []).find(e => /^Loco Lineup · v1 · [a-z]+$/.test(e.footer?.text || ''));
  if (!embed) return null;
  const date = /Datum: (\d{2})\.(\d{2})\.(\d{4})/.exec(embed.description || '');
  const start = /Start: (\d{2}):(\d{2})/.exec(embed.description || '');
  const published = new Date(embed.timestamp).getTime();
  if (!date || !start || !Number.isFinite(published) || +start[1] > 23 || +start[2] > 59) return null;
  const day = `${date[3]}-${date[2]}-${date[1]}`;
  const positions = {};
  for (const f of embed.fields || []) {
    const user = /^<@!?(\d+)>$/.exec(f.value || '');
    if (!GROUPS[f.name] || !user || positions[user[1]]) return null;
    positions[user[1]] = f.name;
  }
  return { day, start: +start[1] * 60 + +start[2], published, positions, messageId: message.id };
}
function parseDocument(meta, messageId) {
  if (meta?.version !== 2 || !meta.positions || typeof meta.positions !== 'object') return null;
  const date = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(meta.day || '');
  const start = /^(\d{2}):(\d{2})$/.exec(meta.start || '');
  const published = Date.parse(meta.publishedAt);
  if (!date || !start || +start[1]>23 || +start[2]>59 || !Number.isFinite(published)) return null;
  const day=`${date[3]}-${date[2]}-${date[1]}`;
  if (!Number.isFinite(Date.parse(`${day}T12:00:00Z`))) return null;
  const positions={};const occupied=new Set();
  for(const [user,pos] of Object.entries(meta.positions)) {
    if(!/^\d+$/.test(user)||!GROUPS[pos]||occupied.has(pos))return null;
    occupied.add(pos);positions[user]=pos;
  }
  return {day,start:+start[1]*60 + +start[2],published,positions,messageId};
}
function eveningKey(snapshot) {
  const published=localParts(new Date(snapshot.published));
  const publishedDay=`${published.year}-${published.month}-${published.day}`;
  const shiftDay = (day,n) => {const d=new Date(`${day}T12:00:00Z`);d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
  if(snapshot.start>=4*60)return snapshot.day;
  // 00:15 may be entered using the evening's date, as in the Cup panel.
  if(publishedDay===snapshot.day && +published.hour>=4)return snapshot.day;
  if(publishedDay===shiftDay(snapshot.day,1) && +published.hour<4)return snapshot.day;
  return shiftDay(snapshot.day,-1);
}
function resolveLineup(match, snapshots, links) {
  const evening = sessionKey(new Date(match.timestamp));
  const byId = new Map(); const byName = new Map();
  const normalizeName = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase('de-DE');
  const add = (map, key, discordId) => { if (key) map.set(key, map.has(key) ? null : discordId); };
  for (const [discordId, link] of Object.entries(links || {})) {
    add(byId, link.playerId ? String(link.playerId) : '', discordId);
    add(byName, normalizeName(link.playerName), discordId);
  }
  const nameCounts = new Map();
  for (const player of match.own.players) {
    const name = normalizeName(player.name);
    nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  }
  const owner = player => {
    // Duplicate IDs are ambiguous; never bypass them through a name match.
    if (byId.has(String(player.id))) return byId.get(String(player.id));
    const name = normalizeName(player.name);
    return nameCounts.get(name) === 1 ? byName.get(name) : null;
  };
  const parts = localParts(new Date(match.timestamp));
  const clock = +parts.hour * 60 + +parts.minute;
  const eveningMinute = minute => minute < 4 * 60 ? minute + 24 * 60 : minute;
  const eligible = snapshots.filter(s => {
    return isActive(new Date(match.timestamp)) && s.published <= Date.parse(match.timestamp) && eveningKey(s) === evening
      && eveningMinute(s.start) <= eveningMinute(clock) + 60;
  }).map(s => ({ ...s, overlap: match.own.players.filter(p => s.positions[owner(p)]).length }))
    .filter(s => s.overlap >= 1).sort((a, b) => Math.abs(eveningMinute(clock) - eveningMinute(a.start)) - Math.abs(eveningMinute(clock) - eveningMinute(b.start)) || b.published - a.published);
  const chosen = eligible[0];
  for (const player of match.own.players) {
    delete player.lineupPosition;
    delete player.lineupPositionSource;
    const pos = chosen?.positions[owner(player)];
    // Contradictory EA position groups indicate a substitution or changed lineup.
    if (pos && GROUPS[pos] === player.position) {
      player.lineupPosition = pos;
      player.lineupPositionSource = 'ea-link';
    }
  }
  if (chosen) {
    const planned = Object.entries(chosen.positions);
    // One remaining player can fill one remaining planned slot only when the
    // entire EA group is accounted for. Extra/missing players make it ambiguous.
    for (const group of new Set(Object.values(GROUPS))) {
      const slots = planned.filter(([, pos]) => GROUPS[pos] === group);
      const players = match.own.players.filter(player => player.position === group);
      if (!slots.length || slots.length !== players.length) continue;
      if (new Set(slots.map(([, pos]) => pos)).size !== slots.length) continue;
      const assigned = players.filter(player => player.lineupPosition);
      const occupied = new Set(assigned.map(player => player.lineupPosition));
      if (occupied.size !== assigned.length) continue;
      const remaining = players.filter(player => !player.lineupPosition);
      const open = slots.filter(([, pos]) => !occupied.has(pos));
      if (remaining.length !== 1 || open.length !== 1) continue;
      const player = remaining[0];
      // Existing links alone do not invalidate a unique remaining slot: the
      // lineup may contain another Discord account or an absent regular starter.
      // Keep genuine identity ambiguities and contradictory known groups blocked.
      if ((byId.has(String(player.id)) && !byId.get(String(player.id)))
        || (byName.has(normalizeName(player.name)) && !byName.get(normalizeName(player.name)))) continue;
      const linkedPosition = chosen.positions[owner(player)];
      if (linkedPosition && GROUPS[linkedPosition] !== group) continue;
      const [, pos] = open[0];
      player.lineupPosition = pos;
      player.lineupPositionSource = 'remaining-slot';
    }
  }
  match.lineupSource = chosen?.messageId || null;
  return match;
}
function lineupSignature(match) {
  return JSON.stringify(match.own.players.map(player => [String(player.id), player.lineupPosition || '']).sort((a, b) => a[0].localeCompare(b[0])));
}
async function checkLineupAccess(client, clubId) {
  const channels = CLUB_CHANNELS[String(clubId)];
  if (!channels) throw Error(`Unbekannter Verein ${clubId}`);
  for (const id of channels) {
    const channel = await client.channels.fetch(id);
    if (!channel?.messages?.fetch || !channel.guild) throw Error(`Aufstellungskanal ${id} nicht lesbar`);
    const me = await channel.guild.members.fetchMe();
    if (!channel.permissionsFor(me)?.has(['ViewChannel', 'ReadMessageHistory'])) {
      throw Error(`Aufstellungskanal ${id}: Kanal anzeigen oder Nachrichtenverlauf fehlt`);
    }
    await channel.messages.fetch({ limit: 1 });
  }
  console.log(`[friendly-matches] Aufstellungszugriff Club ${clubId}: 2/2 Kanäle lesbar.`);
}
function createLineupResolver(client, loadLinks, { clubId = '18360', fetchImage = fetch } = {}) {
  const channels = CLUB_CHANNELS[String(clubId)] || [];
  loadLinks ||= () => {
    const stores = require('../power-ranking/store');
    return (String(clubId) === devilsConfig?.clubId ? stores.devils : String(clubId) === '492736' ? stores.locolinho : stores).load().links;
  };
  let cache = []; let at = 0; let cachedEvening = null;
  const images = new Map();
  const reported = new Map();
  return async match => {
    const evening=sessionKey(new Date(match.timestamp));
    try {
      if (cachedEvening !== evening || Date.now() - at > 10*60000) {
        const rows = [];
        for (const id of channels) {
          try {
          const channel = await client.channels.fetch(id);
          if (!channel?.messages?.fetch) throw new Error(`Aufstellungskanal ${id} nicht lesbar`);
          const messages=await channel.messages.fetch({limit:100});
          for(const message of messages.values()) {
            if(!message.author?.bot)continue;
            const old=parseSnapshot(message);if(old){rows.push(old);continue;}
            const files=[...(message.attachments?.values()||[])];
            const file=files.find(a=>/^lineup-.*-final\.png$/.test(a.name||''));if(!file)continue;
            const stamps=[message.createdTimestamp,message.editedTimestamp];
            if(!stamps.some(stamp=>Number.isFinite(stamp)&&Math.abs(Date.parse(match.timestamp)-stamp)<=36*3600000))continue;
            try {
            let meta=images.get(file.url);
            if(meta===undefined){
              const response=await fetchImage(file.url,{signal:AbortSignal.timeout(15000)});
              if(!response.ok)continue;
              if(Number(response.headers.get('content-length'))>12*1024*1024)continue;
              meta=decodeSnapshot(Buffer.from(await response.arrayBuffer()));images.set(file.url,meta);
              if(images.size>100)images.delete(images.keys().next().value);
            }
            const row=parseDocument(meta,message.id);if(row)rows.push(row);
            } catch (error) { console.warn(`[friendly-matches] Aufstellungsbild ${message.id}: ${error.message}`); }
          }
          } catch (error) {
            console.warn(`[friendly-matches] Aufstellungskanal ${id}: ${error.message}`);
          }
        }
        cache=rows;at=Date.now();cachedEvening=evening;
      }
      resolveLineup(match, cache, loadLinks());
      const count = match.own.players.filter(p => p.lineupPosition).length;
      const inferred = match.own.players.filter(p => p.lineupPositionSource === 'remaining-slot').length;
      const status = `${match.lineupSource || '-'}:${count}:${inferred}`;
      if (reported.get(match.id) !== status) {
        console.log(`[friendly-matches] Positionen Club ${clubId} Match ${match.id}: ${count}/${match.own.players.length} aus finaler Aufstellung ${match.lineupSource || 'nicht verfügbar'}; davon ${inferred} per Restposition.`);
        reported.set(match.id, status);
        if (reported.size > 500) reported.delete(reported.keys().next().value);
      }
      return match;
    } catch (error) {
      console.error('[friendly-matches] Positionsabgleich nicht verfügbar:', error.message);
      return match;
    }
  };
}
module.exports = { CLUB_CHANNELS, lineupSignature, checkLineupAccess, positionLabel, parseSnapshot, parseDocument, eveningKey, resolveLineup, createLineupResolver };
