'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/friendly-match.json');
const { parseMatch } = require('../friendly-matches/model');
const { ingest, weekData, currentWeek } = require('../weekly-report/model');
function raw(seconds = 5640, score = 2, reverse = false) {
  const m = structuredClone(fixture);
  const ids = Object.keys(m.clubs);
  ids.forEach((id, i) => {
    m.clubs[id].goals = String((i === 0) !== reverse ? 3 : 0);
    m.clubs[id].winnerByDnf = i === 0 ? '1' : '0';
    Object.values(m.players[id]).forEach((p, index) => {
      p.secondsPlayed = String(seconds); p.goals = String(index === 0 ? score : 0);
    });
  });
  return m;
}
test('late awards in both directions use inferred equal goals, retaining original award for both clubs', () => {
  for (const reverse of [false, true]) for (const goals of [0, 1, 2]) for (const seconds of [5400, 5640, 5699]) {
    const m = raw(seconds, goals, reverse);
    for (const clubId of Object.keys(m.clubs)) {
      const p = parseMatch(m, { clubId });
      assert.equal(p.own.goals, goals); assert.equal(p.opponent.goals, goals);
      assert.equal(p.scoreSource, 'inferred-late-draw');
      assert.equal(p.own.eaGoals, Number(m.clubs[clubId].goals));
    }
  }
});
test('early, unknown, extra-time, unequal, missing and ordinary 3:0 scores remain EA results', () => {
  for (const seconds of [5399, 5700, 7200, null]) assert.equal(parseMatch(raw(seconds)).scoreSource, 'ea');
  const m = raw(); const players = Object.values(m.players)[1];
  Object.values(players)[0].goals = '1'; assert.equal(parseMatch(m).scoreSource, 'ea');
  delete Object.values(players)[0].goals; assert.equal(parseMatch(m).scoreSource, 'ea');
});
test('inferred DNF draw counts in regular weekly totals', () => {
  const m = raw(); const now = new Date(Number(m.timestamp) * 1000 + 1000);
  const data = { matches: {} }; ingest(data, [m], now);
  const summary = weekData(data, currentWeek(now));
  assert.equal(summary.regular.draws, 1); assert.equal(summary.regular.wins, 0); assert.equal(summary.regular.losses, 0);
});
