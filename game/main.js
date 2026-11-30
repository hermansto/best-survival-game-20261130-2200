// Ember Hollow — a small 2D survival game. Plain canvas JavaScript, no
// libraries, no network: everything the game shows is drawn in code here.
"use strict";

// ---------------------------------------------------------------- utilities
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function dist(ax, ay, bx, by) { const dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }
function lerp(a, b, t) { return a + (b - a) * t; }

// ------------------------------------------------------------------ constants
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const VIEW_W = 1280, VIEW_H = 720;
const WORLD_W = 2200, WORLD_H = 1500;
const DAY_LEN = 150;               // seconds per full day/night cycle
const GATHER_RANGE = 90;
const PLAYER_SPEED = 235;

const COSTS = {
  campfire: { wood: 5, stone: 3 },
  shelter: { wood: 8, stone: 4 },
  wall: { wood: 4 },
  torch: { wood: 2, berry: 1 },
};
const BUILD_NAMES = {
  campfire: "Campfire", shelter: "Shelter", wall: "Log wall", torch: "Torch",
};

// --------------------------------------------------------------------- state
const rng = mulberry32(20261130);
let trees = [], rocks = [], bushes = [], buildings = [], wolves = [];
let decor = [];
let player, cam, keys, mouse;
let timeOfDay, day, elapsed, spawnTimer, hurtFlash;
let started, over, stats, toastTimer;

function newPlayer() {
  return {
    x: WORLD_W / 2, y: WORLD_H / 2, r: 16,
    hp: 100, hunger: 100, facing: 1, moving: false,
    inv: { wood: 0, stone: 0, berry: 0, torch: 0 },
    torchEquipped: false, swing: 0, gatherCd: 0, eatCd: 0,
    moveTarget: null, bob: 0,
  };
}

function scatter(count, minR, maker) {
  const out = [];
  let guard = 0;
  while (out.length < count && guard++ < count * 40) {
    const x = 80 + rng() * (WORLD_W - 160);
    const y = 80 + rng() * (WORLD_H - 160);
    if (dist(x, y, WORLD_W / 2, WORLD_H / 2) < minR) continue;
    if (out.some((o) => dist(o.x, o.y, x, y) < 70)) continue;
    out.push(maker(x, y));
  }
  return out;
}

function buildWorld() {
  trees = scatter(30, 160, (x, y) => ({ x, y, hits: 0, maxHits: 3, sway: rng() * 6.28 }));
  rocks = scatter(16, 160, (x, y) => ({ x, y, hits: 0, maxHits: 3, size: 18 + rng() * 14 }));
  bushes = scatter(12, 180, (x, y) => ({ x, y, berries: 3, regrow: 0 }));
  buildings = [];
  wolves = [];
  decor = [];
  for (let i = 0; i < 260; i++) {
    decor.push({
      x: rng() * WORLD_W, y: rng() * WORLD_H,
      kind: rng() < 0.6 ? "tuft" : rng() < 0.5 ? "flower" : "pebble",
      s: 2 + rng() * 3,
    });
  }
}

function resetGame() {
  player = newPlayer();
  cam = { x: player.x - VIEW_W / 2, y: player.y - VIEW_H / 2 };
  keys = {};
  mouse = { x: 0, y: 0, down: false };
  timeOfDay = 0.08;      // morning of day 1
  day = 1; elapsed = 0; spawnTimer = 4; hurtFlash = 0;
  started = false; over = false;
  stats = { wood: 0, stone: 0, berries: 0, wolvesDrivenOff: 0, built: 0 };
  toastTimer = 0;
  buildWorld();
  document.getElementById("game-over").hidden = true;
  document.getElementById("start-screen").hidden = false;
  updateHud();
}

// --------------------------------------------------------------------- audio
let audioCtx = null;
function ensureAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch (e) { audioCtx = null; }
}
function blip(freq, dur, type, vol, slideTo) {
  if (!audioCtx) return;
  try {
    const t0 = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol || 0.12, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain); gain.connect(audioCtx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  } catch (e) { /* audio is best-effort */ }
}
function soundPickup() { blip(880, 0.09, "sine", 0.12, 1320); }
function soundChop() { blip(190, 0.08, "square", 0.08, 120); }
function soundBuild() { blip(330, 0.12, "triangle", 0.14); blip(495, 0.16, "triangle", 0.1); }
function soundEat() { blip(520, 0.1, "sine", 0.12, 700); }
function soundHurt() { blip(160, 0.25, "sawtooth", 0.14, 70); }
function soundGrowl() { blip(85, 0.7, "sawtooth", 0.1, 55); }
function soundSwing() { blip(300, 0.12, "sine", 0.08, 90); }
function soundWolfFlee() { blip(420, 0.3, "sawtooth", 0.08, 900); }

// ------------------------------------------------------------------ messages
let toastEl = document.getElementById("toast");
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.style.opacity = "1";
  toastTimer = 2.2;
}

// ------------------------------------------------------------------ gathering
function nearestResource(x, y, range) {
  let best = null, bestD = range;
  for (const t of trees) { const d = dist(x, y, t.x, t.y); if (d < bestD) { bestD = d; best = { kind: "tree", e: t }; } }
  for (const r of rocks) { const d = dist(x, y, r.x, r.y); if (d < bestD) { bestD = d; best = { kind: "rock", e: r }; } }
  for (const b of bushes) { const d = dist(x, y, b.x, b.y); if (d < bestD && b.berries > 0) { bestD = d; best = { kind: "bush", e: b }; } }
  return best;
}

function gather() {
  if (!started || over || player.gatherCd > 0) return;
  const hit = nearestResource(player.x, player.y, GATHER_RANGE);
  if (!hit) { toast("Nothing to gather here — walk up to a tree, rock or bush."); return; }
  player.gatherCd = 0.35;
  soundChop();
  if (hit.kind === "tree") {
    hit.e.hits++;
    player.inv.wood++; stats.wood++;
    toast("+1 Wood  🪵  (" + player.inv.wood + ")");
    if (hit.e.hits >= hit.e.maxHits) { trees.splice(trees.indexOf(hit.e), 1); toast("Tree felled! +1 Wood"); }
  } else if (hit.kind === "rock") {
    hit.e.hits++;
    player.inv.stone++; stats.stone++;
    toast("+1 Stone  🪨  (" + player.inv.stone + ")");
    if (hit.e.hits >= hit.e.maxHits) { rocks.splice(rocks.indexOf(hit.e), 1); toast("Rock mined out! +1 Stone"); }
  } else {
    hit.e.berries--;
    player.inv.berry++; stats.berries++;
    soundPickup();
    toast("+1 Berries  🫐  (" + player.inv.berry + ") — press Q to eat");
  }
  updateHud();
}

function eatBerry() {
  if (!started || over || player.eatCd > 0) return;
  if (player.inv.berry <= 0) { toast("No berries — pick some from a bush first."); return; }
  if (player.hunger >= 100) { toast("Already full."); return; }
  player.eatCd = 0.5;
  player.inv.berry--;
  player.hunger = clamp(player.hunger + 28, 0, 100);
  player.hp = clamp(player.hp + 4, 0, 100);
  soundEat();
  toast("Ate berries  +28 hunger");
  updateHud();
}

// ------------------------------------------------------------------- building
function canAfford(kind) {
  const c = COSTS[kind];
  return Object.keys(c).every((k) => (player.inv[k] || 0) >= c[k]);
}
function payCost(kind) {
  const c = COSTS[kind];
  for (const k of Object.keys(c)) player.inv[k] -= c[k];
}
function build(kind) {
  if (!started || over) return;
  if (!canAfford(kind)) {
    const c = COSTS[kind];
    toast("Not enough for " + BUILD_NAMES[kind] + " — need " +
      Object.keys(c).map((k) => c[k] + " " + k).join(", "));
    return;
  }
  payCost(kind);
  const px = player.x + player.facing * 74;
  const py = player.y + 30;
  if (kind === "torch") {
    player.inv.torch++;
    player.torchEquipped = true;
    toast("Torch crafted and lit — wolves keep their distance now.");
  } else {
    buildings.push({
      kind, x: clamp(px, 60, WORLD_W - 60), y: clamp(py, 60, WORLD_H - 60),
      lit: kind === "campfire", flame: rng() * 6.28,
    });
    stats.built++;
    toast(BUILD_NAMES[kind] + " built!");
  }
  soundBuild();
  updateHud();
}

// --------------------------------------------------------------------- wolves
function isNight() { return timeOfDay >= 0.65 && timeOfDay < 0.95; }
function spawnWolf() {
  const a = rng() * Math.PI * 2;
  const d = 520 + rng() * 180;
  const x = clamp(player.x + Math.cos(a) * d, 60, WORLD_W - 60);
  const y = clamp(player.y + Math.sin(a) * d, 60, WORLD_H - 60);
  wolves.push({ x, y, hp: 2, flee: 0, attackCd: 0, growled: false });
  soundGrowl();
  toast("🐺 A wolf is prowling nearby…");
}
function nearestCampfire(x, y) {
  let best = null, bestD = 1e9;
  for (const b of buildings) {
    if (b.kind !== "campfire") continue;
    const d = dist(x, y, b.x, b.y);
    if (d < bestD) { bestD = d; best = b; }
  }
  return { b: best, d: bestD };
}
function swingTorch() {
  if (!started || over) return;
  if (player.swing > 0) return;
  player.swing = 0.35;
  soundSwing();
  let droveOff = false;
  for (const w of wolves) {
    if (dist(player.x, player.y, w.x, w.y) < 130) {
      w.flee = 3.5;
      w.x += (w.x - player.x) * 0.6;
      w.y += (w.y - player.y) * 0.6;
      droveOff = true;
    }
  }
  if (droveOff) { stats.wolvesDrivenOff++; soundWolfFlee(); toast("Wolf driven off! 🐺💨"); }
}
function updateWolves(dt) {
  const cap = Math.min(1 + day, 4);
  if (isNight() && wolves.length < cap) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) { spawnWolf(); spawnTimer = 6 + rng() * 4; }
  }
  for (let i = wolves.length - 1; i >= 0; i--) {
    const w = wolves[i];
    w.attackCd -= dt;
    const d = dist(w.x, w.y, player.x, player.y);
    const nearFire = nearestCampfire(w.x, w.y).d < 130;
    if (w.flee > 0) {
      w.flee -= dt;
      const a = Math.atan2(w.y - player.y, w.x - player.x);
      w.x += Math.cos(a) * 190 * dt;
      w.y += Math.sin(a) * 190 * dt;
      if (d > 620 || !isNight()) { wolves.splice(i, 1); continue; }
    } else if (player.torchEquipped && d < 170) {
      const a = Math.atan2(w.y - player.y, w.x - player.x);
      w.x += Math.cos(a) * 110 * dt;
      w.y += Math.sin(a) * 110 * dt;
    } else if (nearFire) {
      const a = Math.atan2(w.y - player.y, w.x - player.x);
      w.x += Math.cos(a) * 60 * dt;
      w.y += Math.sin(a) * 60 * dt;
    } else {
      const a = Math.atan2(player.y - w.y, player.x - w.x);
      const speed = 118 + day * 7;
      w.x += Math.cos(a) * speed * dt;
      w.y += Math.sin(a) * speed * dt;
    }
    w.x = clamp(w.x, 40, WORLD_W - 40);
    w.y = clamp(w.y, 40, WORLD_H - 40);
    if (d < 34 && w.attackCd <= 0 && w.flee <= 0) {
      w.attackCd = 1.2;
      player.hp -= 8;
      hurtFlash = 0.4;
      soundHurt();
      toast("🐺 The wolf bites you! -8 health");
      const a = Math.atan2(player.y - w.y, player.x - w.x);
      player.x = clamp(player.x + Math.cos(a) * 26, 30, WORLD_W - 30);
      player.y = clamp(player.y + Math.sin(a) * 26, 30, WORLD_H - 30);
      updateHud();
    }
  }
  if (!isNight() && wolves.length) wolves.length = 0;
}

// -------------------------------------------------------------------- update
function daylight(t) {
  // 1 = full day, 0 = deep night.
  if (t < 0.05) return lerp(0.25, 1, t / 0.05);
  if (t < 0.55) return 1;
  if (t < 0.65) return lerp(1, 0, (t - 0.55) / 0.1);
  if (t < 0.95) return 0;
  return lerp(0, 0.25, (t - 0.95) / 0.05);
}
function phaseName(t) {
  if (t < 0.05) return "🌅 Dawn";
  if (t < 0.30) return "☀ Morning";
  if (t < 0.55) return "☀ Afternoon";
  if (t < 0.65) return "🌇 Dusk";
  if (t < 0.95) return "🌙 Night";
  return "🌅 Dawn";
}

function update(dt) {
  if (!started || over) return;
  elapsed += dt;
  timeOfDay += dt / DAY_LEN;
  if (timeOfDay >= 1) {
    timeOfDay -= 1;
    day++;
    toast("☀ Day " + day + " — you survived the night!");
  }
  player.gatherCd -= dt;
  player.eatCd -= dt;
  player.swing -= dt;
  hurtFlash = Math.max(0, hurtFlash - dt);
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toastEl.style.opacity = "0";
  }

  // movement: keyboard, or walk toward a mouse click target
  let mx = 0, my = 0;
  if (keys["KeyW"] || keys["ArrowUp"]) my -= 1;
  if (keys["KeyS"] || keys["ArrowDown"]) my += 1;
  if (keys["KeyA"] || keys["ArrowLeft"]) mx -= 1;
  if (keys["KeyD"] || keys["ArrowRight"]) mx += 1;
  if (mx || my) player.moveTarget = null;
  else if (player.moveTarget) {
    const d = dist(player.x, player.y, player.moveTarget.x, player.moveTarget.y);
    if (d < 8) player.moveTarget = null;
    else { mx = (player.moveTarget.x - player.x) / d; my = (player.moveTarget.y - player.y) / d; }
  }
  if (mx || my) {
    const len = Math.hypot(mx, my);
    player.x = clamp(player.x + (mx / len) * PLAYER_SPEED * dt, 30, WORLD_W - 30);
    player.y = clamp(player.y + (my / len) * PLAYER_SPEED * dt, 30, WORLD_H - 30);
    player.facing = mx !== 0 ? Math.sign(mx) : player.facing;
    player.moving = true;
    player.bob += dt * 11;
  } else player.moving = false;

  // soft push-out from trees and rocks
  for (const t of trees) pushOut(t.x, t.y, 22);
  for (const r of rocks) pushOut(r.x, r.y, r.size * 0.9);
  for (const b of buildings) if (b.kind === "shelter") pushOut(b.x, b.y, 46);

  // hunger drains; starving hurts; fire and shelter heal
  const nearShelter = buildings.some((b) => b.kind === "shelter" && dist(player.x, player.y, b.x, b.y) < 150);
  const nearFire = nearestCampfire(player.x, player.y).d < 150;
  const drain = nearShelter && isNight() ? 0.5 : 1;
  player.hunger = clamp(player.hunger - (100 / 240) * drain * dt, 0, 100);
  if (player.hunger <= 0) player.hp -= 2 * dt;
  else if (nearFire) player.hp = clamp(player.hp + 1.4 * dt, 0, 100);
  else if (nearShelter) player.hp = clamp(player.hp + 0.8 * dt, 0, 100);

  // berry bushes regrow
  for (const b of bushes) {
    if (b.berries < 3) { b.regrow += dt; if (b.regrow > 20) { b.regrow = 0; b.berries++; } }
  }

  updateWolves(dt);

  if (player.hp <= 0) {
    player.hp = 0;
    gameOver();
  }

  // camera follows the player
  cam.x = clamp(player.x - VIEW_W / 2, 0, WORLD_W - VIEW_W);
  cam.y = clamp(player.y - VIEW_H / 2, 0, WORLD_H - VIEW_H);
  updateHud();
}
function pushOut(x, y, r) {
  const d = dist(player.x, player.y, x, y);
  const min = r + player.r;
  if (d > 0 && d < min) {
    const a = Math.atan2(player.y - y, player.x - x);
    player.x = x + Math.cos(a) * min;
    player.y = y + Math.sin(a) * min;
  }
}

function gameOver() {
  over = true;
  const n = day;
  document.getElementById("over-text").textContent =
    "You survived " + n + (n === 1 ? " day" : " days") + " in Ember Hollow. " +
    "Wood " + stats.wood + " · stone " + stats.stone + " · berries " + stats.berries +
    " · wolves driven off " + stats.wolvesDrivenOff + " · built " + stats.built + ".";
  document.getElementById("game-over").hidden = false;
  blip(220, 0.8, "sawtooth", 0.1, 55);
}

// --------------------------------------------------------------------- render
function drawGround() {
  ctx.fillStyle = "#40662e";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  // ashen valley edge: grey-brown band near the world border
  const edge = 130;
  ctx.fillStyle = "rgba(112, 104, 88, 0.55)";
  if (cam.x < edge) ctx.fillRect(0, 0, edge - cam.x, VIEW_H);
  if (cam.y < edge) ctx.fillRect(0, 0, VIEW_W, edge - cam.y);
  if (cam.x + VIEW_W > WORLD_W - edge) ctx.fillRect(WORLD_W - edge - cam.x, 0, VIEW_W, VIEW_H);
  if (cam.y + VIEW_H > WORLD_H - edge) ctx.fillRect(0, WORLD_H - edge - cam.y, VIEW_W, VIEW_H);
  // dirt clearing at the hollow's heart
  ctx.fillStyle = "rgba(122, 94, 58, 0.5)";
  ctx.beginPath();
  ctx.ellipse(WORLD_W / 2 - cam.x, WORLD_H / 2 - cam.y, 190, 130, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const d of decor) {
    const x = d.x - cam.x, y = d.y - cam.y;
    if (x < -10 || y < -10 || x > VIEW_W + 10 || y > VIEW_H + 10) continue;
    if (d.kind === "tuft") {
      ctx.strokeStyle = "#2c4a1e"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y - 7);
      ctx.moveTo(x + 2, y); ctx.lineTo(x + 3, y - 8); ctx.stroke();
    } else if (d.kind === "flower") {
      ctx.fillStyle = "#e8d44d";
      ctx.beginPath(); ctx.arc(x, y, d.s, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = "#7d7a6a";
      ctx.beginPath(); ctx.arc(x, y, d.s, 0, Math.PI * 2); ctx.fill();
    }
  }
}
function drawTree(t) {
  const x = t.x - cam.x, y = t.y - cam.y;
  const sway = Math.sin(elapsed * 1.2 + t.sway) * 2;
  ctx.fillStyle = "#5a3d22";
  ctx.fillRect(x - 4, y - 6, 8, 26);
  ctx.fillStyle = "#1f4d24";
  for (let i = 0; i < 3; i++) {
    const w = 34 - i * 9, yy = y - 8 - i * 18;
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + sway * (i + 1) * 0.3, yy);
    ctx.lineTo(x + sway * (i + 1) * 0.3, yy - 26);
    ctx.lineTo(x + w / 2 + sway * (i + 1) * 0.3, yy);
    ctx.closePath(); ctx.fill();
  }
  if (t.hits > 0) { ctx.fillStyle = "#ffd24d"; ctx.font = "bold 13px sans-serif"; const left = t.maxHits - t.hits; ctx.fillText(left + (left === 1 ? " chop left" : " chops left"), x + 16, y - 30); }
}
function drawRock(r) {
  const x = r.x - cam.x, y = r.y - cam.y;
  ctx.fillStyle = "#8a8d90";
  ctx.beginPath();
  ctx.moveTo(x - r.size, y + r.size * 0.5);
  ctx.lineTo(x - r.size * 0.5, y - r.size * 0.7);
  ctx.lineTo(x + r.size * 0.6, y - r.size * 0.5);
  ctx.lineTo(x + r.size, y + r.size * 0.4);
  ctx.lineTo(x, y + r.size * 0.6);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  ctx.beginPath();
  ctx.moveTo(x - r.size * 0.5, y - r.size * 0.7);
  ctx.lineTo(x + r.size * 0.2, y - r.size * 0.6);
  ctx.lineTo(x - r.size * 0.1, y - r.size * 0.1);
  ctx.closePath(); ctx.fill();
}
function drawBush(b) {
  const x = b.x - cam.x, y = b.y - cam.y;
  ctx.fillStyle = "#27632b";
  ctx.beginPath(); ctx.arc(x - 10, y, 14, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + 10, y, 14, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y - 9, 15, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e33f4e";
  for (let i = 0; i < b.berries; i++) {
    const a = -0.6 + i * 0.6;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * 10, y - 4 + Math.sin(a) * 8, 3.5, 0, Math.PI * 2); ctx.fill();
  }
}
function drawCampfire(b) {
  const x = b.x - cam.x, y = b.y - cam.y;
  ctx.fillStyle = "#777";
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * 24, y + Math.sin(a) * 15, 6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = "#6b4423"; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x - 12, y + 6); ctx.lineTo(x + 12, y - 4); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 12, y - 4); ctx.lineTo(x + 12, y + 6); ctx.stroke();
  const fl = 1 + Math.sin(elapsed * 9 + b.flame) * 0.18;
  ctx.fillStyle = "#ff7b1c";
  ctx.beginPath();
  ctx.moveTo(x, y - 34 * fl);
  ctx.quadraticCurveTo(x + 13, y - 8, x, y + 2);
  ctx.quadraticCurveTo(x - 13, y - 8, x, y - 34 * fl);
  ctx.fill();
  ctx.fillStyle = "#ffd24d";
  ctx.beginPath();
  ctx.moveTo(x, y - 20 * fl);
  ctx.quadraticCurveTo(x + 7, y - 4, x, y + 2);
  ctx.quadraticCurveTo(x - 7, y - 4, x, y - 20 * fl);
  ctx.fill();
}
function drawShelter(b) {
  const x = b.x - cam.x, y = b.y - cam.y;
  ctx.fillStyle = "#6b4423";
  ctx.fillRect(x - 42, y - 8, 84, 10);
  ctx.fillStyle = "#8a5a2e";
  ctx.beginPath();
  ctx.moveTo(x - 46, y - 6); ctx.lineTo(x, y - 62); ctx.lineTo(x + 46, y - 6);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#5a3d22";
  ctx.beginPath();
  ctx.moveTo(x - 38, y - 6); ctx.lineTo(x, y - 52); ctx.lineTo(x + 38, y - 6);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#1a1208";
  ctx.fillRect(x - 11, y - 22, 22, 22);
  ctx.fillStyle = "#ffb347";
  ctx.font = "16px sans-serif"; ctx.fillText("🏕", x - 8, y - 44);
}
function drawWall(b) {
  const x = b.x - cam.x, y = b.y - cam.y;
  ctx.fillStyle = "#6b4423";
  ctx.fillRect(x - 34, y - 16, 8, 34);
  ctx.fillRect(x + 26, y - 16, 8, 34);
  ctx.fillStyle = "#8a5a2e";
  ctx.fillRect(x - 36, y - 14, 72, 8);
  ctx.fillRect(x - 36, y - 2, 72, 8);
  ctx.fillRect(x - 36, y + 10, 72, 8);
}
function drawWolf(w) {
  const x = w.x - cam.x, y = w.y - cam.y;
  const dir = w.x < player.x ? 1 : -1;
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.beginPath(); ctx.ellipse(x, y + 12, 24, 7, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#6f7377"; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x - dir * 22, y - 2); ctx.lineTo(x - dir * 34, y - 10); ctx.stroke();
  ctx.fillStyle = "#7d8186";
  ctx.beginPath(); ctx.ellipse(x, y, 26, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + dir * 22, y - 8, 11, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + dir * 16, y - 16); ctx.lineTo(x + dir * 20, y - 26); ctx.lineTo(x + dir * 26, y - 16);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x + dir * 26, y - 15); ctx.lineTo(x + dir * 31, y - 24); ctx.lineTo(x + dir * 34, y - 14);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#ff3b30";
  ctx.beginPath(); ctx.arc(x + dir * 26, y - 10, 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#5c6065"; ctx.lineWidth = 4;
  const step = Math.sin(elapsed * 10 + w.x) * 4;
  ctx.beginPath(); ctx.moveTo(x - 12, y + 8); ctx.lineTo(x - 12 + step, y + 16); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 12, y + 8); ctx.lineTo(x + 12 - step, y + 16); ctx.stroke();
}
function drawPlayer() {
  const x = player.x - cam.x, y = player.y - cam.y;
  const bob = player.moving ? Math.sin(player.bob) * 2 : 0;
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath(); ctx.ellipse(x, y + 16, 15, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#2e6b4f";
  ctx.beginPath();
  ctx.moveTo(x - 13, y + 14);
  ctx.quadraticCurveTo(x - 15, y - 8 + bob, x, y - 12 + bob);
  ctx.quadraticCurveTo(x + 15, y - 8 + bob, x + 13, y + 14);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#f0c8a0";
  ctx.beginPath(); ctx.arc(x, y - 14 + bob, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#2e6b4f";
  ctx.beginPath(); ctx.arc(x, y - 16 + bob, 10, Math.PI, 0); ctx.fill();
  ctx.fillStyle = "#20242a";
  ctx.fillRect(x - 4, y - 15 + bob, 2.4, 2.4);
  ctx.fillRect(x + 2, y - 15 + bob, 2.4, 2.4);
  if (player.torchEquipped) {
    const tx = x + player.facing * 18, ty = y + 2 + bob;
    ctx.strokeStyle = "#6b4423"; ctx.lineWidth = 4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x + player.facing * 10, y + 8); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.fillStyle = "#ff9a1f";
    ctx.beginPath(); ctx.arc(tx, ty - 6, 5 + Math.sin(elapsed * 11) * 1.2, 0, Math.PI * 2); ctx.fill();
  }
  if (player.swing > 0) {
    ctx.strokeStyle = "rgba(255, 210, 77, 0.9)";
    ctx.lineWidth = 5; ctx.lineCap = "round";
    const a0 = -0.6 - (0.35 - player.swing) * 6;
    ctx.beginPath();
    ctx.arc(x, y, 46, a0, a0 + 1.8);
    ctx.stroke();
  }
}
function drawLighting() {
  const light = daylight(timeOfDay);
  if (light > 0.97) return;
  const dark = document.createElement("canvas");
  dark.width = VIEW_W; dark.height = VIEW_H;
  const dctx = dark.getContext("2d");
  const alpha = lerp(0.86, 0, light);
  dctx.fillStyle = "rgba(8, 12, 34, " + alpha.toFixed(3) + ")";
  dctx.fillRect(0, 0, VIEW_W, VIEW_H);
  dctx.globalCompositeOperation = "destination-out";
  function hole(wx, wy, r, strength) {
    const g = dctx.createRadialGradient(wx - cam.x, wy - cam.y, 8, wx - cam.x, wy - cam.y, r);
    g.addColorStop(0, "rgba(0,0,0," + strength + ")");
    g.addColorStop(1, "rgba(0,0,0,0)");
    dctx.fillStyle = g;
    dctx.beginPath(); dctx.arc(wx - cam.x, wy - cam.y, r, 0, Math.PI * 2); dctx.fill();
  }
  hole(player.x, player.y, player.torchEquipped ? 210 : 130, 0.95);
  for (const b of buildings) {
    if (b.kind === "campfire") hole(b.x, b.y, 230, 0.97);
    if (b.kind === "shelter") hole(b.x, b.y, 120, 0.8);
  }
  ctx.drawImage(dark, 0, 0);
  // warm tint inside the firelight at night
  if (light < 0.5) {
    ctx.fillStyle = "rgba(255, 140, 40, " + (0.05 * (1 - light)).toFixed(3) + ")";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}
function drawGatherPrompt() {
  const hit = nearestResource(player.x, player.y, GATHER_RANGE);
  if (!hit || over) return;
  const label = hit.kind === "tree" ? "Chop tree [E]" : hit.kind === "rock" ? "Mine stone [E]" : "Pick berries [E]";
  const x = hit.e.x - cam.x, y = hit.e.y - cam.y - 52;
  ctx.font = "bold 14px sans-serif";
  const w = ctx.measureText(label).width + 16;
  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 16, w, 22, 6); ctx.fill();
  ctx.fillStyle = "#ffe9a8";
  ctx.fillText(label, x - w / 2 + 8, y);
}
function render() {
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  drawGround();
  for (const b of bushes) drawBush(b);
  for (const t of trees) drawTree(t);
  for (const r of rocks) drawRock(r);
  for (const b of buildings) {
    if (b.kind === "campfire") drawCampfire(b);
    else if (b.kind === "shelter") drawShelter(b);
    else drawWall(b);
  }
  for (const w of wolves) drawWolf(w);
  if (started) drawPlayer();
  drawGatherPrompt();
  drawLighting();
  if (hurtFlash > 0) {
    ctx.fillStyle = "rgba(200, 30, 20, " + (hurtFlash * 0.5).toFixed(3) + ")";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}

// ------------------------------------------------------------------------ HUD
const hpFill = document.getElementById("hp-fill");
const hungerFill = document.getElementById("hunger-fill");
const hpNum = document.getElementById("hp-num");
const hungerNum = document.getElementById("hunger-num");
const dayLabel = document.getElementById("day-label");
const timeLabel = document.getElementById("time-label");
const invEl = document.getElementById("inventory");

function updateHud() {
  hpFill.style.width = player.hp + "%";
  hungerFill.style.width = player.hunger + "%";
  hpNum.textContent = Math.round(player.hp);
  hungerNum.textContent = Math.round(player.hunger);
  dayLabel.textContent = "Day " + day;
  timeLabel.textContent = phaseName(timeOfDay);
  invEl.innerHTML =
    slot("🪵", "Wood", player.inv.wood, "") +
    slot("🪨", "Stone", player.inv.stone, "") +
    slot("🫐", "Berries", player.inv.berry, "Q eat") +
    slot("🕯", "Torch", player.inv.torch, player.torchEquipped ? "equipped" : "");
  document.querySelectorAll("#build-menu button").forEach((btn) => {
    btn.classList.toggle("cant", !canAfford(btn.dataset.build));
  });
}
function slot(icon, name, n, key) {
  return '<div class="slot">' + icon + " <b>" + n + "</b> " + name +
    (key ? '<span class="key">' + key + "</span>" : "") + "</div>";
}

// -------------------------------------------------------------------- scenes
// ?scene=day|gather|night|shelter|over stages a deterministic moment of the
// game for screenshots. The game itself plays normally without the parameter.
function applyScene(name) {
  started = true;
  document.getElementById("start-screen").hidden = true;
  if (name === "gather") {
    timeOfDay = 0.38;
    player.inv.wood = 14; player.inv.stone = 7; player.inv.berry = 5;
    buildings.push({ kind: "campfire", x: player.x + 96, y: player.y + 44, lit: true, flame: 1 });
    const near = trees.slice().sort((a, b) => dist(a.x, a.y, player.x, player.y) - dist(b.x, b.y, player.x, player.y))[0];
    if (near) { near.hits = 2; near.x = player.x - 70; near.y = player.y - 20; }
    player.x = clamp(player.x, 60, WORLD_W - 60);
    toast("+1 Wood  🪵  (14)");
  } else if (name === "night") {
    timeOfDay = 0.80;
    player.inv.wood = 9; player.inv.stone = 5; player.inv.berry = 3; player.inv.torch = 1;
    player.torchEquipped = true;
    buildings.push({ kind: "campfire", x: player.x + 110, y: player.y + 50, lit: true, flame: 2 });
    const angles = [0.4, 2.4, 4.4];
    for (const a of angles) {
      wolves.push({
        x: clamp(player.x + Math.cos(a) * 300, 60, WORLD_W - 60),
        y: clamp(player.y + Math.sin(a) * 260, 60, WORLD_H - 60),
        hp: 2, flee: 0, attackCd: 0, growled: true,
      });
    }
    toast("🐺 Wolves prowl the hollow…");
  } else if (name === "shelter") {
    timeOfDay = 0.58;
    player.inv.wood = 6; player.inv.stone = 2; player.inv.berry = 4;
    buildings.push({ kind: "campfire", x: player.x + 100, y: player.y + 46, lit: true, flame: 0.5 });
    buildings.push({ kind: "shelter", x: player.x - 120, y: player.y - 40, lit: false, flame: 0 });
    buildings.push({ kind: "wall", x: player.x + 40, y: player.y + 120, lit: false, flame: 0 });
    toast("Shelter built!");
  } else if (name === "over") {
    timeOfDay = 0.80;
    day = 3;
    player.hp = 0;
    stats.wood = 41; stats.stone = 19; stats.berries = 12; stats.wolvesDrivenOff = 5; stats.built = 4;
    buildings.push({ kind: "campfire", x: player.x + 100, y: player.y + 46, lit: true, flame: 0.5 });
    gameOver();
  }
  cam.x = clamp(player.x - VIEW_W / 2, 0, WORLD_W - VIEW_W);
  cam.y = clamp(player.y - VIEW_H / 2, 0, WORLD_H - VIEW_H);
  updateHud();
}

// --------------------------------------------------------------------- input
document.addEventListener("keydown", (e) => {
  if (e.code === "KeyR" && over) { resetGame(); startGame(); return; }
  keys[e.code] = true;
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  if (!started || over) return;
  if (e.code === "KeyE") gather();
  if (e.code === "KeyQ") eatBerry();
  if (e.code === "Space") swingTorch();
  if (e.code === "Digit1") build("campfire");
  if (e.code === "Digit2") build("shelter");
  if (e.code === "Digit3") build("wall");
  if (e.code === "Digit4") build("torch");
});
document.addEventListener("keyup", (e) => { keys[e.code] = false; });

canvas.addEventListener("click", (e) => {
  ensureAudio();
  if (!started || over) return;
  const rect = canvas.getBoundingClientRect();
  const sx = (e.clientX - rect.left) * (VIEW_W / rect.width);
  const sy = (e.clientY - rect.top) * (VIEW_H / rect.height);
  const wx = sx + cam.x, wy = sy + cam.y;
  const wolf = wolves.find((w) => dist(wx, wy, w.x, w.y) < 60);
  if (wolf && dist(player.x, player.y, wolf.x, wolf.y) < 160) { swingTorch(); return; }
  const hit = nearestResource(wx, wy, 70);
  if (hit && dist(player.x, player.y, hit.e.x, hit.e.y) < GATHER_RANGE + 30) { gather(); return; }
  player.moveTarget = { x: wx, y: wy };
});
document.querySelectorAll("#build-menu button").forEach((btn) => {
  btn.addEventListener("click", () => { ensureAudio(); build(btn.dataset.build); });
});
function startGame() {
  ensureAudio();
  started = true;
  document.getElementById("start-screen").hidden = true;
}
document.getElementById("start-btn").addEventListener("click", startGame);
document.getElementById("restart-btn").addEventListener("click", () => { resetGame(); startGame(); });

// ---------------------------------------------------------------------- loop
let lastTs = 0;
function frame(ts) {
  const dt = Math.min((ts - lastTs) / 1000 || 0, 0.05);
  lastTs = ts;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------- boot
resetGame();
const scene = new URLSearchParams(location.search).get("scene");
if (scene) applyScene(scene);
requestAnimationFrame(frame);
