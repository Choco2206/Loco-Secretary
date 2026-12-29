'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Routes, PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
function fixture() {
  const files = new Map(); const calls = [];
  const guild = '100'; const category = '1587446279062036632';
  const channels = [{ id: category, guild_id: guild, type: 4, name: 'Loco Devils XI' }, { id: 'outside', parent_id: 'other', name: 'outside', type: 0 }];
  const roles = [{ id: '1587445552847523942' }, { id: '1587445717809627137' }, { id: 'vote-role', name: 'Loco Vote Board', tags: { bot_id: 'vote-bot' } }];
  const rest = {
    async get(route) { calls.push(['GET', route]);
      if (route === Routes.guildChannels(guild)) return structuredClone(channels);
      if (route === Routes.guildRoles(guild)) return roles;
      if (route === Routes.user('@me')) return { id: 'secretary-bot' };
      const channel = channels.find(c => route === Routes.channel(c.id));
      if (channel) return structuredClone(channel);
      throw Error('Unexpected read: ' + route);
    },
    async patch(route, { body }) { calls.push(['PATCH', route]);
      if (route === Routes.guildChannels(guild)) return [];
      const channel = channels.find(c => route === Routes.channel(c.id));
      assert.ok(channel && (channel.id === category || channel.parent_id === category), 'never mutate other categories');
      Object.assign(channel, structuredClone(body)); return structuredClone(channel);
    },
    async post(route, { body }) { calls.push(['POST', route]); assert.equal(body.parent_id, category);
      const channel = { ...structuredClone(body), id: String(1000 + channels.length), guild_id: guild };
      channels.push(channel); return structuredClone(channel);
    },
  };
  class REST { setToken() { return rest; } }
  const fakeFs = { existsSync: p => files.has(p), mkdirSync() {}, readFileSync: p => files.get(p), writeFileSync: (p,s) => files.set(p,s), renameSync: (p,q) => { files.set(q,files.get(p));files.delete(p); } };
  const module = { exports: {} };
  const requireFake = id => id === 'fs' ? fakeFs : id === 'discord.js' ? { REST, Routes, PermissionFlagsBits: P } : id === 'dotenv' ? { config() {} } : id === './power-ranking/ea-client' ? { searchClubs: async () => [{ clubId: '123', name: 'Devils XI TC' }] } : require(id);
  vm.runInNewContext(fs.readFileSync(require.resolve('../devils-club'), 'utf8'), { require: requireFake, module, __dirname: '/fixture', console: { log() {}, warn() {} }, process: { env: { DISCORD_TOKEN: 'test' } } });
  return { setup: module.exports, calls, channels };
}
test('Devils provisioning is confined to its category, verifies permissions and never recreates after completion', async () => {
  const { setup, calls, channels } = fixture();
  await setup.provisionOnce();
  const config = setup.config(); assert.equal(config.clubId, '123'); assert.equal(Object.keys(config.channels).length, 15);
  const get = key => channels.find(c => c.id === config.channels[key]);
  const member = key => get(key).permission_overwrites.find(o => o.id === setup.ROLE);
  const manager = key => get(key).permission_overwrites.find(o => o.id === setup.VM);
  assert.ok(new PermissionsBitField(BigInt(member('chat').allow)).has(P.SendMessages));
  for (const key of ['stats','form','roster','ranking','award','lineup']) {
    assert.ok(new PermissionsBitField(BigInt(member(key).deny)).has(P.SendMessages));
    assert.ok(new PermissionsBitField(BigInt(member(key).allow)).has([P.ViewChannel,P.AddReactions]));
  }
  for (const key of ['adminLineup','adminRanking']) assert.ok(new PermissionsBitField(BigInt(member(key).deny)).has(P.ViewChannel));
  for (const key of Object.keys(config.channels)) assert.ok(new PermissionsBitField(BigInt(manager(key).allow)).has([P.ManageChannels,P.ManageMessages,P.SendMessages]));
  for (const key of ['matchday','chill']) assert.ok(new PermissionsBitField(BigInt(member(key).allow)).has([P.Connect,P.Speak,P.Stream]));
  const count = calls.length;
  channels.splice(channels.findIndex(c => c.id === config.channels.chat), 1);
  await setup.provisionOnce(); assert.equal(calls.length,count, 'completed setup makes no Discord calls, even if a channel was deleted');
});
