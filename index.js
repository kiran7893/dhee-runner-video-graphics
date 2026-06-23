// dhee-runner-video-graphics — `video.graphics`
// Assembles per-scene clips IN SCENE ORDER (mixing e.g. Ken-Burns stills and
// LTX motion clips), then burns timed on-screen graphics: an opening TITLE CARD
// (thumbnail), keyword lower-thirds (top-left), an animated event timeline, and a
// revision card — all rendered programmatically via @napi-rs/canvas (no
// image-model lettering) and composited at per-scene time windows with ffmpeg.
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { dirname, isAbsolute, resolve, relative, join } from 'node:path';
import { tmpdir } from 'node:os';

const TAG = 'video.graphics';
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v, d = '') => (typeof v === 'string' && v.length ? v : d);

let FONT = 'sans-serif';
for (const [p, fam] of [
  ['/System/Library/Fonts/Supplemental/Arial Bold.ttf', 'GfxBold'],
  ['/System/Library/Fonts/Helvetica.ttc', 'GfxBold'],
  ['/Library/Fonts/Arial.ttf', 'GfxBold'],
]) { try { if (existsSync(p) && GlobalFonts.registerFromPath(p, fam)) { FONT = fam; break; } } catch {} }

function resolveInProject(projectDir, p) {
  if (isAbsolute(p)) return p;
  const root = resolve(projectDir); const abs = resolve(root, p);
  return relative(root, abs).startsWith('..') ? null : abs;
}
function ffprobeDur(p) {
  try {
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', p], { encoding: 'utf8' }).trim();
    const d = parseFloat(out); return Number.isFinite(d) && d > 0 ? d : null;
  } catch { return null; }
}
function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2); ctx.beginPath();
  ctx.moveTo(x + rr, y); ctx.arcTo(x + w, y, x + w, y + h, rr); ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr); ctx.arcTo(x, y, x + w, y, rr); ctx.closePath();
}
function newOverlay(W, H) { const c = createCanvas(W, H); return [c, c.getContext('2d')]; }
function wrapText(ctx, text, maxW) {
  const words = String(text).split(/\s+/).filter(Boolean); const lines = []; let line = '';
  for (const w of words) { const test = line ? line + ' ' + w : w; if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test; }
  if (line) lines.push(line); return lines.length ? lines : [''];
}

// keyword lower-third — TOP-LEFT stack (kept clear of bottom captions)
function renderKeyword(W, H, text, idx, accent) {
  const [c, ctx] = newOverlay(W, H);
  const fs = Math.round(H * 0.040);
  ctx.font = `bold ${fs}px ${FONT}`;
  const padX = Math.round(fs * 0.7), padY = Math.round(fs * 0.45);
  const tw = ctx.measureText(text.toUpperCase()).width;
  const bw = tw + padX * 2 + Math.round(fs * 0.4), bh = fs + padY * 2;
  const x = Math.round(W * 0.05);
  const y = Math.round(H * 0.10) + idx * Math.round(bh + H * 0.015);
  ctx.fillStyle = 'rgba(10,10,12,0.82)'; roundRect(ctx, x, y, bw, bh, Math.round(bh * 0.18)); ctx.fill();
  ctx.fillStyle = accent; ctx.fillRect(x, y, Math.round(fs * 0.18), bh);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText(text.toUpperCase(), x + Math.round(fs * 0.4) + padX, y + bh / 2);
  return c;
}

// timeline at a given REVEAL state (markers 0..k drawn) — sits above captions
function renderTimelineState(W, H, years, k, accent) {
  const [c, ctx] = newOverlay(W, H);
  const y = Math.round(H * 0.74);
  const x0 = Math.round(W * 0.12), x1 = Math.round(W * 0.88);
  const n = years.length;
  const px = (i) => (n === 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (n - 1));
  // full faint baseline + filled-so-far line
  ctx.strokeStyle = 'rgba(255,255,255,0.30)'; ctx.lineWidth = Math.max(3, Math.round(H * 0.006));
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  if (k >= 1) {
    ctx.strokeStyle = accent; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(px(Math.min(k - 1, n - 1)), y); ctx.stroke();
  }
  ctx.font = `bold ${Math.round(H * 0.034)}px ${FONT}`; ctx.textAlign = 'center';
  years.forEach((yr, i) => {
    const on = i < k;
    ctx.fillStyle = on ? accent : 'rgba(255,255,255,0.35)';
    ctx.beginPath(); ctx.arc(px(i), y, Math.round(H * 0.012), 0, Math.PI * 2); ctx.fill();
    if (on) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.fillStyle = on ? '#fff' : 'rgba(255,255,255,0.35)'; ctx.textBaseline = 'bottom';
    ctx.fillText(String(yr), px(i), y - Math.round(H * 0.028));
  });
  return c;
}

function drawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, rr = w / h; let sw, sh, sx, sy;
  if (ir > rr) { sh = img.height; sw = sh * rr; sx = (img.width - sw) / 2; sy = 0; }
  else { sw = img.width; sh = sw / rr; sx = 0; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
// asymmetric split overlay: image B fills one region (vertical panel or diagonal
// half) over the base beat clip, with an accent divider. Returns a full-frame PNG.
async function renderSplit(W, H, imgPathB, layout, accent) {
  const [c, ctx] = newOverlay(W, H);
  let img; try { img = await loadImage(imgPathB); } catch { return c; }
  const lw = Math.max(4, Math.round(W * 0.006));
  if (layout === 'split_diag') {
    // image B in the upper-right diagonal half; slash from bottom-left-ish to top-right-ish
    const x0 = W * 0.42, x1 = W * 0.62; // asymmetric diagonal
    ctx.save();
    ctx.beginPath(); ctx.moveTo(x0, H); ctx.lineTo(x1, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.closePath(); ctx.clip();
    drawCover(ctx, img, 0, 0, W, H);
    ctx.restore();
    ctx.strokeStyle = accent; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x0, H); ctx.lineTo(x1, 0); ctx.stroke();
  } else {
    // split_v: image B in the RIGHT panel (asymmetric ~45%), divider line
    const dx = Math.round(W * 0.55);
    ctx.save(); ctx.beginPath(); ctx.rect(dx, 0, W - dx, H); ctx.clip();
    drawCover(ctx, img, dx, 0, W - dx, H);
    ctx.restore();
    ctx.strokeStyle = accent; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(dx, 0); ctx.lineTo(dx, H); ctx.stroke();
  }
  return c;
}

function renderTitle(W, H, title, subtitle, accent) {
  const [c, ctx] = newOverlay(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.25)'); g.addColorStop(0.5, 'rgba(0,0,0,0.5)'); g.addColorStop(1, 'rgba(0,0,0,0.78)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const fs = Math.round(H * 0.082);
  ctx.font = `bold ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const maxW = W * 0.84;
  const words = String(title).split(/\s+/); const lines = []; let line = '';
  for (const w of words) { const test = line ? line + ' ' + w : w; if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test; }
  if (line) lines.push(line);
  const lineH = Math.round(fs * 1.12);
  let y = Math.round(H * 0.5) - (lines.length * lineH) / 2 + lineH / 2;
  ctx.fillStyle = accent; ctx.fillRect(Math.round(W / 2 - W * 0.06), y - lineH / 2 - Math.round(fs * 0.5), Math.round(W * 0.12), Math.max(4, Math.round(H * 0.008)));
  for (const l of lines) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillText(l, W / 2 + 3, y + 3);
    ctx.fillStyle = '#fff'; ctx.fillText(l, W / 2, y);
    y += lineH;
  }
  if (subtitle) { const sfs = Math.round(H * 0.038); ctx.font = `bold ${sfs}px ${FONT}`; ctx.fillStyle = accent; ctx.fillText(String(subtitle).toUpperCase(), W / 2, y + Math.round(sfs * 0.4)); }
  return c;
}

function renderCard(W, H, title, bullets, accent) {
  const [c, ctx] = newOverlay(W, H);
  const cw = Math.round(W * 0.66), ch = Math.round(H * 0.78);
  const x = Math.round((W - cw) / 2), y = Math.round((H - ch) / 2);
  ctx.fillStyle = 'rgba(12,14,20,0.92)'; roundRect(ctx, x, y, cw, ch, Math.round(H * 0.03)); ctx.fill();
  ctx.strokeStyle = accent; ctx.lineWidth = Math.max(3, Math.round(H * 0.006)); ctx.stroke();
  const pad = Math.round(cw * 0.06);
  const items = (bullets || []).map(String).filter(Boolean);
  const tfs = Math.round(H * 0.05);
  const indent = Math.round(W * 0.022);                 // bullet → text gap
  const textW = cw - pad * 2 - indent;                  // wrap width for bullet text
  // auto-fit: shrink bullet font until everything fits the card height
  let bfs = Math.round(H * 0.040);
  const minFs = Math.round(H * 0.024);
  let lines, lineH, gap, total;
  while (bfs >= minFs) {
    ctx.font = `bold ${bfs}px ${FONT}`;
    lineH = Math.round(bfs * 1.22); gap = Math.round(bfs * 0.7);
    lines = items.map((b) => wrapText(ctx, b, textW));
    total = lines.reduce((s, ls) => s + ls.length * lineH + gap, 0);
    if (total <= ch - pad * 2 - Math.round(tfs * 1.7)) break;
    bfs -= 2;
  }
  ctx.fillStyle = accent; ctx.font = `bold ${tfs}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(String(title || 'REMEMBER').toUpperCase(), x + pad, y + pad);
  let ty = y + pad + Math.round(tfs * 1.7);
  ctx.font = `bold ${bfs}px ${FONT}`;
  for (const ls of lines) {
    ctx.fillStyle = accent; ctx.fillText('•', x + pad, ty);
    ctx.fillStyle = '#fff';
    for (const ln of ls) { ctx.fillText(ln, x + pad + indent, ty); ty += lineH; }
    ty += gap;
  }
  return c;
}

async function run(ctx) {
  const cfg = (ctx.node && ctx.node.runner && ctx.node.runner.config) || {};
  const outputPath = str(cfg.outputPath);
  if (!outputPath) return { ok: false, error: `${TAG}: missing outputPath` };
  const outAbs = resolveInProject(ctx.projectDir, outputPath);
  if (!outAbs) return { ok: false, error: `${TAG}: outputPath escapes project` };

  // scene plan
  let plan = ctx.inputs[str(cfg.planInput, 'scene_plan')];
  if (typeof plan === 'string') { try { plan = JSON.parse(plan); } catch {} }
  if (!plan || !Array.isArray(plan.scenes)) {
    for (const v of Object.values(ctx.inputs)) { const o = typeof v === 'string' ? safe(v) : v; if (o && Array.isArray(o.scenes)) { plan = o; break; } }
  }
  if (!plan || !Array.isArray(plan.scenes)) return { ok: false, error: `${TAG}: no scene_plan with .scenes` };

  const W = num(cfg.width, 1280), H = num(cfg.height, 720), FPS = num(cfg.fps, 30);
  const accent = str(cfg.accent, '#ffcc33');
  const tmp = mkdtempSync(join(tmpdir(), 'vgfx-'));

  // ── gather per-scene clips (merge clipInputs with precedence: earlier key wins) ──
  const clipKeys = Array.isArray(cfg.clipInputs) && cfg.clipInputs.length ? cfg.clipInputs : [str(cfg.scenesInput, 'scene_clip')];
  const merged = {};
  for (const key of clipKeys) {
    const m = ctx.inputs[key];
    if (m && typeof m === 'object') for (const [id, p] of Object.entries(m)) { if (merged[id] === undefined && typeof p === 'string') merged[id] = p; }
  }
  // visual UNITS = beats (fine-grained, narration-synced) if present, else scenes
  const beatsMode = Array.isArray(plan.beats) && plan.beats.length > 0;
  const units = beatsMode ? plan.beats : plan.scenes;
  const ordered = units.map((u) => ({ id: u.id, unit: u, path: merged[u.id] })).filter((o) => o.path && existsSync(o.path));
  if (ordered.length === 0) return { ok: false, error: `${TAG}: no clips found (keys: ${clipKeys.join(',')}, beatsMode=${beatsMode})` };

  // ── assemble base by concatenating ordered clips (scale/fps-normalise + keep VO audio) ──
  const inArgs = []; const fc = []; let aOk = true;
  ordered.forEach((o, i) => {
    inArgs.push('-i', o.path);
    fc.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS}[v${i}]`);
  });
  // does every clip have audio? assume yes (kenburns/ltx mux the VO)
  ordered.forEach((_, i) => fc.push(`[${i}:a]aresample=44100[a${i}]`));
  const concatIns = ordered.map((_, i) => `[v${i}][a${i}]`).join('');
  fc.push(`${concatIns}concat=n=${ordered.length}:v=1:a=1[cv][ca]`);
  const baseTmp = join(tmp, 'base.mp4');
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inArgs, '-filter_complex', fc.join(';'), '-map', '[cv]', '-map', '[ca]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', baseTmp], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    // retry without audio (some clip lacked an audio track)
    const fc2 = ordered.map((_, i) => `[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS}[v${i}]`);
    fc2.push(`${ordered.map((_, i) => `[v${i}]`).join('')}concat=n=${ordered.length}:v=1:a=0[cv]`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...inArgs, '-filter_complex', fc2.join(';'), '-map', '[cv]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', baseTmp], { stdio: ['ignore', 'ignore', 'pipe'] });
    aOk = false;
  }

  // ── per-unit timing (cumulative) ──
  let t = 0; const firstDur0 = ffprobeDur(ordered[0].path) ?? 6;
  for (const o of ordered) { o.start = t; o.dur = ffprobeDur(o.path) ?? num(o.unit.duration, 6); o.end = t + o.dur; t = o.end; }
  const firstDur = firstDur0;

  // ── scene-level graphics, mapped to each scene's span of beats (or the scene's own clip) ──
  const overlays = [];
  const scenes = Array.isArray(plan.scenes) && plan.scenes.length ? plan.scenes : ordered.map((o) => o.unit);
  for (const sc of scenes) {
    // span = the ordered units belonging to this scene (beatsMode) or the scene's own unit
    const mine = beatsMode ? ordered.filter((o) => (o.unit.scene === sc.id)) : ordered.filter((o) => o.id === sc.id);
    if (mine.length === 0) continue;
    const sStart = mine[0].start, sEnd = mine[mine.length - 1].end;
    (Array.isArray(sc.keywords) ? sc.keywords : []).slice(0, 4).forEach((kw, i) => {
      const png = join(tmp, `kw_${sc.id}_${i}.png`);
      writeFileSync(png, renderKeyword(W, H, String(kw), i, accent).toBuffer('image/png'));
      overlays.push({ png, start: +(sStart + 0.6 + i * 1.0).toFixed(2), end: +(sEnd - 0.15).toFixed(2) });
    });
    if (sc.timeline && Array.isArray(sc.timeline.years) && sc.timeline.years.length) {
      const yrs = sc.timeline.years, n = yrs.length;
      const span = (sEnd - 0.3) - (sStart + 0.6);
      for (let k = 1; k <= n; k++) {
        const png = join(tmp, `tl_${sc.id}_${k}.png`);
        writeFileSync(png, renderTimelineState(W, H, yrs, k, accent).toBuffer('image/png'));
        const a = sStart + 0.6 + span * ((k - 1) / n);
        const b = k === n ? sEnd - 0.15 : sStart + 0.6 + span * (k / n);
        overlays.push({ png, start: +a.toFixed(2), end: +b.toFixed(2) });
      }
    }
    if (sc.card && (sc.card.title || Array.isArray(sc.card.bullets))) {
      const png = join(tmp, `card_${sc.id}.png`);
      writeFileSync(png, renderCard(W, H, sc.card.title, sc.card.bullets, accent).toBuffer('image/png'));
      overlays.push({ png, start: +(sStart + 0.5).toFixed(2), end: +(sEnd - 0.1).toFixed(2) });
    }
  }
  // ── ASYMMETRY: per-beat split overlays (image B in a vertical panel / diagonal half) ──
  const bImg = (ctx.inputs[str(cfg.bImagesInput, 'beat_image_b')] && typeof ctx.inputs[str(cfg.bImagesInput, 'beat_image_b')] === 'object') ? ctx.inputs[str(cfg.bImagesInput, 'beat_image_b')] : {};
  for (const o of ordered) {
    const lay = o.unit && o.unit.layout;
    if (!(lay === 'split_v' || lay === 'split_diag')) continue;
    const bp = bImg[o.id];
    if (!bp || !existsSync(bp)) continue;
    const png = join(tmp, `split_${o.id}.png`);
    writeFileSync(png, (await renderSplit(W, H, bp, lay, accent)).toBuffer('image/png'));
    overlays.push({ png, start: +(o.start + 0.05).toFixed(2), end: +(o.end - 0.05).toFixed(2) });
  }

  // opening title card over the first scene (thumbnail)
  const titleText = str(cfg.title) || str(plan.title);
  if (titleText && firstDur > 0) {
    const png = join(tmp, 'title.png');
    writeFileSync(png, renderTitle(W, H, titleText, str(cfg.subtitle), accent).toBuffer('image/png'));
    overlays.unshift({ png, start: 0, end: +Math.min(num(cfg.titleSeconds, 3.5), firstDur - 0.2).toFixed(2) });
  }

  mkdirSync(dirname(outAbs), { recursive: true });
  if (overlays.length === 0) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', baseTmp, '-c', 'copy', outAbs]);
    return { ok: true, outputPath, metadata: { scenes: ordered.length } };
  }
  const args = ['-y', '-loglevel', 'error', '-i', baseTmp];
  for (const o of overlays) args.push('-i', o.png);
  let prev = '[0:v]'; const parts = [];
  overlays.forEach((o, i) => {
    const out = i === overlays.length - 1 ? '[vout]' : `[v${i}]`;
    parts.push(`${prev}[${i + 1}:v]overlay=0:0:enable='between(t,${o.start},${o.end})'${out}`);
    prev = `[v${i}]`;
  });
  args.push('-filter_complex', parts.join(';'), '-map', '[vout]');
  if (aOk) args.push('-map', '0:a?', '-c:a', 'copy');
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', outAbs);
  ctx.log && ctx.log(`${TAG}: assembled ${ordered.length} scenes (${t.toFixed(1)}s) + ${overlays.length} timed overlays`);
  execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  return { ok: true, outputPath, metadata: { scenes: ordered.length, overlays: overlays.length, totalSeconds: +t.toFixed(2) } };
}

function safe(s) { try { return JSON.parse(s); } catch { return null; } }
function describe() {
  return { id: 'video.graphics', displayName: 'Scene Assembler + Timed Graphics',
    description: 'Assembles per-scene clips in order (mixing still/Ken-Burns and LTX motion) and burns a title card, keyword lower-thirds, an animated timeline and a revision card on top — programmatic canvas text.',
    capabilities: ['video', 'assembly', 'motion-graphics'], modalities: { input: ['video', 'text'], output: ['video'] },
    configSchema: { type: 'object', properties: { outputPath: {}, planInput: {}, clipInputs: {}, scenesInput: {}, width: {}, height: {}, fps: {}, accent: {}, title: {}, subtitle: {}, titleSeconds: {} } }, costHint: 'free' };
}
const manifest = {
  tool: 'video.graphics', version: '0.2.0', engineCompat: '>=0.1.0', credentials: [],
  displayName: 'Scene Assembler + Timed Graphics',
  description: 'Assembles per-scene clips in scene order (mix Ken-Burns + LTX motion) and composites a title card, keyword lower-thirds, an animated timeline and a revision card (programmatic canvas + ffmpeg).',
  entry: 'index.js', permissions: { network: [], filesystem: 'project', subprocess: true, env: [] },
};
export const runners = [{ manifest, runner: { describe, run } }];
export default runners;
