require('./devils-club').provisionOnce().catch(async error => {
  console.error('[devils-setup]', error.message, error.method || '', error.url || '', error.code || '');
  try {
    const { REST, Routes, PermissionsBitField, PermissionFlagsBits: P } = require('discord.js');
    const rest = new REST({version:'10'}).setToken(process.env.DISCORD_TOKEN);
    const me = await rest.get(Routes.user('@me'));
    const category = await rest.get(Routes.channel('1587446279062036632'));
    const guildId = category.guild_id;
    const roles = await rest.get(Routes.guildRoles(guildId));
    const member = await rest.get(Routes.guildMember(guildId,me.id));
    const global = new PermissionsBitField(roles.filter(r=>r.id===guildId||member.roles.includes(r.id)).reduce((n,r)=>n|BigInt(r.permissions),0n));
    const channels = await rest.get(Routes.guildChannels(guildId));
    console.log('[devils-diagnostic] '+JSON.stringify({globalManageChannels:global.has(P.ManageChannels),globalManageRoles:global.has(P.ManageRoles),channels:channels.filter(c=>c.parent_id===category.id).map(c=>({id:c.id,name:c.name,type:c.type}))}));
  } catch (diagnosticError) { console.warn('[devils-diagnostic]',diagnosticError.message); }
  try { console.log('[devils-ea-search] ' + JSON.stringify(await require('./power-ranking/ea-client').searchClubs('Devils XI TC', 'common-gen5'))); }
  catch (searchError) { console.warn('[devils-ea-search]', searchError.message); }
}).then(() => {
const fs = require('fs');
const path = require('path');
const Module = require('module');

require('./self-roles-hook')();
require('./roster-hook')();
require('./power-ranking-hook')();
require('./friendly-matches-hook')();
require('./player-form-hook')();
require('./weekly-report-hook')();
require('./devils-services-hook')();

const file = path.join(__dirname, 'bootstrap.js');
let source = fs.readFileSync(file, 'utf8');

// Avoid repeated Gateway opcode 8 member-fetch requests.
source = source.replace(/\s*await guild\.members\.fetch\(\);/g, '');

source = source.replace(/Choko/g, 'Choco');

const runtimeModule = new Module(file, module);
runtimeModule.filename = file;
runtimeModule.paths = Module._nodeModulePaths(__dirname);
runtimeModule._compile(source, file);

});
