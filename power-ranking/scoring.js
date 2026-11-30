'use strict';

const MAX_POINTS_PER_MATCH = 20;
const SCORING = Object.freeze({
  goalkeeper: Object.freeze({ goal: 1.5, assist: 2, cleanSheet: 5, tackle: 0, fivePasses: 0, save: 2 }),
  defender: Object.freeze({ goal: 3, assist: 3, cleanSheet: 5, tackle: 2, fivePasses: 0.5, save: 0 }),
  midfielder: Object.freeze({ goal: 6, assist: 5, cleanSheet: 1, tackle: 1.5, fivePasses: 1, save: 0 }),
  forward: Object.freeze({ goal: 8, assist: 5, cleanSheet: 0, tackle: 0, fivePasses: 0.5, save: 0 }),
});

const POSITION_LABELS = Object.freeze({
  goalkeeper: 'Torwart',
  defender: 'Abwehr',
  midfielder: 'Mittelfeld',
  forward: 'Sturm',
});

function normalizePosition(value) {
  const key = String(value || '').trim().toLowerCase();
  if (['goalkeeper', 'gk', 'torwart'].includes(key)) return 'goalkeeper';
  if (['defender', 'defence', 'defense', 'verteidiger'].includes(key)) return 'defender';
  if (['midfielder', 'midfield', 'mittelfeldspieler'].includes(key)) return 'midfielder';
  if (['forward', 'attacker', 'striker', 'stürmer'].includes(key)) return 'forward';
  return null;
}

function scorePerformance(row) {
  const position = normalizePosition(row?.position);
  const scoring = SCORING[position];
  if (!scoring) return 0;

  const passesBlocks = Math.floor(Math.max(0, Number(row.passesMade) || 0) / 5);
  const points =
    (Number(row.goals) || 0) * scoring.goal
    + (Number(row.assists) || 0) * scoring.assist
    + (Number(row.cleanSheets) || 0) * scoring.cleanSheet
    + (Number(row.tacklesMade) || 0) * scoring.tackle
    + passesBlocks * scoring.fivePasses
    + (Number(row.saves) || 0) * scoring.save;

  return Math.min(points, MAX_POINTS_PER_MATCH);
}

module.exports = { MAX_POINTS_PER_MATCH, POSITION_LABELS, SCORING, normalizePosition, scorePerformance };
