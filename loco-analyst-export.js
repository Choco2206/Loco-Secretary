'use strict';
// Optional, read-only Loco Analyst export. No Discord API calls, no bot state writes.
const { parseMatch } = require('./friendly-matches/model');
const ranking = require('./power-ranking/store');
const weekly = require('./weekly-report/store');
const locolinho = require('./weekly-report/locolinho');
const pending = new Map(), busy = new Set();
const URL = 'https://loco-analyst.springlute1.chatgpt.site/api/ingest';
const enabled = () => Boolean(process.env.LOCO_ANALYST_INGEST_KEY?.trim());
const date = t => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));
function row(m, club) {
  return {id:String(m.id),date:date(m.timestamp),timestamp:m.timestamp,opponent:m.opponent.name,competition:'EA Freundschaftsspiel / externer Wettbewerb',venue:'Unbekannt',gf:m.own.goals,ga:m.opponent.goals,opponentStats:{shots:m.opponent.shots,pass:m.opponent.passPercent,duels:m.opponent.tacklePercent,saves:m.opponent.saves},shots:m.own.shots,pass:m.own.passPercent,duels:m.own.tacklePercent,lineup:m.own.players.map(p=>p.name).sort().join(', '),players:m.own.players.map(p=>({id:p.id,name:p.name,g:p.goals,a:p.assists,rating:p.rating,position:p.position,passes:p.passes,attempts:p.passAttempts,tackles:p.tackles,tackleAttempts:p.tackleAttempts,shots:p.shots,saves:p.saves,seconds:p.secondsPlayed})),special:'EA-Spielzeit: '+m.minutes+' Minuten'};
}
function capture(raw, club) {
 if(!enabled())return;
 try {
  const name=club?.clubName||'Loco Squad', map=pending.get(name)||new Map();
  for(const item of raw){const m=parseMatch(item,club);if(m&&m.durationSeconds>=3000)map.set(String(m.id),row(m,name));}
  pending.set(name,map);
 } catch(e){console.warn('[loco-analyst] Capture fehlgeschlagen:',e.message);}
}
async function send(name, body) {
 const res=await fetch(URL,{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-loco-ingest-key':process.env.LOCO_ANALYST_INGEST_KEY},body:JSON.stringify({club:name,...body}),signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error('HTTP '+res.status);
}
async function tick(name, store, report){
 if(!enabled()||busy.has(name))return;
 busy.add(name);
 try {
 const data=store.load(), saved=report.load(), map=pending.get(name)||new Map();
 const links=Object.entries(data.links||{}).filter(([,l])=>String(l.clubId)===String(data.club.clubId)).map(([discordId,l])=>({discordId,playerId:l.playerId||null,playerName:l.playerName||''}));
 // Historic results are backfilled once per process; richer captured rows take precedence.
 const history=new Map();
 for(const m of Object.values(saved.matches||{})){if(m.minutes>=50&&m.ownGoals!=null&&m.opponentGoals!=null)history.set(String(m.id),{id:String(m.id),date:date(m.timestamp),timestamp:m.timestamp,opponent:m.opponentName||'Unbekannt',competition:'EA Freundschaftsspiel / externer Wettbewerb',venue:'Unbekannt',gf:m.ownGoals,ga:m.opponentGoals,players:[]});}
 for(const m of Object.values(data.matches||{})){if(m.excluded||m.ownGoals==null||m.opponentGoals==null)continue;const existing=history.get(String(m.id));history.set(String(m.id),{...existing,id:String(m.id),date:date(m.timestamp),timestamp:m.timestamp,opponent:m.opponentName||'Unbekannt',competition:'EA Freundschaftsspiel / externer Wettbewerb',venue:'Unbekannt',gf:existing?.gf??m.ownGoals,ga:existing?.ga??m.opponentGoals,players:(m.performances||[]).map(p=>({id:p.playerId,name:p.playerName,g:p.goals,a:p.assists,rating:p.rating,position:p.position,passes:p.passesMade,tackles:p.tacklesMade,saves:p.saves}))});}
 for(const [id,m] of map)history.set(id,m);
 const rows=[...history.values()];for(let i=0;i<rows.length;i+=40)await send(name,{matches:rows.slice(i,i+40),links:[],replaceLinks:false});
 await send(name,{matches:[],links,replaceLinks:true});
 for(const m of rows)if(map.get(m.id)===m)map.delete(m.id);
 console.log('[loco-analyst] '+name+': '+rows.length+' Spiele, '+links.length+' Zuordnungen synchronisiert.');
 }catch(e){console.warn('[loco-analyst] '+name+': Export fehlgeschlagen:',e.message)}finally{busy.delete(name)}
}
function start(){if(!enabled()){console.warn('[loco-analyst] LOCO_ANALYST_INGEST_KEY fehlt oder ist leer');return;}startOAuth();const run=()=>{void tick('Loco Squad',ranking,weekly);void tick('Locolinho',ranking.locolinho,locolinho.store)};run();const timer=setInterval(run,10*60*1000);timer.unref?.()}

let oauthBusy=false;
async function oauthRequest(body){
 const res=await fetch('https://loco-analyst.springlute1.chatgpt.site/api/oauth/relay',{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-loco-ingest-key':process.env.LOCO_ANALYST_INGEST_KEY},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw Error('Relay HTTP '+res.status);
 return res.json();
}
async function oauthTick(){
 if(oauthBusy||!enabled()||!process.env.DISCORD_CLIENT_SECRET)return;
 oauthBusy=true;
 try{
  const {job}=await oauthRequest({action:'claim'});
  if(!job)return;
  let discordId=null;
  try{
   const token=await fetch('https://discord.com/api/v10/oauth2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:'1480345795461906573',client_secret:process.env.DISCORD_CLIENT_SECRET,grant_type:'authorization_code',code:job.code,redirect_uri:'https://loco-analyst.springlute1.chatgpt.site/auth/discord/callback'}),signal:AbortSignal.timeout(10000)});
   if(!token.ok)throw Error('Discord OAuth HTTP '+token.status);
   const grant=await token.json();
   const profile=await fetch('https://discord.com/api/v10/users/@me',{headers:{authorization:'Bearer '+grant.access_token},signal:AbortSignal.timeout(10000)});
   if(!profile.ok)throw Error('Discord profile HTTP '+profile.status);
   const me=await profile.json();
   if(/^\d{15,22}$/.test(String(me.id)))discordId=String(me.id);
  }catch(e){console.warn('[loco-analyst] OAuth-Austausch fehlgeschlagen');}
  await oauthRequest({action:'complete',id:job.id,discordId});
  console.log('[loco-analyst] Discord-Verknüpfung '+(discordId?'erfolgreich':'fehlgeschlagen'));
 }catch(e){console.warn('[loco-analyst] OAuth-Relay vorübergehend nicht verfügbar:',e.message);}
 finally{oauthBusy=false}
}
function startOAuth(){if(!enabled()||!process.env.DISCORD_CLIENT_SECRET?.trim()){console.warn('[loco-analyst] Discord OAuth nicht aktiv: Client Secret oder Ingest Key fehlt');return;}void oauthTick();const t=setInterval(()=>void oauthTick(),5000);t.unref?.();console.log('[loco-analyst] Discord OAuth-Relay aktiv');}

module.exports={capture,start};
