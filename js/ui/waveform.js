// Draws each coil's AC current over one period, with a cursor at θ.

export function drawWaveform(canvas, system, thetaDeg) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const L = 34, R = 8, T = 10, B = 22, pw = w - L - R, ph = h - T - B;
  const X = th => L + (th / 360) * pw;
  const Y = v => T + ph / 2 - (v * ph) / 2.2;
  g.strokeStyle = "rgba(173,200,211,.35)"; g.lineWidth = 1;
  g.beginPath(); g.moveTo(L, Y(0)); g.lineTo(L + pw, Y(0)); g.stroke();
  g.fillStyle = "rgba(173,200,211,.9)"; g.font = "11px system-ui,sans-serif"; g.textAlign = "center";
  for (const th of [0, 90, 180, 270, 360]) {
    g.fillText(`${th}°`, X(th), h - 6);
    g.beginPath(); g.moveTo(X(th), T); g.lineTo(X(th), T + ph); g.strokeStyle = "rgba(173,200,211,.12)"; g.stroke();
  }
  g.textAlign = "right"; g.fillText("+1", L - 6, Y(1) + 4); g.fillText("0", L - 6, Y(0) + 4); g.fillText("−1", L - 6, Y(-1) + 4);
  const imax = Math.max(...system.coils.map(c => Math.abs(c.amplitudeA * c.turns))) || 1;
  const order = system.coils.map((c, k) => k).sort((a, b) => b - a);
  for (const k of order) {
    const c = system.coils[k], A = (c.amplitudeA * c.turns) / imax;
    g.strokeStyle = c.color; g.lineWidth = 2; g.beginPath();
    for (let th = 0; th <= 360; th += 3) {
      const v = A * Math.cos(((th - c.phaseDeg) * Math.PI) / 180);
      th ? g.lineTo(X(th), Y(v)) : g.moveTo(X(th), Y(v));
    }
    g.stroke();
  }
  g.strokeStyle = "#f0f8fa"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(thetaDeg), T); g.lineTo(X(thetaDeg), T + ph); g.stroke();
  for (const c of system.coils) {
    const v = ((c.amplitudeA * c.turns) / imax) * Math.cos(((thetaDeg - c.phaseDeg) * Math.PI) / 180);
    g.fillStyle = c.color; g.beginPath(); g.arc(X(thetaDeg), Y(v), 4.5, 0, 2 * Math.PI); g.fill();
    g.strokeStyle = "#101821"; g.lineWidth = 1.5; g.stroke();
  }
}
