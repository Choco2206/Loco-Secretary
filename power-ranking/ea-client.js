'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');

function pythonFetch(url) {
  return new Promise((resolve, reject) => {
    const child = execFile('python3', [path.join(__dirname, 'ea-fetch.py')],
      { timeout: 30000, maxBuffer: 20 * 1024 * 1024 }, (error, stdout) => {
        let result;
        try { result = JSON.parse(stdout); } catch { return reject(new Error('Python EA-Abruf lieferte kein JSON.')); }
        if (result.status === 403) forbiddenUntil = Date.now() + 900000;
        if (error || result.status || result.error) return reject(Object.assign(new Error(result.error || `EA HTTP ${result.status || 'Fehler'}`), { status: result.status }));
        resolve(result.data);
      });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ url: String(url), headers: browserHeaders() }));
  });
}

const EA_BASE_URL = 'https://proclubs.ea.com/api/fc';
const MAX_ATTEMPTS = 3;
let queueTail = Promise.resolve();
let nextRequestAt = 0;
let forbiddenUntil = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function browserHeaders() {
  return {
    accept: 'application/json, text/plain, */*',
    'accept-language': 'de-DE,de;q=0.9,en;q=0.8',
    referer: 'https://proclubs.ea.com/',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36',
  };
}

async function queuedFetch(url) {
  const run = async () => {
    if (Date.now() < forbiddenUntil) throw Object.assign(new Error('EA HTTP 403: Abfragepause'), {status:403});
    const waitMs = Math.max(0, nextRequestAt - Date.now());
    if (waitMs) await sleep(waitMs);
    try {
      return await pythonFetch(url);
    } finally {
      nextRequestAt = Date.now() + 750;
    }
  };
  const current = queueTail.then(run, run);
  queueTail = current.catch(() => null);
  return current;
}

async function fetchJson(path, params) {
  const url = new URL(`${EA_BASE_URL}/${path}`);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }

  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await queuedFetch(url);
    } catch (error) {
      lastError = error?.name === 'AbortError'
        ? new Error('EA Clubs hat nicht rechtzeitig geantwortet.')
        : error;
      const retryable = error?.name === 'AbortError' || error?.status === 429 || Number(error?.status) >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS) break;
      await sleep(attempt * attempt * 1000);
    }
  }
  throw lastError || new Error('EA Clubs Anfrage fehlgeschlagen.');
}

function arrayFrom(payload, keys) {
  if (Array.isArray(payload)) return payload;
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return payload && typeof payload === 'object'
    ? Object.values(payload).filter((entry) => entry && typeof entry === 'object')
    : [];
}

function normalizeClub(raw) {
  const clubId = raw?.clubId ?? raw?.club_id ?? raw?.id;
  const name = raw?.name ?? raw?.clubName ?? raw?.club_name;
  if (clubId === null || clubId === undefined || !name) return null;
  return { clubId: String(clubId), name: String(name) };
}

async function searchClubs(clubName, platform) {
  const payload = await fetchJson('allTimeLeaderboard/search', { platform, clubName });
  const unique = new Map();
  for (const raw of arrayFrom(payload, ['clubs', 'items', 'results', 'leaderboard'])) {
    const club = normalizeClub(raw);
    if (club) unique.set(club.clubId, club);
  }
  return [...unique.values()];
}

// Read-only fallback: only previously imported match reports, never forwards requests to EA.
async function getConnectMatches(clubId, platform, limit) {
  const env = typeof process === 'undefined' ? {} : process.env;
  const token = env.LOCO_EA_CONNECT_READ_TOKEN;
  if (!token || !env.LOCO_EA_CONNECT_URL) return null;
  try {
    const url = new URL('/v1/matches', env.LOCO_EA_CONNECT_URL);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const id = String(clubId);
    for (const [k,v] of Object.entries({clubId:id,platform,matchType:'friendlyMatch',limit:String(Math.min(200, Math.max(1, Number(limit)||50)))})) url.searchParams.set(k,v);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    if (typeof timeout.unref === 'function') timeout.unref();
    try {
      const r = await fetch(url, {headers:{accept:'application/json',authorization:'Bearer '+token},signal:controller.signal,redirect:'error'});
      if (!r.ok) return null;
      const data = await r.json();
      if (String(data.clubId)!==id || data.platform!==platform || data.matchType!=='friendlyMatch' || !['authorized-json','licensed-provider'].includes(data.source) || !Array.isArray(data.matches)) return null;
      // Do not ingest incomplete test transcriptions or records belonging to another club.
      const matches = data.matches.filter(m => !m.manualImport && typeof m.matchId==='string' && /^\d+$/.test(m.matchId) && Number.isFinite(Number(m.timestamp)) && m.clubs?.[id] && m.players?.[id] && Object.keys(m.clubs).length===2 && Object.keys(m.clubs).every(c=>m.players[c]&&Object.keys(m.players[c]).length>0));
      return matches.length ? matches : null;
    } finally { clearTimeout(timeout); }
  } catch { return null; }
}

async function getFriendlyMatches(clubId, platform, maxResultCount = 50) {
  let payload;
  try { payload = await fetchJson('clubs/matches', {
    platform,
    clubIds: clubId,
    matchType: 'friendlyMatch',
    maxResultCount,
  }); } catch (error) {
    const stored = await getConnectMatches(clubId, platform, maxResultCount);
    if (!stored) throw error;
    payload = stored;
  }
  if(Array.isArray(payload))return payload;
  if(Array.isArray(payload?.matches))return payload.matches;
  throw Error('EA lieferte kein gültiges Spielarray.');
}

async function getClubMembers(clubId, platform) {
  const payload = await fetchJson('members/stats', { platform, clubId });
  const members = Array.isArray(payload?.members) ? payload.members : [];
  return members
    .map((member) => ({
      proHeight: member?.proHeight,
      playerName: String(member?.name ?? member?.playername ?? member?.playerName ?? '').trim(),
    }))
    .filter((member) => member.playerName);
}

module.exports = { EA_BASE_URL, getClubMembers, getFriendlyMatches, searchClubs };
