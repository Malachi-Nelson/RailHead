// The shared pop-up sheets: rules, settings, the in-match menu, and starting a practice game.
import { h, sheet } from './ui.js';
import { settings, saveSettings, isTouch } from './platform.js';
import { unlockAudio, sfx } from './audio.js';
import { CONFIG } from '../shared/config.js';

export function openRules() {
  const touch = isTouch();
  return sheet((close) => [
    h('h2.sheet-title', 'How to play'),
    h('div.rules',
      h('h3', 'The stakes'),
      h('p', h('b', 'Railmen'), ` win by joining the eastern terminus to the Pacific terminus with an unbroken chain of their own territories, and keeping it unbroken for ${CONFIG.holdTurns} turns.`),
      h('p', h('b', 'Frontiersmen'), ` win by stopping them until the funding runs out after turn ${CONFIG.turnLimit}. Hold the forts, or cut the chain wherever it is thin.`),
      h('h3', 'A turn'),
      h('ol',
        h('li', 'Place your new men on territories you hold.'),
        h('li', 'Fight: tap one of your territories, then an enemy territory beside it. As often as you like.'),
        h('li', 'Move men once between territories joined by your own land, then end the turn.')),
      h('h3', 'Shootouts'),
      h('p', `Up to ${CONFIG.cylinder} men go in on each side, and each man carries one chambered round. Every hit drops a man. Clear the defenders and your survivors walk in. One man always stays home, and a territory holds ${CONFIG.maxGarrison} at most.`),
      h('p', 'If the defender is in the match they can stand in the street themselves. If not, their men fight on without them.'),
      h('h3', 'Forts and the States'),
      h('p', 'Four mountain territories hold a fort, and every road west crosses one. A fort’s wall stops the first hit of the first assault on it each turn.'),
      h('p', 'The States the Railmen start with cannot be attacked. The fight is for the frontier.'),
      h('h3', 'In the street'),
      touch
        ? h('p', 'Left thumb walks. Right thumb aims. The Fire button shoots. Stand still for a steadier aim, and keep something solid between you and them.')
        : h('p', 'W A S D to walk, mouse to aim, click to fire. Stand still for a steadier aim, and keep something solid between you and them.')),
    h('div.row', h('button.btn', { onclick: () => close() }, 'Close')),
  ], { wide: true });
}

export function openSettings() {
  const seg = (key, options) => h('div.seg', options.map(([value, label]) =>
    h('button' + (settings[key] === value ? '.on' : ''), {
      onclick: (e) => {
        saveSettings({ [key]: value });
        for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget);
        if (key === 'sound' && value) { unlockAudio(); sfx('turn'); }
      },
    }, label)));
  return sheet((close) => [
    h('h2.sheet-title', 'Settings'),
    h('div.field', h('label', 'Sound'), seg('sound', [[true, 'On'], [false, 'Off']])),
    h('div.field', h('label', 'When your men are attacked'), seg('defend', [[true, 'Ask me'], [false, 'Let them fight']])),
    h('div.field', h('label', 'Practice gunmen'), seg('difficulty', [['easy', 'Greenhorns'], ['normal', 'Regulars'], ['hard', 'Deadeyes']])),
    h('div.field', h('label', 'Shootout detail'), seg('quality', [['high', 'High'], ['low', 'Low']])),
    h('div.field', h('label', { for: 'sens' }, 'Aiming speed'),
      h('input', { id: 'sens', type: 'range', min: '0.4', max: '2.2', step: '0.1', value: String(settings.sensitivity), oninput: (e) => saveSettings({ sensitivity: Number(e.target.value) }) })),
    h('div.field', h('label', 'Reminders before ending a turn'), seg('hints', [[true, 'On'], [false, 'Off']])),
    h('div.row', h('button.btn', { onclick: () => close() }, 'Done')),
  ]);
}

export function openMenuSheet({ match, onResign, onLeave }) {
  const live = match.state && !match.state.winner;
  return sheet((close) => [
    h('h2.sheet-title', 'Menu'),
    h('div.list',
      h('button.list-item', { onclick: () => { close(); openRules(); } }, 'How to play'),
      h('button.list-item', { onclick: () => { close(); openSettings(); } }, 'Settings'),
      live && h('button.list-item', { onclick: () => { close(); onResign(); } }, 'Give up this match'),
      h('button.list-item', { onclick: () => { close(); onLeave(); } }, match.online || !live ? 'Back to the title' : 'Save and go back to the title')),
    h('div.row', h('button.btn.btn-plain', { onclick: () => close() }, 'Close')),
  ]);
}

// Resolves { side, difficulty } or undefined if dismissed.
export function openNewPractice() {
  let side = 'R';
  const sides = h('div.sides');
  const draw = () => {
    sides.replaceChildren(
      h('button.side.side-R' + (side === 'R' ? '.on' : ''), { onclick: () => { side = 'R'; draw(); } },
        h('div.side-name', 'Railmen'), h('div.side-text', `Lay the line coast to coast and hold it ${CONFIG.holdTurns} turns.`)),
      h('button.side.side-F' + (side === 'F' ? '.on' : ''), { onclick: () => { side = 'F'; draw(); } },
        h('div.side-name', 'Frontiersmen'), h('div.side-text', `Keep them out until the money is gone, ${CONFIG.turnLimit} turns.`)));
  };
  draw();
  const diff = h('div.seg', [['easy', 'Greenhorns'], ['normal', 'Regulars'], ['hard', 'Deadeyes']].map(([value, label]) =>
    h('button' + (settings.difficulty === value ? '.on' : ''), {
      onclick: (e) => { saveSettings({ difficulty: value }); for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget); },
    }, label)));
  return sheet((close) => [
    h('h2.sheet-title', 'Practice against the computer'),
    sides,
    h('div.field', h('label', 'Their gunmen are'), diff),
    h('div.row', h('button.btn.btn-plain', { onclick: () => close() }, 'Cancel'), h('button.btn', { onclick: () => close({ side, difficulty: settings.difficulty }) }, 'Start')),
  ]).closed;
}
