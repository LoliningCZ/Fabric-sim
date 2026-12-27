import './style.css';
import { emptyCloth, step, softenTears } from './cloth.js';
import { loadBody } from './body.js';
import { createView } from './render.js';
import { setupControls } from './controls.js';
import { setupSettings } from './settings.js';
import { createHistory, pack, unpack } from './history.js';

const $ = id => document.getElementById(id);
const canvas = $('c');
const view = createView(canvas);
const state = {
  quality: 34,
  cloth: null,    // all fabric; each piece keeps its own color and settings
  body: null,     // the mannequin, once she has loaded
  gravity: true,
  tool: 'hand',
  topOnly: true,  // scissors: spare the layers underneath
  pinTop: true,   // pins: take only the front layer
  loosePins: false, // merged pins move with the fabric instead of staying in the air
  paused: false,
  selected: null, // the fabric whose settings are open
  sewing: null,    // the edges chosen with the needle: { parts, loops, flip }
  cutTarget: null, // the only fabric the scissors cut; without one, the first they touch
  reset() { this.cloth = emptyCloth(this.quality); },
};

try { state.quality = Number(localStorage.getItem('quality')) || 34; } catch {}
state.reset();
state.history = createHistory(
  () => pack(state.cloth),
  saved => {
    state.cloth = unpack(saved, emptyCloth);
    state.quality = state.cloth.N;
    state.changed();
  },
  (canUndo, canRedo) => { $('undo').disabled = !canUndo; $('redo').disabled = !canRedo; });
setupControls(canvas, view, state);
setupSettings(state);
addEventListener('resize', view.resize);
view.resize();

loadBody().then(body => { state.body = body; view.addBody(body); })
  .catch(error => {
    console.error(error);
    $('problem').hidden = false;
  });

// Fixed 60 steps per second, so 120 Hz phones don't run twice as fast
let last = performance.now(), owed = 0;
function frame(now) {
  owed = Math.min(owed + now - last, 34);
  last = now;
  const start = performance.now();
  while (owed >= 1000 / 60) {
    if (!state.paused) step(state.cloth, state);
    owed -= 1000 / 60;
    if (performance.now() - start > 12) { owed = 0; break; } // slow device: stay responsive
  }
  for (const j of [...state.cloth.joints, ...state.cloth.seams]) if (j.failed) {
    j.failed = false;
    state.say('Something is in the way. Bring the layers closer first.');
  }
  if (state.cloth.softening) softenTears(state.cloth, state.body); // round off fresh tears
  view.draw(state.cloth, state);
}

// One bad frame must never stop the world. First let go of whatever is going on; if errors
// keep coming, go back one step.
let bad = 0;
function loop(now) {
  requestAnimationFrame(loop);
  try {
    frame(now);
    bad = Math.max(0, bad - 0.02);
  } catch (error) {
    console.error(error);
    bad++;
    try {
      state.letGo();
      if (bad > 3) {
        bad = 0;
        state.history.undo();
        state.say('Something went wrong, so I went back one step.');
      }
    } catch (again) { console.error(again); }
  }
}
requestAnimationFrame(loop);
