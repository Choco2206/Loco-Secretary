require('./devils-club').provisionOnce().catch(async error => {
  console.error('[devils-setup]', error.message, error.url || '', error.code || '');
  try { console.log('[devils-ea-search] ' + JSON.stringify(await require('./power-ranking/ea-client').searchClubs('Devils XI TC', 'common-gen5'))); }
  catch (searchError) { console.warn('[devils-ea-search]', searchError.message); }
}).then(() => {
const fs = require('fs');
const path = require('path');
const Module = require('module');

require('./self-roles-hook')();
require('./roster-hook')();
require('./power-ranking-hook')();
require('./friendly-matches-hook')();
require('./player-form-hook')();
require('./weekly-report-hook')();
require('./devils-services-hook')();

const file = path.join(__dirname, 'bootstrap.js');
let source = fs.readFileSync(file, 'utf8');

// Avoid repeated Gateway opcode 8 member-fetch requests.
source = source.replace(/\s*await guild\.members\.fetch\(\);/g, '');

source = source.replace(/Choko/g, 'Choco');

const runtimeModule = new Module(file, module);
runtimeModule.filename = file;
runtimeModule.paths = Module._nodeModulePaths(__dirname);
runtimeModule._compile(source, file);

});
