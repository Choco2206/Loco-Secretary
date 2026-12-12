'use strict';
const { EmbedBuilder, escapeMarkdown } = require('discord.js');
const { getClubMembers } = require('../power-ranking/ea-client');
const cache = new Map();
async function enrichMatch(match, platform, fetchMembers = getClubMembers) {
  for (const team of [match.own, match.opponent]) {
    const key = platform + ':' + team.id;
    try {
      let entry = cache.get(key);
      if (!entry || Date.now() - entry.at > 15 * 60000) {
        entry = { at: Date.now(), members: await fetchMembers(team.id, platform) };
        cache.set(key, entry);
        if (cache.size > 200) cache.delete(cache.keys().next().value);
      }
      const names = new Map();
      for (const m of entry.members) {
        const name = m.playerName.toLowerCase();
        const cm = Number(m.proHeight);
        names.set(name, names.has(name) || !Number.isInteger(cm) || cm < 140 || cm > 220 ? null : cm);
      }
      for (const p of team.players) p.heightCm = names.get(p.name.toLowerCase()) ?? null;
    } catch (e) { console.warn('[friendly-matches] Größenabruf:', team.id, e.message); }
  }
  return match;
}
function extras(match) {
  const name = p => escapeMarkdown(p.name).slice(0, 60);
  const players = (match.termination ? [] : match.own.players).filter(p => p.secondsPlayed >= 3000);
  const lines = [];
  const best = (rows, score) => [...rows].sort((a,b) => score(b)-score(a))[0];
  const rating = best(players.filter(p => p.rating >= 8), p => p.rating);
  if (rating) lines.push('🌟 **Kabinenchef: ' + name(rating) + ' · Note ' + rating.rating.toFixed(1) + '**\nHeute darfst du die Playlist bestimmen.');
  const pass = best(players.filter(p => p.passAttempts >= 15 && p.passes !== null && p.passes <= p.passAttempts && p.passes/p.passAttempts >= .9), p => p.passes/p.passAttempts);
  if (pass) lines.push('📡 **Passmaschine: ' + name(pass) + ' · ' + pass.passes + '/' + pass.passAttempts + '**\nDeine Zuspiele hatten heute Sendungsverfolgung.');
  const tackle = best(players.filter(p => p.tackleAttempts >= 5 && p.tackles !== null && p.tackles <= p.tackleAttempts && p.tackles/p.tackleAttempts >= .6), p => p.tackles/p.tackleAttempts);
  if (tackle) lines.push('🧱 **Türsteher: ' + name(tackle) + ' · ' + tackle.tackles + '/' + tackle.tackleAttempts + ' Tacklings**\nHier kommt heute keiner rein.');
  const bad = best(players.filter(p => p.passAttempts >= 15 && p.passes !== null && p.passes/p.passAttempts < .65), p => -p.passes/p.passAttempts);
  if (bad) lines.push('🧭 **Extrarunde Passschule: ' + name(bad) + ' · ' + bad.passes + '/' + bad.passAttempts + '**\nDas Navi braucht ein Update.');
  const shooter = best(players.filter(p => p.shots >= 4 && p.goals === 0), p => p.shots);
  if (shooter) lines.push('🎯 **Zielwasser: ' + name(shooter) + ' · ' + shooter.shots + ' Schüsse, 0 Tore**\nDie nächste Einheit gehört dem Abschluss.');
  const keeper = best(players.filter(p => p.position === 'goalkeeper' && p.saves >= 5), p => p.saves);
  if (keeper) lines.push('🧤 **Rettungsdienst: ' + name(keeper) + ' · ' + keeper.saves + ' Paraden**\nDie Handschuhe hatten heute Überstunden.');
  const finisher = best(players.filter(p => p.shots >= 2 && p.goals >= 2 && p.goals <= p.shots && p.goals/p.shots >= .5), p => p.goals/p.shots);
  if (finisher) lines.unshift('🔥 **Eiskalt: ' + name(finisher) + ' · ' + finisher.goals + '/' + finisher.shots + ' Tore/Schüsse**\nDer Torwart hätte lieber Feierabend gemacht.');
  const result = [];
  if (lines.length) result.push(new EmbedBuilder().setColor(0xe84a8a).setTitle('🐺 Loco Kabinenfunk').setDescription(lines.slice(0,4).join('\n\n')).setFooter({text:'Mit einem Augenzwinkern · erfasste Spielwerte'}));
  const sizes = [match.own,match.opponent].map(t => '**' + escapeMarkdown(t.name).slice(0,60) + '**\n' + t.players.map(p => name(p) + ': ' + (p.heightCm ? p.heightCm + ' cm' : 'nicht verfügbar')).join('\n'));
  result.push(new EmbedBuilder().setColor(0x9ca7b5).setTitle('📏 Spielergrößen').setDescription(sizes.join('\n\n').slice(0,1800)).setFooter({text:'EA-Mitgliederprofil beim Abruf · Größe zum Spielzeitpunkt nicht bestätigt'}));
  return result;
}
module.exports = { extras, enrichMatch };
