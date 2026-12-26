// Color wheel: angle = hue, distance from center = saturation
export function setupWheel(wheel, dot, light, state) {
  let hue = 214, sat = 0.62;

  const apply = () => {
    const v = light.value / 100;
    const channel = n => {
      const k = (n + hue / 60) % 6;
      const c = v - v * sat * Math.max(0, Math.min(k, 4 - k, 1));
      return Math.round(c * 255).toString(16).padStart(2, '0');
    };
    state.color = '#' + channel(5) + channel(3) + channel(1);
    const a = hue * Math.PI / 180;
    dot.style.left = 50 + Math.sin(a) * sat * 50 + '%';
    dot.style.top = 50 - Math.cos(a) * sat * 50 + '%';
  };

  const pick = e => {
    const box = wheel.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    hue = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
    sat = Math.min(1, Math.hypot(x, y) / (box.width / 2));
    apply();
  };

  wheel.onpointerdown = e => { wheel.setPointerCapture(e.pointerId); pick(e); };
  wheel.onpointermove = e => { if (wheel.hasPointerCapture(e.pointerId)) pick(e); };
  light.oninput = apply;
  apply();
}
