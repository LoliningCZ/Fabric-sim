export function setupSettings(state) {
  const $ = id => document.getElementById(id);
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const theme = value => { document.documentElement.dataset.theme = value; $('theme').value = value; };

  let saved = 'light';
  try { saved = localStorage.getItem('theme') || saved; } catch {}
  theme(saved);
  $('quality').value = state.quality;

  $('theme').onchange = e => { theme(e.target.value); save('theme', e.target.value); };
  $('quality').onchange = e => {
    state.history.run(() => {
      state.quality = Number(e.target.value);
      state.reset();
    });
    state.changed();
    save('quality', state.quality);
  };
  $('gear').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });
  $('c').addEventListener('pointerdown', () => { $('settings').hidden = true; });

  // Show a button's name after hovering or holding it for a moment
  const tip = $('tip');
  let timer;
  const hide = () => { clearTimeout(timer); tip.hidden = true; };
  for (const button of document.querySelectorAll('.round')) {
    const wait = () => {
      hide();
      timer = setTimeout(() => {
        const box = button.getBoundingClientRect();
        tip.textContent = button.dataset.name;
        // buttons on the right show their name on the left, those at the bottom above
        const middle = box.top + box.height / 2;
        const side = box.right > innerWidth - 70 && (button.closest('nav') || middle < innerHeight / 2 && innerHeight > innerWidth);
        const low = !side && middle > innerHeight / 2;
        tip.classList.toggle('left', Boolean(side));
        tip.style.left = (side ? box.left - 8 : Math.max(40, Math.min(box.left + box.width / 2, innerWidth - 40))) + 'px';
        tip.style.top = (side ? middle : low ? box.top - 34 : box.bottom + 8) + 'px';
        tip.hidden = false;
      }, 600);
    };
    button.addEventListener('pointerenter', wait);
    button.addEventListener('pointerdown', wait);
    for (const type of ['pointerleave', 'pointerup', 'pointercancel']) button.addEventListener(type, hide);
    button.addEventListener('contextmenu', e => e.preventDefault());
  }
}
