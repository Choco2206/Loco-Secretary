'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const { backfillAnalysis, createService, IMAGE_REPAIR_VERSION } = require('../friendly-matches/service');
const { parseMatch } = require('../friendly-matches/model');
const { buildPayload, LAYOUT_VERSION } = require('../friendly-matches/renderer');
const { ANALYSIS_VERSION } = require('../friendly-matches/analysis');
const fixture = require('./fixtures/friendly-match.json');
const { lineupSignature } = require('../friendly-matches/lineup');
function harness() {
  const match = parseMatch(fixture); let edits = 0;
  const data = { posted: { [match.id]: { messageId: 'post', imagesPresent: true, imageRepairVersion: IMAGE_REPAIR_VERSION,
    durationPolicyVersion: 1, layoutVersion: LAYOUT_VERSION, analysisPresent: true, analysisVersion: ANALYSIS_VERSION,
    lineupSignature: lineupSignature(match) } }, matchCache: { [match.id]: { raw: fixture } } };
  const message = { author: { id: 'bot' }, embeds: [{ footer: { text: `Friendly Match · ${match.id}` } }],
    edit: async payload => { assert.equal(payload.files.length, 3); edits++; } };
  const channel = { messages: { fetch: async () => message } };
  const resolveLineup = async m => { m.lineupSource = 'final'; m.own.players[0].lineupPosition = 'TW'; return m; };
  const options = { resolveLineup, buildPayload: m => buildPayload(m, [null, null]), now: new Date(Date.parse(match.timestamp) + 3600000), positionRefreshOnly: true };
  return { data, channel, options, get edits() { return edits; } };
}
test('current-layout posts are regenerated once when lineup assignments change, without waiting for a layout bump', async () => {
  const h = harness();
  assert.equal(await backfillAnalysis(h.channel, 'bot', [], h.data, () => {}, h.options), 1);
  assert.equal(h.edits, 1);
  assert.equal(await backfillAnalysis(h.channel, 'bot', [], h.data, () => {}, h.options), 0);
  assert.equal(h.edits, 1);
  h.options.resolveLineup = async m => { m.lineupSource = 'final'; m.own.players[0].lineupPosition = 'TW'; m.own.players[1].lineupPosition = 'ZIV'; return m; };
  assert.equal(await backfillAnalysis(h.channel, 'bot', [], h.data, () => {}, h.options), 1);
  assert.equal(h.edits, 2);
});
test('a temporary missing lineup does not erase existing positions and failed edits stay retryable', async () => {
  const h = harness();
  h.options.resolveLineup = async m => m;
  assert.equal(await backfillAnalysis(h.channel, 'bot', [], h.data, () => {}, h.options), 0);
  assert.equal(h.edits, 0);
  h.options.resolveLineup = async m => { m.lineupSource = 'final'; m.own.players[0].lineupPosition = 'TW'; return m; };
  const fetchMessage = h.channel.messages.fetch;
  h.channel.messages.fetch = async () => { throw Error('Discord unavailable'); };
  assert.equal(await backfillAnalysis(h.channel, 'bot', [], h.data, () => {}, h.options), 0);
  h.channel.messages.fetch = fetchMessage;
  assert.equal(await backfillAnalysis(h.channel, 'bot', [], h.data, () => {}, h.options), 1);
});
test('outside posting hours, linked-position refresh does not read channels, fetch EA or edit posts', async () => {
  const h = harness();
  const enrich = Object.assign(async () => { throw Error('Must not enrich outside the window'); }, {
    resolveLineup: async () => { throw Error('Must not resolve outside the window'); },
  });
  const service = createService({ user: { id: 'bot' } }, { enrichMatch: enrich, load: () => { throw Error('Must not read the store'); },
    getChannel: async () => { throw Error('Must not read Discord'); },
    fetchMatches: async () => { throw Error('Must not fetch EA'); }, repairMatches: [], previewRequest: null });
  for (const timestamp of ['2026-12-29T04:50:00Z', '2026-12-29T10:00:00Z', '2026-12-29T18:59:00Z']) {
    assert.equal(await service.tick(new Date(timestamp)), undefined);
  }
  assert.equal(h.edits, 0);
});
