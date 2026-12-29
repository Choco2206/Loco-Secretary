'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveLineup, parseDocument, positionLabel, checkLineupAccess, CLUB_CHANNELS } = require('../friendly-matches/lineup');
const timestamp = '2026-12-28T22:30:00Z';
const midfield = ['LM', 'RM', 'RZDM', 'ZOM', 'LZDM'];
function scenario(positions = midfield, group = 'midfielder') {
  const players = positions.map((pos, i) => ({ id: `ea-${i}`, name: `Player-${i}`, position: group }));
  const links = Object.fromEntries(players.slice(0, -1).map((p, i) => [String(100 + i), { playerId: p.id, playerName: p.name }]));
  const snapshot = parseDocument({ version: 2, day: '28.12.2026', start: '23:00', publishedAt: '2026-12-28T20:00:00Z',
    positions: Object.fromEntries(positions.map((pos, i) => [String(100 + i), pos])) }, 'final');
  return { match: { id: 'm', timestamp, own: { id: '18360', players }, opponent: { players: [{ id: 'opponent', position: group }] } }, links, snapshot };
}
test('four known midfielders identify the one helper in the remaining LZDM slot for both clubs', () => {
  for (const clubId of ['18360', '492736']) {
    const s = scenario(); s.match.own.id = clubId;
    const untouched = structuredClone(s.match.opponent);
    resolveLineup(s.match, [s.snapshot], s.links);
    assert.deepEqual(s.match.own.players.map(positionLabel), midfield);
    assert.equal(s.match.own.players.at(-1).lineupPositionSource, 'remaining-slot');
    assert.equal(s.match.own.players[0].lineupPositionSource, 'ea-link');
    assert.deepEqual(s.match.opponent, untouched);
    assert.equal(Object.keys(s.links).length, 4);
  }
});
test('the same rule independently identifies a helper in defense and attack', () => {
  const s = scenario(['LIV', 'ZIV', 'RIV'], 'defender');
  const attack = scenario(['LS', 'RS'], 'forward');
  const shiftedLinks = Object.fromEntries(Object.entries(attack.links).map(([id, link]) => [String(Number(id) + 10), { ...link, playerId: `attack-${link.playerId}`, playerName: `Attack-${link.playerName}` }]));
  Object.assign(s.links, shiftedLinks);
  Object.assign(s.snapshot.positions, { '110': 'LS', '111': 'RS' });
  s.match.own.players.push(...attack.match.own.players.map(p => ({ ...p, id: `attack-${p.id}`, name: `Attack-${p.name}` })));
  resolveLineup(s.match, [s.snapshot], s.links);
  assert.equal(s.match.own.players[2].lineupPosition, 'RIV');
  assert.equal(s.match.own.players[4].lineupPosition, 'RS');
  assert.equal(s.match.own.players.filter(p => p.lineupPositionSource === 'remaining-slot').length, 2);
});
test('two unknown helpers within the same group remain ambiguous', () => {
  const s = scenario(); delete s.links['103'];
  resolveLineup(s.match, [s.snapshot], s.links);
  assert.equal(positionLabel(s.match.own.players[3]), 'MIT');
  assert.equal(positionLabel(s.match.own.players[4]), 'MIT');
  assert.equal(s.match.own.players[0].lineupPosition, 'LM');
});
test('extra or missing EA players and duplicate planned slots prevent elimination', () => {
  for (const kind of ['extra', 'missing', 'duplicate']) {
    const s = scenario();
    if (kind === 'extra') s.match.own.players.push({ id: 'sub', name: 'Sub', position: 'midfielder' });
    if (kind === 'missing') s.match.own.players.splice(0, 1);
    if (kind === 'duplicate') s.snapshot.positions['104'] = 'ZOM';
    resolveLineup(s.match, [s.snapshot], s.links);
    assert.equal(s.match.own.players.find(p => p.id === 'ea-4').lineupPosition, undefined);
  }
});
test('ambiguous existing identities never become helper assignments', () => {
  for (const kind of ['duplicate-id', 'duplicate-name']) {
    const s = scenario();
    if (kind === 'different-slot') s.links['999'] = { playerId: 'ea-4' };
    if (kind === 'duplicate-id') { s.links['998'] = { playerId: 'ea-4' }; s.links['999'] = { playerId: 'ea-4' }; }
    if (kind === 'duplicate-name') { s.links['998'] = { playerName: 'Player-4' }; s.links['999'] = { playerName: 'PLAYER-4' }; }
    if (kind === 'linked-slot') s.links['104'] = { playerId: 'absent-ea-player' };
    resolveLineup(s.match, [s.snapshot], s.links);
    assert.equal(s.match.own.players[4].lineupPosition, undefined, kind);
  }
});
test('without a matching final lineup, or with a contradictory EA group, no helper position is invented', () => {
  const s = scenario(); resolveLineup(s.match, [], s.links);
  assert.ok(s.match.own.players.every(p => !p.lineupPosition));
  s.match.own.players[4].position = 'defender';
  resolveLineup(s.match, [s.snapshot], s.links);
  assert.equal(positionLabel(s.match.own.players[4]), 'ABW');
});
test('reusing a match clears an earlier inferred position when the lineup stops being applicable', () => {
  const s = scenario(); resolveLineup(s.match, [s.snapshot], s.links);
  assert.equal(s.match.own.players[4].lineupPosition, 'LZDM');
  resolveLineup(s.match, [], s.links);
  assert.equal(s.match.own.players[4].lineupPosition, undefined);
  assert.equal(s.match.own.players[4].lineupPositionSource, undefined);
});
test('startup access check confirms both real permission flags and message history per club', async () => {
  const calls = [];
  const client = { channels: { fetch: async id => ({ guild: { members: { fetchMe: async () => ({ id: 'bot' }) } },
    permissionsFor: () => ({ has: flags => flags.join() === 'ViewChannel,ReadMessageHistory' }),
    messages: { fetch: async options => { calls.push(id); assert.equal(options.limit, 1); } } }) } };
  await checkLineupAccess(client, '18360'); await checkLineupAccess(client, '492736');
  assert.deepEqual(calls, Object.values(CLUB_CHANNELS).flat());
  const denied = { channels: { fetch: async () => ({ guild: { members: { fetchMe: async () => ({}) } }, permissionsFor: () => ({ has: () => false }), messages: { fetch: async () => { throw Error('must not fetch'); } } }) } };
  await assert.rejects(checkLineupAccess(denied, '18360'), /Nachrichtenverlauf fehlt/);
});


test('a linked player outside the final Discord lineup and an absent linked starter can fill a unique remaining slot', () => {
  for (const kind of ['different-slot', 'linked-slot']) {
    const s = scenario();
    if (kind === 'different-slot') s.links['999'] = { playerId: 'ea-4', playerName: 'Player-4' };
    if (kind === 'linked-slot') s.links['104'] = { playerId: 'absent-ea-player', playerName: 'Absent starter' };
    resolveLineup(s.match, [s.snapshot], s.links);
    assert.equal(s.match.own.players[4].lineupPosition, 'LZDM', kind);
    assert.equal(s.match.own.players[4].lineupPositionSource, 'remaining-slot');
  }
});
test('screenshot pattern resolves DonFlamingo to ZIV and Jonas to LM even with existing EA links', () => {
  const s = scenario(['LIV', 'RIV', 'ZIV'], 'defender');
  s.match.own.players[2].name = 'DonFlamingo23x';
  s.links['999'] = { playerId: 'ea-2', playerName: 'DonFlamingo23x' };
  const midfield = [
    ['300', 'AirLuk21', 'ZOM'], ['301', 'AVR Biene', 'LZDM'], ['302', 'Choco2206', 'RZDM'],
    ['303', 'M_entr3x', 'RM'], ['304', 'Jonasgaming1302', 'LM'],
  ];
  for (const [discordId, name, pos] of midfield) {
    s.match.own.players.push({ id: `ea-${discordId}`, name, position: 'midfielder' });
    s.snapshot.positions[discordId] = pos;
    if (pos !== 'LM') s.links[discordId] = { playerId: `ea-${discordId}`, playerName: name };
  }
  s.links['1999'] = { playerId: 'ea-304', playerName: 'Jonasgaming1302' };
  resolveLineup(s.match, [s.snapshot], s.links);
  assert.equal(s.match.own.players.find(p => p.name === 'DonFlamingo23x').lineupPosition, 'ZIV');
  assert.equal(s.match.own.players.find(p => p.name === 'Jonasgaming1302').lineupPosition, 'LM');
});
