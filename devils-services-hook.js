'use strict';
const { Client, Events } = require('discord.js');
module.exports = function install() {
  const config = require('./devils-club').config();
  if (!config?.clubId || Client.prototype.__devilsServices) return;
  Client.prototype.__devilsServices = true;
  const { createStore: weeklyStore } = require('./weekly-report/store');
  const reports = weeklyStore('weeklyReportsDevils.json', config, config.firstWeek);
  const original = Client.prototype.login;
  Client.prototype.login = function (...args) {
    const client = this;
    client.once(Events.ClientReady, () => {
      const { createLineupResolver } = require('./friendly-matches/lineup');
      const resolve = createLineupResolver(client, () => require('./power-ranking/store').devils.load().links, { clubId: config.clubId });
      const enrich = async match => { await require('./friendly-matches/extras').enrichMatch(match, 'common-gen5'); return resolve(match); };
      enrich.resolveLineup = resolve;
      const services = [
        require('./friendly-matches/service').createService(client, {
          ...require('./friendly-matches/store').createStore('friendlyMatchesDevils.json'), club: config,
          enrichMatch: enrich, onMatches: (raw, now) => reports.recordMatches(raw, now), repairMatches: [], previewRequest: null,
        }),
        require('./weekly-report/service').createService(client, { club: config, repository: reports }),
      ];
      for (const service of services) {
        const tick = () => service.tick().catch(e => console.error('[devils-services]', e.message));
        tick(); const timer = setInterval(tick, 60000); timer.unref?.();
      }
      console.log('[devils-services] Loco Devils XI statistics and weekly reports active; club ' + config.clubId);
    });
    return original.apply(this, args);
  };
};
