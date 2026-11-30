'use strict';
const { Client, Events } = require('discord.js');
const { createService } = require('./weekly-report/service');
const { club, store } = require('./weekly-report/locolinho');
module.exports = function installWeeklyReportHook() {
  if (Client.prototype.__weeklyReportHook) return;
  Client.prototype.__weeklyReportHook = true;
  const originalLogin = Client.prototype.login;
  Client.prototype.login = function (...args) {
    const client = this;
    client.once(Events.ClientReady, () => {
      const services = [
        ['Loco Squad', createService(client)],
        [club.clubName, createService(client, { club, repository: store })],
      ];
      const tick = () => {
        for (const [name, service] of services) {
          service.tick().catch(error => console.error(`[weekly-report] ${name}: Prüfung fehlgeschlagen:`, error.message));
        }
      };
      tick();
      const start = setTimeout(() => { tick(); const timer = setInterval(tick, 60000); timer.unref?.(); }, 60000 - Date.now() % 60000);
      start.unref?.();
      console.log('[weekly-report] Montag 07:30 Europe/Berlin · Loco Squad und Locolinho aktiv.');
    });
    return originalLogin.apply(this, args);
  };
};
