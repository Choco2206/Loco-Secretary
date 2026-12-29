'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const { encodeSnapshot } = require('../friendly-matches/png-lineup');
const { CLUB_CHANNELS, createLineupResolver, resolveLineup, parseDocument, positionLabel } = require('../friendly-matches/lineup');
const { createService } = require('../friendly-matches/service');
const { parseMatch } = require('../friendly-matches/model');
const fixture = require('./fixtures/friendly-match.json');
const timestamp = '2026-12-28T21:00:00Z';
function match(clubId = '18360') {
  return { timestamp, own: { id: clubId, players: [{ id: 'ea1', name: 'Choco', position: 'midfielder' }] } };
}
function snapshot(positions = { '123': 'RZDM' }) {
  return { version: 2, day: '28.12.2026', start: '21:00', publishedAt: '2026-12-28T19:00:00Z', positions };
}
function clientFor(clubId, image) {
  const ids = []; let requests = 0;
  const client = { channels: { fetch: async id => {
    ids.push(id);
    if (id === CLUB_CHANNELS[clubId][0]) throw Error('missing league channel');
    return { messages: { fetch: async () => new Map([['final', { id: 'final', author: { bot: true }, embeds: [],
      createdTimestamp: Date.parse('2026-12-28T19:00:00Z'), attachments: new Map([['png', { name: 'lineup-nightcup-final.png', url: 'https://example.test/lineup.png' }]]) }]]) } };
  } } };
  return { client, ids, fetchImage: async () => { requests++; return { ok: true, headers: new Map(), arrayBuffer: async () => image }; }, get requests() { return requests; } };
}
test('each team reads its own final PNG channels; an unavailable league channel does not block the cup', async () => {
  const image = encodeSnapshot(createCanvas(1, 1).toBuffer('image/png'), snapshot());
  for (const clubId of Object.keys(CLUB_CHANNELS)) {
    const h = clientFor(clubId, image);
    const resolve = createLineupResolver(h.client, () => ({ '123': { playerId: 'ea1' } }), { clubId, fetchImage: h.fetchImage });
    const m = await resolve(match(clubId));
    assert.equal(positionLabel(m.own.players[0]), 'RZDM');
    assert.equal(m.lineupSource, 'final');
    assert.deepEqual(h.ids, CLUB_CHANNELS[clubId]);
    await resolve(match(clubId)); assert.equal(h.requests, 1);
  }
});
test('EA names support manually linked profiles without player IDs, but ambiguous links and group conflicts fall back', () => {
  const row = parseDocument(snapshot({ '123': 'RZM' }), 'final');
  const m = match();
  resolveLineup(m, [row], { '123': { playerName: ' CHOCO ' } });
  assert.equal(positionLabel(m.own.players[0]), 'RZM');
  resolveLineup(m, [row], { '123': { playerName: 'Choco' }, '456': { playerName: 'choco' } });
  assert.equal(positionLabel(m.own.players[0]), 'MIT');
  resolveLineup(m, [row], { '123': { playerId: 'ea1' }, '456': { playerId: 'ea1', playerName: 'Choco' } });
  assert.equal(positionLabel(m.own.players[0]), 'MIT');
  m.own.players[0].position = 'defender';
  resolveLineup(m, [row], { '123': { playerId: 'ea1' } });
  assert.equal(positionLabel(m.own.players[0]), 'ABW');
});
test('an advance cup publication does not override the earlier league lineup; an edited future snapshot is ignored', () => {
  const league = parseDocument(snapshot({ '123': 'LM' }), 'league');
  const cup = parseDocument({ ...snapshot(), start: '00:15', publishedAt: '2026-12-28T20:00:00Z' }, 'cup');
  const m = match(); const links = { '123': { playerId: 'ea1' } };
  resolveLineup(m, [league, cup], links); assert.equal(m.own.players[0].lineupPosition, 'LM');
  m.timestamp = '2026-12-29T00:00:00Z';
  resolveLineup(m, [league, cup], links); assert.equal(m.own.players[0].lineupPosition, 'RZDM');
  resolveLineup(m, [{ ...cup, published: Date.parse(m.timestamp) + 1 }], links);
  assert.equal(positionLabel(m.own.players[0]), 'MIT');
});
test('normal polling enriches new matches before rendering and sending them', async () => {
  const raw = structuredClone(fixture); raw.timestamp = Date.parse(timestamp) / 1000;
  const player = parseMatch(raw).own.players.find(p => p.position === 'midfielder');
  const png = encodeSnapshot(createCanvas(1, 1).toBuffer('image/png'), snapshot());
  const h = clientFor('18360', png);
  let data = { posted: {} }; let rendered = 0;
  const resolver = createLineupResolver(h.client, () => ({ '123': { playerId: player.id } }), { fetchImage: h.fetchImage });
  const service = createService(h.client, { load: () => data, save: next => { data = next; }, repairMatches: [], previewRequest: null,
    enrichMatch: resolver, fetchMatches: async () => [raw], recover: async () => ({}),
    getChannel: async () => ({ isTextBased: () => true, send: async () => ({ id: 'post' }) }),
    buildPayload: async m => { rendered++; assert.equal(m.own.players.find(p => p.id === player.id).lineupPosition, 'RZDM'); return {}; } });
  assert.equal(await service.tick(new Date('2026-12-28T21:10:00Z')), 1);
  assert.equal(rendered, 1);
});
