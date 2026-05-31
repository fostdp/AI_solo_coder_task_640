/* =====================================================================
 *  汽车尾气催化转化器（TWC）模拟器 - 统一框架版本
 *  ---------------------------------------------------------------------
 *  使用 catalyst-framework.js 提供的 CatalyticConverter 类
 *  包含：反应动力学 + 氧存储 + 传质 + 水汽竞争吸附 + 起燃温度记忆
 *  ===================================================================== */

'use strict';

/* global CatalystFramework, Chart */

const { CatalyticConverter } = CatalystFramework;

const SIM = {
  afr: 14.7,
  temp: 400,
  flow: 100,
  rpm: 2000,
  load: 50,
  humidity: 0.03,
  showDiagnostics: false,
};

const catalyst = new CatalyticConverter({
  kinetics: {},
  osc: { capacity: 600, degradationRate: 0.008 },
  massTransfer: {},
  water: { humidity: SIM.humidity },
  lightoff: { convThreshold: 0.5, historyWindow: 600 },
});

/* ----------------- UI 绑定 ----------------- */
const ui = {
  afr: document.getElementById('afr'),
  afrVal: document.getElementById('afr-val'),
  temp: document.getElementById('temp'),
  tempVal: document.getElementById('temp-val'),
  flow: document.getElementById('flow'),
  flowVal: document.getElementById('flow-val'),
  rpm: document.getElementById('rpm'),
  rpmVal: document.getElementById('rpm-val'),
  load: document.getElementById('load'),
  loadVal: document.getElementById('load-val'),
  humidity: document.getElementById('humidity'),
  humidityVal: document.getElementById('humidity-val'),
  coConv: document.getElementById('co-conv'),
  hcConv: document.getElementById('hc-conv'),
  noxConv: document.getElementById('nox-conv'),
  osc: document.getElementById('osc'),
  lightoff: document.getElementById('lightoff'),
  lightoffTime: document.getElementById('lightoff-time'),
  coIn: document.getElementById('co-in'),
  hcIn: document.getElementById('hc-in'),
  noxIn: document.getElementById('nox-in'),
  o2In: document.getElementById('o2-in'),
  coOut: document.getElementById('co-out'),
  hcOut: document.getElementById('hc-out'),
  noxOut: document.getElementById('nox-out'),
  o2Out: document.getElementById('o2-out'),
  waterCoverage: document.getElementById('water-coverage'),
  waterInhibition: document.getElementById('water-inhibition'),
  snapBody: document.getElementById('snap-body'),
  statusDot: document.getElementById('status-dot'),
  statusText: document.getElementById('status-text'),
  agingCurrent: document.getElementById('aging-current'),
  agingRemaining: document.getElementById('aging-remaining'),
  agingReplace: document.getElementById('aging-replace'),
  agingFill: document.getElementById('aging-fill'),
  agingAlert: document.getElementById('aging-alert'),
};

function bindSlider(el, label, key, fmt = v => v, onChange = null) {
  el.addEventListener('input', () => {
    SIM[key] = parseFloat(el.value);
    label.textContent = fmt(SIM[key]);
    if (onChange) onChange(SIM[key]);
    saveParams();
  });
}

function fmtAFR(v) { return v.toFixed(2); }
function fmtInt(v) { return Math.round(v).toString(); }
function fmtPct(v) { return (v * 100).toFixed(1) + '%'; }

bindSlider(ui.afr, ui.afrVal, 'afr', fmtAFR);
bindSlider(ui.temp, ui.tempVal, 'temp', fmtInt);
bindSlider(ui.flow, ui.flowVal, 'flow', fmtInt);
bindSlider(ui.rpm, ui.rpmVal, 'rpm', fmtInt);
bindSlider(ui.load, ui.loadVal, 'load', fmtInt);
if (ui.humidity) {
  bindSlider(ui.humidity, ui.humidityVal, 'humidity', fmtPct, (v) => {
    catalyst.setHumidity(v);
  });
}

document.getElementById('btn-preset-stoich')?.addEventListener('click', () => {
  ui.afr.value = 14.7; ui.afr.dispatchEvent(new Event('input'));
});
document.getElementById('btn-preset-rich')?.addEventListener('click', () => {
  ui.afr.value = 12.8; ui.afr.dispatchEvent(new Event('input'));
});
document.getElementById('btn-preset-lean')?.addEventListener('click', () => {
  ui.afr.value = 16.5; ui.afr.dispatchEvent(new Event('input'));
});
document.getElementById('btn-snapshot')?.addEventListener('click', saveSnapshot);
document.getElementById('btn-clear')?.addEventListener('click', clearSnapshots);
document.getElementById('btn-reset')?.addEventListener('click', () => {
  catalyst.reset();
});

async function saveParams() {
  try {
    await fetch('/api/parameters', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        air_fuel_ratio: SIM.afr,
        temperature: SIM.temp,
        flow_rate: SIM.flow,
        rpm: SIM.rpm,
        load: SIM.load,
        humidity: SIM.humidity,
      }),
    });
  } catch (e) { /* ignore */ }
}

let lastState = null;

async function saveSnapshot() {
  if (!lastState) return;
  const { inlet, outlet, conversion, osc, lightoff, water } = lastState;
  const mem = catalyst.lightoffMemory;

  const curves = {
    co: mem.convHistory.slice(-120).map(h => h.co * 100),
    hc: mem.convHistory.slice(-120).map(h => h.hc * 100),
    nox: mem.convHistory.slice(-120).map(h => h.nox * 100),
    temp: mem.tempHistory.slice(-120).map(h => h.T),
    time: mem.convHistory.slice(-120).map(h => h.t),
  };

  try {
    await fetch('/api/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        air_fuel_ratio: SIM.afr,
        temperature: SIM.temp,
        flow_rate: SIM.flow,
        co_in: inlet.co, hc_in: inlet.hc, nox_in: inlet.nox, o2_in: inlet.o2,
        co_out: outlet.co, hc_out: outlet.hc, nox_out: outlet.nox, o2_out: outlet.o2,
        co_conversion: conversion.co * 100,
        hc_conversion: conversion.hc * 100,
        nox_conversion: conversion.nox * 100,
        o2_storage: osc.fill * 100,
        o2_storage_capacity: osc.capacity,
        lightoff_time: lightoff.lightoffTime,
        lightoff_temp: lightoff.lightoffTemp,
        is_lightoff: lightoff.lightoffDetected,
        osc_degradation: osc.degradation * 100,
        humidity: SIM.humidity * 100,
        water_coverage: water.siteCoverage * 100,
        water_inhibition: water.inhibitionFactor,
        curves,
      }),
    });
    loadSnapshots();
  } catch (e) { console.error(e); }
}

async function clearSnapshots() {
  try {
    await fetch('/api/snapshots', { method: 'DELETE' });
    loadSnapshots();
  } catch (e) { console.error(e); }
}

async function loadSnapshots() {
  try {
    const res = await fetch('/api/snapshots?limit=50');
    const data = await res.json();
    if (!data.length) {
      ui.snapBody.innerHTML = '<tr><td colspan="11" class="empty">暂无快照</td></tr>';
      return;
    }
    ui.snapBody.innerHTML = data.map((s, i) => {
      const t = new Date(s.timestamp);
      return `<tr>
        <td>${s.id}</td>
        <td>${t.toLocaleTimeString()}</td>
        <td>${s.air_fuel_ratio.toFixed(2)}</td>
        <td>${s.temperature.toFixed(0)}</td>
        <td>${s.co_conversion.toFixed(1)}</td>
        <td>${s.hc_conversion.toFixed(1)}</td>
        <td>${s.nox_conversion.toFixed(1)}</td>
        <td>${s.o2_storage.toFixed(1)}</td>
        <td>${s.is_lightoff ? '✔' : '—'}</td>
        <td>${s.lightoff_time?.toFixed(1) || '—'}</td>
      </tr>`;
    }).join('');
  } catch (e) { console.error(e); }
}

/* ----------------- Canvas 动画 ----------------- */
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
let particles = [];

function resizeCanvas() {
  const rect = cv.getBoundingClientRect();
  cv.width = rect.width;
  cv.height = rect.height;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

class Particle {
  constructor(kind) {
    this.kind = kind;
    this.x = -20;
    this.y = 80 + Math.random() * 280;
    this.vx = 1.2 + Math.random() * 0.8;
    this.vy = (Math.random() - 0.5) * 0.3;
    this.life = 1;
    this.size = 3 + Math.random() * 2;
    this.inCatalyst = false;
  }
  update(catBox, conv) {
    this.x += this.vx;
    this.y += this.vy;
    if (this.x > catBox.x && this.x < catBox.x + catBox.w) {
      if (!this.inCatalyst) this.inCatalyst = true;
      this.vy += (Math.random() - 0.5) * 0.06;
      this.vx *= 0.98;
      if ((this.kind === 'co' || this.kind === 'hc' || this.kind === 'nox') && Math.random() < conv[this.kind] * 0.15) {
        this.kind = 'out';
      }
    } else {
      this.vx = Math.max(this.vx, 0.6);
    }
    if (this.x > cv.width + 20) this.life = 0;
  }
  draw() {
    const colors = {
      co: '#ff6b6b', hc: '#6bb6ff', nox: '#c86bff',
      o2: '#6bffb6', out: '#888',
    };
    ctx.fillStyle = colors[this.kind] || '#888';
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
    ctx.fill();
  }
}

function spawnParticles(conv, countPerFrame = 3) {
  for (let i = 0; i < countPerFrame; i++) {
    const r = Math.random();
    let kind;
    if (r < 0.35) kind = 'co';
    else if (r < 0.65) kind = 'hc';
    else if (r < 0.85) kind = 'nox';
    else kind = 'o2';
    particles.push(new Particle(kind));
  }
}

function drawCatalyst(oscFill, temp, waterCoverage) {
  const cx = cv.width / 2;
  const cy = cv.height / 2;
  const w = Math.min(cv.width * 0.35, 380);
  const h = Math.min(cv.height * 0.55, 300);
  const x = cx - w / 2;
  const y = cy - h / 2;

  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, '#2a3a5a');
  grad.addColorStop(0.5, '#3a4a7a');
  grad.addColorStop(1, '#2a3a5a');
  ctx.fillStyle = grad;
  roundRect(x, y, w, h, 12);
  ctx.fill();

  ctx.strokeStyle = '#5a78b0';
  ctx.lineWidth = 2;
  roundRect(x, y, w, h, 12);
  ctx.stroke();

  const cellSize = 16;
  const pad = 10;
  const cols = Math.floor((w - pad * 2) / cellSize);
  const rows = Math.floor((h - pad * 2) / cellSize);
  const heatColor = tempColor(temp);
  ctx.fillStyle = heatColor + '22';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = x + pad + c * cellSize + 2;
      const py = y + pad + r * cellSize + 2;
      ctx.fillRect(px, py, cellSize - 4, cellSize - 4);
    }
  }

  const oscX = x + pad;
  const oscY = y + h - 16;
  const oscW = w - pad * 2;
  const oscH = 8;
  ctx.fillStyle = '#0e1629';
  ctx.fillRect(oscX, oscY, oscW, oscH);
  const oscGrad = ctx.createLinearGradient(oscX, oscY, oscX + oscW * oscFill, oscY);
  oscGrad.addColorStop(0, '#ffd966');
  oscGrad.addColorStop(1, '#ffb347');
  ctx.fillStyle = oscGrad;
  ctx.fillRect(oscX, oscY, oscW * oscFill, oscH);
  ctx.strokeStyle = '#666';
  ctx.strokeRect(oscX, oscY, oscW, oscH);

  ctx.fillStyle = '#c8d2e8';
  ctx.font = '11px sans-serif';
  ctx.fillText('OSC', oscX, oscY - 2);

  if (waterCoverage > 0.1) {
    const wx = x + pad;
    const wy = y + h - 28;
    ctx.fillStyle = '#0e1629';
    ctx.fillRect(wx, wy, oscW, 6);
    ctx.fillStyle = `rgba(100, 180, 255, ${waterCoverage * 0.8})`;
    ctx.fillRect(wx, wy, oscW * waterCoverage, 6);
    ctx.strokeStyle = '#666';
    ctx.strokeRect(wx, wy, oscW, 6);
    ctx.fillStyle = '#6bafff';
    ctx.fillText('H₂O', wx + 28, wy - 2);
  }

  return { x, y, w, h };
}

function tempColor(Tc) {
  if (Tc < 150) return '#3b4f80';
  if (Tc < 300) return '#c44';
  if (Tc < 500) return '#f60';
  if (Tc < 700) return '#f90';
  return '#ff0';
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawPipes(catBox) {
  ctx.strokeStyle = '#456';
  ctx.lineWidth = 20;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, catBox.y + catBox.h / 2);
  ctx.lineTo(catBox.x, catBox.y + catBox.h / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(catBox.x + catBox.w, catBox.y + catBox.h / 2);
  ctx.lineTo(cv.width, catBox.y + catBox.h / 2);
  ctx.stroke();
}

function drawLabels(in_, out, conv, temp, state) {
  ctx.fillStyle = '#7fa0e0';
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText('进气', 20, 40);
  ctx.fillText('排气', cv.width - 60, 40);

  ctx.font = '11px monospace';
  ctx.fillStyle = '#ffb3b3';
  ctx.fillText(`CO  ${in_.co.toFixed(2)}% → ${out.co.toFixed(2)}%  (${(conv.co*100).toFixed(1)}%)`, 20, 60);
  ctx.fillStyle = '#b3d9ff';
  ctx.fillText(`HC  ${in_.hc.toFixed(0)} → ${out.hc.toFixed(0)} ppm  (${(conv.hc*100).toFixed(1)}%)`, 20, 75);
  ctx.fillStyle = '#e4b3ff';
  ctx.fillText(`NOx ${in_.nox.toFixed(0)} → ${out.nox.toFixed(0)} ppm  (${(conv.nox*100).toFixed(1)}%)`, 20, 90);
  ctx.fillStyle = '#b3ffd9';
  ctx.fillText(`O₂  ${in_.o2.toFixed(2)}% → ${out.o2.toFixed(2)}%`, 20, 105);

  ctx.fillStyle = tempColor(temp);
  ctx.fillText(`T = ${temp.toFixed(0)} °C`, cv.width - 110, 60);
  ctx.fillStyle = '#ffd966';
  ctx.fillText(`λ = ${(SIM.afr / 14.7).toFixed(3)}`, cv.width - 110, 75);
  if (state.osc.degradation > 0.02) {
    ctx.fillStyle = '#ff8';
    ctx.fillText(`老化 ${(state.osc.degradation*100).toFixed(1)}%`, cv.width - 130, 90);
  }

  const mem = catalyst.lightoffMemory;
  if (mem.convHistory.length > 2) {
    const temps = mem.tempHistory.slice(-80);
    const convs = mem.convHistory.slice(-80);
    drawMiniChart(temps, convs, 20, cv.height - 80, 300, 40, '#ff6b6b', 'CO');
    drawMiniChart(temps, convs, 330, cv.height - 80, 300, 40, '#6bb6ff', 'HC');
    drawMiniChart(temps, convs, 640, cv.height - 80, 300, 40, '#c86bff', 'NOx');
  }
}

function drawMiniChart(temps, convs, x, y, w, h, color, label) {
  ctx.strokeStyle = '#2b3a60';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
  if (!temps.length) return;

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const n = temps.length;
  for (let i = 0; i < n; i++) {
    const px = x + (i / Math.max(1, n - 1)) * w;
    const c = label === 'CO' ? convs[i].co : (label === 'HC' ? convs[i].hc : convs[i].nox);
    const py = y + h - c * h;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = '10px sans-serif';
  ctx.fillText(label, x + 4, y - 2);
}

let lastFrame = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  const state = catalyst.step({
    afr: SIM.afr,
    temperature: SIM.temp,
    flowRate: SIM.flow,
    rpm: SIM.rpm,
    load: SIM.load,
  }, dt);
  lastState = state;

  ctx.clearRect(0, 0, cv.width, cv.height);

  const catBox = drawCatalyst(state.osc.fill, SIM.temp, state.water.siteCoverage);
  drawPipes(catBox);

  spawnParticles(state.conversion, Math.max(1, Math.floor(SIM.flow / 50)));
  const convMap = { co: state.conversion.co, hc: state.conversion.hc, nox: state.conversion.nox, o2: 0.5 };
  particles = particles.filter(p => p.life > 0);
  for (const p of particles) { p.update(catBox, convMap); p.draw(); }
  if (particles.length > 400) particles.splice(0, particles.length - 400);

  drawLabels(state.inlet, state.outlet, state.conversion, SIM.temp, state);
  updateUI(state);
  requestAnimationFrame(loop);
}

function updateUI(state) {
  ui.coConv.textContent = (state.conversion.co * 100).toFixed(1) + '%';
  ui.hcConv.textContent = (state.conversion.hc * 100).toFixed(1) + '%';
  ui.noxConv.textContent = (state.conversion.nox * 100).toFixed(1) + '%';
  ui.osc.textContent = (state.osc.fill * 100).toFixed(1) + '%';
  ui.lightoff.textContent = state.lightoff.lightoffDetected ? '已起燃' : (SIM.temp < 250 ? '冷启动' : '预热中');
  ui.lightoffTime.textContent = state.lightoff.lightoffDetected ? state.lightoff.lightoffTime.toFixed(1) + 's' : '—';
  ui.coIn.textContent = state.inlet.co.toFixed(2);
  ui.hcIn.textContent = state.inlet.hc.toFixed(0);
  ui.noxIn.textContent = state.inlet.nox.toFixed(0);
  ui.o2In.textContent = state.inlet.o2.toFixed(2);
  ui.coOut.textContent = state.outlet.co.toFixed(3);
  ui.hcOut.textContent = state.outlet.hc.toFixed(0);
  ui.noxOut.textContent = state.outlet.nox.toFixed(0);
  ui.o2Out.textContent = state.outlet.o2.toFixed(2);

  if (ui.waterCoverage) {
    ui.waterCoverage.textContent = (state.water.siteCoverage * 100).toFixed(1) + '%';
    ui.waterInhibition.textContent = (state.water.inhibitionFactor * 100).toFixed(1) + '%';
  }
}

async function boot() {
  try {
    const p = await fetch('/api/parameters').then(r => r.json());
    if (p) {
      SIM.afr = p.air_fuel_ratio;
      SIM.temp = p.temperature;
      SIM.flow = p.flow_rate;
      SIM.rpm = p.rpm;
      SIM.load = p.load;
      ui.afr.value = SIM.afr; ui.afrVal.textContent = SIM.afr.toFixed(2);
      ui.temp.value = SIM.temp; ui.tempVal.textContent = SIM.temp.toFixed(0);
      ui.flow.value = SIM.flow; ui.flowVal.textContent = SIM.flow.toFixed(0);
      ui.rpm.value = SIM.rpm; ui.rpmVal.textContent = SIM.rpm.toFixed(0);
      ui.load.value = SIM.load; ui.loadVal.textContent = SIM.load.toFixed(0);
    }
  } catch (e) { /* use defaults */ }
  loadSnapshots();
  initCharts();
  initHeatmap();
  requestAnimationFrame((t) => { lastFrame = t; loop(t); });
}

/* ----------------- Chart.js 图表 ----------------- */
let lightoffChart, afrChart;
const afrHistory = [];
const timeHistory = [];

function initCharts() {
  const chartDefaults = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: { color: '#c8d2e8', font: { size: 10 } }
      }
    },
    scales: {
      x: {
        ticks: { color: '#7fa0e0', font: { size: 9 } },
        grid: { color: 'rgba(127, 160, 224, 0.1)' }
      },
      y: {
        ticks: { color: '#7fa0e0', font: { size: 9 } },
        grid: { color: 'rgba(127, 160, 224, 0.1)' }
      }
    }
  };

  const lightoffCtx = document.getElementById('lightoffChart')?.getContext('2d');
  if (lightoffCtx) {
    lightoffChart = new Chart(lightoffCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: 'CO', data: [], borderColor: '#ff6b6b', backgroundColor: 'rgba(255,107,107,0.1)', fill: true, tension: 0.3, pointRadius: 0 },
          { label: 'HC', data: [], borderColor: '#6bb6ff', backgroundColor: 'rgba(107,182,255,0.1)', fill: true, tension: 0.3, pointRadius: 0 },
          { label: 'NOx', data: [], borderColor: '#c86bff', backgroundColor: 'rgba(200,107,255,0.1)', fill: true, tension: 0.3, pointRadius: 0 },
        ]
      },
      options: {
        ...chartDefaults,
        scales: {
          ...chartDefaults.scales,
          x: { ...chartDefaults.scales.x, title: { display: true, text: '温度 (°C)', color: '#7fa0e0' } },
          y: { ...chartDefaults.scales.y, min: 0, max: 100, title: { display: true, text: '转化率 (%)', color: '#7fa0e0' } }
        }
      }
    });
  }

  const afrCtx = document.getElementById('afrChart')?.getContext('2d');
  if (afrCtx) {
    afrChart = new Chart(afrCtx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: '空燃比', data: [], borderColor: '#ffd966', backgroundColor: 'rgba(255,217,102,0.1)', fill: true, tension: 0.2, pointRadius: 0 },
          { label: '化学计量', data: [], borderColor: '#4ade80', borderDash: [5, 5], pointRadius: 0, fill: false },
        ]
      },
      options: {
        ...chartDefaults,
        scales: {
          ...chartDefaults.scales,
          x: { ...chartDefaults.scales.x, title: { display: true, text: '时间 (s)', color: '#7fa0e0' } },
          y: { ...chartDefaults.scales.y, min: 11, max: 19, title: { display: true, text: '空燃比 A/F', color: '#7fa0e0' } }
        }
      }
    });
  }
}

function updateCharts(state) {
  const mem = catalyst.lightoffMemory;

  if (lightoffChart && mem.tempHistory.length > 5) {
    const tempData = mem.tempHistory.slice(-100);
    const convData = mem.convHistory.slice(-100);

    const sorted = tempData.map((h, i) => ({ T: h.T, co: convData[i].co, hc: convData[i].hc, nox: convData[i].nox }))
      .sort((a, b) => a.T - b.T)
      .filter((v, i, arr) => i === 0 || v.T - arr[i - 1].T > 2);

    lightoffChart.data.labels = sorted.map(v => v.T.toFixed(0));
    lightoffChart.data.datasets[0].data = sorted.map(v => v.co * 100);
    lightoffChart.data.datasets[1].data = sorted.map(v => v.hc * 100);
    lightoffChart.data.datasets[2].data = sorted.map(v => v.nox * 100);
    lightoffChart.update('none');
  }

  if (afrChart) {
    const now = state.elapsedTime;
    afrHistory.push(SIM.afr);
    timeHistory.push(now);

    const maxPoints = 300;
    if (afrHistory.length > maxPoints) {
      afrHistory.splice(0, afrHistory.length - maxPoints);
      timeHistory.splice(0, timeHistory.length - maxPoints);
    }

    afrChart.data.labels = timeHistory.map(t => (t - timeHistory[0]).toFixed(0));
    afrChart.data.datasets[0].data = afrHistory;
    afrChart.data.datasets[1].data = new Array(afrHistory.length).fill(14.7);
    afrChart.update('none');
  }
}

/* ----------------- 排气热力图 ----------------- */
let heatmapCtx, heatmapData = [];

function initHeatmap() {
  const cv = document.getElementById('heatmap');
  if (!cv) return;
  heatmapCtx = cv.getContext('2d');
  for (let i = 0; i < 40; i++) {
    heatmapData.push(new Array(20).fill(0));
  }
}

function updateHeatmap(state) {
  if (!heatmapCtx) return;

  const cv = heatmapCtx.canvas;
  const w = cv.width, h = cv.height;

  for (let row = 0; row < heatmapData.length; row++) {
    for (let col = 0; col < heatmapData[row].length; col++) {
      heatmapData[row][col] *= 0.92;
    }
  }

  const coVal = state.inlet.co / 3.0;
  const hcVal = state.inlet.hc / 2000;
  const noxVal = state.inlet.nox / 3000;
  const intensity = Math.min(1, (coVal + hcVal + noxVal) / 3);

  const centerRow = Math.floor(heatmapData.length / 2);
  for (let row = Math.max(0, centerRow - 3); row < Math.min(heatmapData.length, centerRow + 4); row++) {
    const dist = Math.abs(row - centerRow);
    const rowIntensity = intensity * (1 - dist * 0.15);
    for (let col = 0; col < 5; col++) {
      const idx = heatmapData[row].length - 1 - col;
      if (idx >= 0) {
        heatmapData[row][idx] = Math.min(1, heatmapData[row][idx] + rowIntensity * 0.3 * (1 - col * 0.15));
      }
    }
  }

  heatmapCtx.fillStyle = '#0a1122';
  heatmapCtx.fillRect(0, 0, w, h);

  const cellW = w / heatmapData[0].length;
  const cellH = h / heatmapData.length;

  for (let row = 0; row < heatmapData.length; row++) {
    for (let col = 0; col < heatmapData[row].length; col++) {
      const v = heatmapData[row][col];
      if (v > 0.02) {
        heatmapCtx.fillStyle = heatColor(v, SIM.temp);
        heatmapCtx.fillRect(col * cellW, row * cellH, cellW + 1, cellH + 1);
      }
    }
  }

  heatmapCtx.strokeStyle = 'rgba(127, 160, 224, 0.3)';
  heatmapCtx.lineWidth = 1;
  heatmapCtx.strokeRect(0, 0, w, h);

  heatmapCtx.fillStyle = '#7fa0e0';
  heatmapCtx.font = '10px sans-serif';
  heatmapCtx.fillText('← 入口', w - 60, 12);
  heatmapCtx.fillText('出口 →', 5, 12);
}

function heatColor(intensity, temp) {
  const t = Math.max(0, Math.min(1, intensity));
  const tempFactor = Math.max(0, Math.min(1, (temp - 100) / 600));

  let r, g, b;
  if (t < 0.25) {
    const f = t / 0.25;
    r = 30 + f * 50;
    g = 60 + f * 80;
    b = 180 + f * 50;
  } else if (t < 0.5) {
    const f = (t - 0.25) / 0.25;
    r = 80 + f * 120;
    g = 140 - f * 40;
    b = 230 - f * 80;
  } else if (t < 0.75) {
    const f = (t - 0.5) / 0.25;
    r = 200 + f * 35;
    g = 100 - f * 40;
    b = 150 - f * 80;
  } else {
    const f = (t - 0.75) / 0.25;
    r = 235 + f * 20;
    g = 60 - f * 40;
    b = 70 - f * 50;
  }

  const tempBoost = tempFactor * 0.3;
  r = Math.min(255, r * (1 + tempBoost));
  g = Math.min(255, g * (1 + tempBoost * 0.5));

  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${0.3 + t * 0.5})`;
}

/* ----------------- 老化预测 ----------------- */
let agingUpdateTimer = 0;

async function updateAgingPrediction(state) {
  agingUpdateTimer++;
  if (agingUpdateTimer < 60) return;
  agingUpdateTimer = 0;

  try {
    const res = await fetch(`/api/aging/prediction?degradation=${state.osc.degradation * 100}&avgTemp=${SIM.temp}&afrFluct=${Math.abs(SIM.afr - 14.7)}`);
    const data = await res.json();

    if (ui.agingCurrent) ui.agingCurrent.textContent = data.currentDegradation.toFixed(1) + '%';
    if (ui.agingRemaining) {
      if (data.remainingLifeDays > 365) {
        ui.agingRemaining.textContent = (data.remainingLifeDays / 365).toFixed(1) + ' 年';
      } else {
        ui.agingRemaining.textContent = Math.round(data.remainingLifeDays) + ' 天';
      }
    }
    if (ui.agingReplace) ui.agingReplace.textContent = data.predictedReplaceDate;
    if (ui.agingFill) ui.agingFill.style.width = Math.min(100, data.currentDegradation) + '%';
    if (ui.agingAlert) {
      ui.agingAlert.textContent = data.alertMessage;
      ui.agingAlert.className = 'aging-alert ' + (data.status === 'danger' ? 'danger' : data.status === 'warning' ? 'warning' : '');
    }
  } catch (e) { /* ignore */ }
}

/* ----------------- 扩展 updateUI ----------------- */
const originalUpdateUI = updateUI;
function updateUI(state) {
  originalUpdateUI(state);
  updateCharts(state);
  updateHeatmap(state);
  updateAgingPrediction(state);
}

boot();
