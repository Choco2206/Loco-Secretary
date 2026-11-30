'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { scorePerformance } = require('../power-ranking/scoring');
const {
  aggregateRanking,
  mergeClubMembersWithRecentIds,
  paginatePlayers,
  parseMatch,
  weekKey,
} = require('../power-ranking-hook')._test;

test('Starke Spiele auf allen Positionen erzielen vergleichbare Punkte und haben dasselbe Limit', () => {
  const examples = [
    { position: 'goalkeeper', saves: 5, cleanSheets: 1 },
    { position: 'defender', tacklesMade: 4, passesMade: 20, cleanSheets: 1 },
    { position: 'midfielder', assists: 1, passesMade: 30, tacklesMade: 2, cleanSheets: 1 },
    { position: 'forward', goals: 1, assists: 1, passesMade: 20 },
  ];
  for (const row of examples) {
    assert.equal(scorePerformance({ ...row, rating: 4 }), 15);
    assert.equal(scorePerformance({ ...row, rating: 10, manOfTheMatch: 1 }), 15);
    assert.equal(scorePerformance({ ...row, goals: 20 }), 20);
  }
});

test('Passpunkte zählen pro vollem Fünferblock', () => {
  const points = (position, passesMade) => scorePerformance({ position, passesMade });
  assert.equal(points('goalkeeper', 28), 0);
  assert.equal(points('defender', 4), 0);
  assert.equal(points('defender', 5), 0.5);
  assert.equal(points('defender', 28), 2.5);
  assert.equal(points('midfielder', 28), 5);
  assert.equal(points('midfielder', 30), 6);
  assert.equal(points('forward', 28), 2.5);
});

test('Montag vor 07 Uhr gehört zur vorherigen Rankingwoche', () => {
  assert.equal(weekKey('2026-09-14T04:59:00.000Z'), '2026-W37'); // 06:59 Uhr Berlin
  assert.equal(weekKey('2026-09-14T05:00:00.000Z'), '2026-W38'); // 07:00 Uhr Berlin
});

test('EA-Match wird für den verbundenen Club normalisiert', () => {
  const match = {
    matchId: 'match-1', timestamp: 1788990000,
    clubs: {
      46978: { goals: 2, details: { clubId: '46978', name: 'Loco Squad' } },
      555: { goals: 0, details: { clubId: '555', name: 'Gegner' } },
    },
    players: {
      46978: {
        p1: { playername: 'Choco', pos: 'forward', rating: '8.0', goals: 2, assists: 0, passesmade: 21 },
      },
    },
  };
  const parsed = parseMatch(match, { clubId: '46978' }, '2026-09-09T20:00:00.000Z');
  assert.equal(parsed.id, 'match-1');
  assert.equal(parsed.opponentName, 'Gegner');
  assert.equal(parsed.performances[0].points, 18);
});

test('Gesamtranking summiert nur verknüpfte, berechtigte und aktive Spiele', () => {
  const targetWeek = '2026-W37';
  const data = {
    links: { discord1: { clubId: '46978', playerId: null, playerName: 'Choco' } },
    matches: {
      a: { clubId: '46978', timestamp: '2026-09-10T20:00:00.000Z', excluded: false, performances: [
        { playerId: 'p1', playerName: 'Choco', position: 'forward', rating: 8, goals: 1, assists: 1, passesMade: 10, tacklesMade: 4, points: 40 },
      ] },
      b: { clubId: '46978', timestamp: '2026-09-10T21:00:00.000Z', excluded: true, performances: [
        { playerId: 'p1', playerName: 'Choco', position: 'forward', rating: 10, goals: 10, points: 135 },
      ] },
    },
  };
  const ranking = aggregateRanking(data, new Set(['discord1']), targetWeek);
  assert.equal(ranking.length, 1);
  assert.equal(ranking[0].points, 14);
  assert.equal(aggregateRanking(data, new Set(['discord1']), targetWeek, { useStoredPoints: true })[0].points, 40);
  assert.equal(ranking[0].matches, 1);
  assert.equal(ranking[0].passesMade, 10);
  assert.equal(ranking[0].tacklesMade, 4);
});

test('EA-Spielerauswahl verteilt bis zu 50 Spieler auf 20er-Seiten', () => {
  const players = Array.from({ length: 50 }, (_, index) => ({
    playerId: String(index + 1),
    playerName: `Spieler ${index + 1}`,
  }));
  assert.equal(paginatePlayers(players, 0).items.length, 20);
  assert.equal(paginatePlayers(players, 1).items.length, 20);
  assert.equal(paginatePlayers(players, 2).items.length, 10);
  assert.equal(paginatePlayers(players, 2).pageCount, 3);
  assert.equal(paginatePlayers(players, 99).page, 2);
});

test('vollständige Clubmitgliederliste übernimmt bekannte Match-IDs per Name', () => {
  const members = Array.from({ length: 41 }, (_, index) => ({ playerName: `Spieler ${index + 1}` }));
  const merged = mergeClubMembersWithRecentIds(members, [
    { playerId: 'ea-21', playerName: 'SPIELER 21' },
  ]);
  assert.equal(merged.length, 41);
  assert.equal(merged.find((player) => player.playerName === 'Spieler 21').playerId, 'ea-21');
  assert.equal(paginatePlayers(merged, 2).items.length, 1);
});
