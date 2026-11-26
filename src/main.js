import { SniperGame } from './game/SniperGame.js';
import { MISSIONS } from './game/Missions.js';

const ui = {
  hud: document.getElementById('hud'),
  menu: document.getElementById('menu-overlay'),
  endModal: document.getElementById('end-overlay'),
  scopeOverlay: document.getElementById('scope-overlay'),
  hipCrosshair: document.getElementById('hip-crosshair'),
  hitmarker: document.getElementById('hitmarker'),
  damageVignette: document.getElementById('damage-vignette'),
  killFeed: document.getElementById('kill-feed'),
  killCamBanner: document.getElementById('killcam-banner'),
  centerPrompt: document.getElementById('center-prompt'),

  setPrompt(text) {
    this.centerPrompt.textContent = text;
    this.centerPrompt.classList.remove('hidden');
  },
  clearPrompt() {
    this.centerPrompt.classList.add('hidden');
  },
  showHUD(show) {
    this.hud.classList.toggle('hidden', !show);
  },
  showMenu(show, isPaused = false) {
    this.menu.classList.toggle('hidden', !show);
    document.getElementById('btn-deploy').classList.toggle('hidden', isPaused);
    document.getElementById('btn-resume').classList.toggle('hidden', !isPaused);
    document.getElementById('btn-restart').classList.toggle('hidden', !isPaused);
  },
  setScopeVisible(show) {
    this.scopeOverlay.classList.toggle('hidden', !show);
  },
  setHipCrosshairVisible(show) {
    this.hipCrosshair.classList.toggle('hidden', !show);
  },
  setDamageVignette(opacity) {
    this.damageVignette.style.opacity = String(opacity);
  },
  showHitmarker(crit) {
    this.hitmarker.classList.toggle('crit', crit);
    this.hitmarker.classList.remove('hidden');
    clearTimeout(this._hmTimer);
    this._hmTimer = setTimeout(() => this.hitmarker.classList.add('hidden'), 180);
  },
  showKillCamBanner(text) {
    document.getElementById('kc-sub').textContent = text;
    this.killCamBanner.classList.remove('hidden');
  },
  hideKillCamBanner() {
    this.killCamBanner.classList.add('hidden');
  },
  addFeedEntry(text, crit = false) {
    const el = document.createElement('div');
    el.className = `feed-entry${crit ? ' crit' : ''}`;
    el.textContent = text;
    this.killFeed.prepend(el);
    setTimeout(() => el.remove(), 4200);
  },
  updateScopeReadout({ mag, zero, dist, windSpeed, crossWind, thermal, breath, hintX, hintY }) {
    document.getElementById('scope-mag').textContent = `${mag}.0x`;
    document.getElementById('scope-zero').textContent = `ZERO ${zero}m`;
    document.getElementById('scope-mode').textContent = thermal ? 'OPTIC: FLIR' : 'OPTIC: DAY';
    document.getElementById('scope-dist').textContent = `DIST: ${dist}`;
    const dirArrow = Math.abs(crossWind) < 0.4 ? '·' : crossWind > 0 ? '→' : '←';
    document.getElementById('scope-wind').textContent = `WIND: ${windSpeed.toFixed(1)} m/s ${dirArrow}`;
    document.getElementById('scope-breath-fill').style.height = `${Math.round(breath * 100)}%`;

    const hint = document.getElementById('ballistic-hint');
    hint.setAttribute('cx', String(Math.max(150, Math.min(850, hintX))));
    hint.setAttribute('cy', String(Math.max(150, Math.min(850, hintY))));
  },
  updateHUD(data) {
    document.getElementById('hud-mission-name').textContent = data.missionCode;
    const objContainer = document.getElementById('hud-objectives');
    objContainer.innerHTML = data.objectives
      .map((o) => `<div class="obj-item ${o.done ? 'done' : ''}">• ${o.label}</div>`)
      .join('');
    document.getElementById('hud-score').textContent = data.score;
    document.getElementById('hud-longest').textContent = `${data.longestShot}m`;
    document.getElementById('hud-enemies').textContent = data.enemiesAlive;

    const alertBadge = document.getElementById('hud-alert');
    if (data.alertLevel > 0.65) {
      alertBadge.textContent = 'COMPROMISED · INCOMING FIRE';
      alertBadge.className = 'alert-badge combat';
    } else if (data.alertLevel > 0.2) {
      alertBadge.textContent = 'SUSPICIOUS · PATROLS ALERT';
      alertBadge.className = 'alert-badge suspicious';
    } else {
      alertBadge.textContent = 'UNDETECTED';
      alertBadge.className = 'alert-badge';
    }

    document.getElementById('hud-wind').textContent = `${data.windSpeed.toFixed(1)} m/s`;
    document.getElementById('wind-arrow').style.transform = `rotate(${data.windAngleDeg}deg)`;

    document.getElementById('hp-fill').style.width = `${data.hp}%`;
    document.getElementById('hp-text').textContent = Math.round(data.hp);
    document.getElementById('breath-fill').style.width = `${Math.round(data.breath * 100)}%`;
    document.getElementById('stance-text').textContent = data.crouched ? 'CROUCH' : 'STAND';

    document.getElementById('hud-weapon-name').textContent = data.weaponName;
    document.getElementById('hud-ammo-mag').textContent = data.mag;
    document.getElementById('hud-ammo-res').textContent = data.reserve;
    document.getElementById('hud-zero-pill').textContent = `ZERO ${data.zeroDist}m`;
    document.getElementById('sound-status').textContent = data.soundMuted
      ? 'AUDIO: MUTED [M]'
      : 'AUDIO: RIDGE WIND & TACTICAL AMBIENCE';
  },
  showEndModal(show, stats = null) {
    this.endModal.classList.toggle('hidden', !show);
    if (!show || !stats) return;
    document.getElementById('end-badge').textContent = stats.victory ? 'OPERATION COMPLETE' : 'SNIPER DOWN';
    document.getElementById('end-title').textContent = stats.victory ? 'COMPOUND NEUTRALIZED' : 'EXTRACTION FAILED';
    document.getElementById('end-stats').innerHTML = `
      <div class="end-stat-box"><div class="k">OPERATION</div><div class="v" style="font-size:14px">${stats.missionCode}</div></div>
      <div class="end-stat-box"><div class="k">TOTAL SCORE</div><div class="v">${stats.score}</div></div>
      <div class="end-stat-box"><div class="k">LONGEST SHOT</div><div class="v">${stats.longestShot}m</div></div>
      <div class="end-stat-box"><div class="k">ACCURACY / HEADSHOTS</div><div class="v">${stats.accuracy}% · ${stats.headshots}</div></div>
    `;
  },
};

const canvas = document.getElementById('game-canvas');
const game = new SniperGame(canvas, ui);

let selectedMission = 0;
document.querySelectorAll('.mission-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mission-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    selectedMission = Number(btn.dataset.mission);
  });
});

// Settings bindings
const bindRange = (id, labelId, suffix, onChange) => {
  const el = document.getElementById(id);
  el.addEventListener('input', () => {
    document.getElementById(labelId).textContent = `${el.value}${suffix}`;
    onChange(Number(el.value));
  });
};

bindRange('opt-sens', 'val-sens', '', (v) => (game.settings.sensitivity = v));
bindRange('opt-scope-sens', 'val-scope-sens', '', (v) => (game.settings.scopeSensitivity = v));
bindRange('opt-vol', 'val-vol', '%', (v) => game.sound.setVolume(v / 100));

document.getElementById('opt-ads-toggle').addEventListener('change', (e) => {
  game.settings.adsToggle = e.target.checked;
});
document.getElementById('opt-invert-y').addEventListener('change', (e) => {
  game.settings.invertY = e.target.checked;
});
document.getElementById('opt-killcam').addEventListener('change', (e) => {
  game.settings.killCamEnabled = e.target.checked;
});

document.getElementById('btn-deploy').addEventListener('click', () => {
  game.loadMission(selectedMission, true);
});
document.getElementById('btn-resume').addEventListener('click', () => {
  game.resumeGame();
});
document.getElementById('btn-restart').addEventListener('click', () => {
  game.loadMission(game.missionIdx, true);
});
document.getElementById('btn-replay').addEventListener('click', () => {
  game.loadMission(game.missionIdx, true);
});
document.getElementById('btn-next-mission').addEventListener('click', () => {
  const next = (game.missionIdx + 1) % MISSIONS.length;
  game.loadMission(next, true);
});

game.init();
