'use strict';
let analyst = { start() {}, capture() {} };
try { analyst = require('./loco-analyst-export'); } catch (e) { console.warn('[loco-analyst] optionaler Export nicht verfügbar:', e.message); }
const { Client, Events } = require('discord.js');
const { enrichMatch } = require('./friendly-matches/extras');
const { createLineupResolver, checkLineupAccess } = require('./friendly-matches/lineup');
const { parseMatch, isActive } = require('./friendly-matches/model');
function enrichment(client, clubId) {
  const resolve = createLineupResolver(client, undefined, { clubId });
  // Check final lineups only inside the normal evening window.
  if (isActive(new Date())) void checkLineupAccess(client, clubId).then(async () => {
    const store = clubId === '492736' ? createStore('friendlyMatchesLocolinho.json') : createStore();
    const latest = Object.values(store.load().matchCache || {}).map(entry => parseMatch(entry.raw, { clubId }))
      .filter(Boolean).sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
    if (latest) await resolve(latest);
  }).catch(error => console.warn(`[friendly-matches] Aufstellungsprüfung Club ${clubId}: ${error.message}`));
  const enrich = async match => {
    await enrichMatch(match, 'common-gen5');
    return resolve(match);
  };
  enrich.resolveLineup = resolve;
  return enrich;
}
const { createService } = require('./friendly-matches/service');
const { createStore } = require('./friendly-matches/store');
const { club: LOCOLINHO, store: locolinhoReports } = require('./weekly-report/locolinho');

// Synchronize existing, complete EA match cache reports without requesting EA again.
function startConnectSync() {
  const token=process.env.LOCO_EA_CONNECT_SYNC_TOKEN;
  const base=process.env.LOCO_EA_CONNECT_URL;
  if(!token||!base)return;
  const url=new URL('/v1/sync',base);
  if(url.protocol!=='https:'||url.username||url.password)return;
  const clubs=[['18360',createStore()],['492736',createStore('friendlyMatchesLocolinho.json')]];
  const sent=new Set();let running=false;
  async function tick(){
    if(running)return;running=true;
    try{
      for(const [clubId,store] of clubs){
        const cache=store.load().matchCache||{};
        const rows=Object.values(cache).map(e=>e.raw).filter(m=>m&&!m.manualImport&&typeof m.matchId==='string'&&/^\d{1,30}$/.test(m.matchId)&&Number.isSafeInteger(Number(m.timestamp))&&Number(m.timestamp)>0&&Number(m.timestamp)<Date.now()/1000+3600&&m.clubs?.[clubId]&&Object.keys(m.clubs).length===2&&Object.keys(m.clubs).every(c=>m.players?.[c]&&Object.keys(m.players[c]).length>0)&&!sent.has(clubId+':'+m.matchId));
        let added=0,total=0;
        for(let i=0;i<rows.length;i+=20){
          const batch=rows.slice(i,i+20);
          const body=JSON.stringify({source:'authorized-json',matches:batch});
          if(Buffer.byteLength(body)>5*1024*1024)throw Error('Sync payload too large');
          const target=new URL(url);target.searchParams.set('clubId',clubId);target.searchParams.set('platform','common-gen5');target.searchParams.set('matchType','friendlyMatch');
          const response=await fetch(target,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body,signal:AbortSignal.timeout(15000),redirect:'error'});
          if(!response.ok)throw Error('Connect HTTP '+response.status);
          const result=await response.json();added+=Number(result.added)||0;total+=batch.length;
          for(const m of batch)sent.add(clubId+':'+m.matchId);
        }
        if(total)console.log('[ea-connect-sync] club '+clubId+': '+total+' reports synced, '+added+' newly stored');
      }
    } catch(e){console.warn('[ea-connect-sync] '+e.message);}finally{running=false;}
  }
  void tick();const timer=setInterval(tick,10*60*1000);timer.unref?.();
}

module.exports = function installFriendlyMatchesHook() {
  if (Client.prototype.__friendlyMatchesHook) return;
  Client.prototype.__friendlyMatchesHook = true;
  const originalLogin = Client.prototype.login;
  Client.prototype.login = function (...args) {
    const client = this;
    client.once(Events.ClientReady, () => {
      try { startConnectSync(); } catch (e) { console.warn('[ea-connect-sync] Start: '+e.message); }
      try { analyst.start(); } catch (e) { console.warn('[loco-analyst] Start fehlgeschlagen:', e.message); }
      const services = [
        ['Loco Squad', createService(client, { enrichMatch: enrichment(client, '18360'), onMatches: (raw, now) => { require('./weekly-report/store').recordMatches(raw, now); analyst.capture(raw); } })],
        [LOCOLINHO.clubName, createService(client, {
          ...createStore('friendlyMatchesLocolinho.json'),
          enrichMatch: enrichment(client, LOCOLINHO.clubId),
          club: LOCOLINHO,
          onMatches: (raw, now) => { locolinhoReports.recordMatches(raw, now); analyst.capture(raw, LOCOLINHO); },
          repairMatches: [],
          previewRequest: null,
        })],
      ];
      for (const [name, service] of services) {
        const tick = () => service.tick().catch(error => console.error(`[friendly-matches] ${name}: Prüfung fehlgeschlagen:`, error.message));
        tick();
        const timer = setInterval(tick, 60 * 1000);
        timer.unref?.();
        console.log(`[friendly-matches] ${name} · täglich 20–04 Uhr Europe/Berlin · alle 10 Minuten.`);
      }
    });
    return originalLogin.apply(this, args);
  };
};
