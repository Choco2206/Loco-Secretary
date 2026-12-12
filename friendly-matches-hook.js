'use strict';
let analyst = { start() {}, capture() {} };
try { analyst = require('./loco-analyst-export'); } catch (e) { console.warn('[loco-analyst] optionaler Export nicht verfügbar:', e.message); }
const { Client, Events } = require('discord.js');
const { enrichMatch } = require('./friendly-matches/extras');
const upgrade = { upgradeUntil: '2026-12-14T00:00:00Z', enrichMatch: match => enrichMatch(match, 'common-gen5') };
const { createService } = require('./friendly-matches/service');
const { createStore } = require('./friendly-matches/store');
const { club: LOCOLINHO, store: locolinhoReports } = require('./weekly-report/locolinho');
module.exports = function installFriendlyMatchesHook() {
  if (Client.prototype.__friendlyMatchesHook) return;
  Client.prototype.__friendlyMatchesHook = true;
  const originalLogin = Client.prototype.login;
  Client.prototype.login = function (...args) {
    const client = this;
    client.once(Events.ClientReady, () => {
      try { analyst.start(); } catch (e) { console.warn('[loco-analyst] Start fehlgeschlagen:', e.message); }
      const services = [
        ['Loco Squad', createService(client, { ...upgrade, onMatches: (raw, now) => { require('./weekly-report/store').recordMatches(raw, now); analyst.capture(raw); } })],
        [LOCOLINHO.clubName, createService(client, {
          ...createStore('friendlyMatchesLocolinho.json'),
          ...upgrade,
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
