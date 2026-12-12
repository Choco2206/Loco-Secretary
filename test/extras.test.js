'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {enrichMatch,extras}=require('../friendly-matches/extras');
const {parseMatch}=require('../friendly-matches/model');
const fixture=require('./fixtures/friendly-match.json');
test('heights match only participating EA names in their own club; missing data stays unavailable',async()=>{
 const m=parseMatch(fixture);
 const p=m.own.players[0];
 await enrichMatch(m,'test',async id=>id===m.own.id?[{playerName:p.name.toUpperCase(),proHeight:'192'}]:[]);
 assert.equal(p.heightCm,192);
 assert.equal(m.own.players[1].heightCm,null);
 assert.equal(m.opponent.players[0].heightCm,null);
 const size=extras(m).at(-1).data;
 assert.match(size.description,/192 cm/);
 assert.match(size.footer.text,/nicht bestätigt/);
});
test('no negative joke from missing values or short game',()=>{
 const m=parseMatch(fixture);
 m.termination='early';
 assert.equal(extras(m).length,1);
});
