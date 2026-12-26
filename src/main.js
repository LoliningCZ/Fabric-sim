import './style.css';
import { createCloth, step, softenTears } from './cloth.js';
import { createView } from './render.js';
import { setupControls } from './controls.js';
import { setupSettings } from './settings.js';

const canvas = document.getElementById('c');
const view = createView(canvas);
const state = {
  quality: 48,
  cloth: null,
  gravity: true,
  tool: 'hand',
  paused: false,
  selected: false,
  color: '#4a7fc4',
  elasticity: 0.3,
  stiffness: 0.2,
  transparency: 0,
  gloss: 0.2,
  tearing: 0.5,
  reset() { this.cloth = createCloth(this.quality); },
};

try { state.quality = Number(localStorage.getItem('quality')) || 48; } catch {}
state.reset();
setupControls(canvas, view, state);
setupSettings(state);
addEventListener('resize', view.resize);
view.resize();

// Fixed 60 steps per second, so 120 Hz phones don't run twice as fast
let last = performance.now(), owed = 0;
function loop(now) {
  owed = Math.min(owed + now - last, 34);
  last = now;
  while (owed >= 1000 / 60) { if (!state.paused) step(state.cloth, state); owed -= 1000 / 60; }
  if (state.cloth.softening) softenTears(state.cloth); // round off fresh tears
  view.draw(state.cloth, state);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
