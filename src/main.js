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
  paused: false,
  selected: null, // the fabric whose settings are open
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
function loop(now) {
  owed = Math.min(owed + now - last, 34);
  last = now;
  const start = performance.now();
  while (owed >= 1000 / 60) {
    if (!state.paused) step(state.cloth, state);
    owed -= 1000 / 60;
    if (performance.now() - start > 12) { owed = 0; break; } // slow device: stay responsive
  }
  if (state.cloth.softening) softenTears(state.cloth, state.body); // round off fresh tears
  view.draw(state.cloth, state);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
