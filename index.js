// dhee-runner-video-graphics — `video.graphics`
// Burns timed on-screen graphics onto a base video: keyword lower-thirds, an
// event timeline strip, and a revision card. Graphics are rendered as
// transparent full-frame PNGs via @napi-rs/canvas (programmatic text, no
// image-model lettering) and composited at per-scene time windows with ffmpeg.
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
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
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y); ctx.arcTo(x + w, y, x + w, y + h, rr); ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr); ctx.arcTo(x, y, x + w, y, rr); ctx.closePath();
}

// ── overlay renderers (full-frame transparent PNG) ──
function newOverlay(W, H) { const c = createCanvas(W, H); return [c, c.getContext('2d')]; }

function renderKeyword(W, H, text, idx, accent) {
  const [c, ctx] = newOverlay(W, H);
  const fs = Math.round(H * 0.040);
  ctx.font = `bold ${fs}px ${FONT}`;
  const padX = Math.round(fs * 0.7), padY = Math.round(fs * 0.45);
  const tw = ctx.measureText(text.toUpperCase()).width;
  const bw = tw + padX * 2, bh = fs + padY * 2;
  const x = Math.round(W * 0.06);
  const y = Math.round(H * 0.62) + idx * Math.round(bh + H * 0.015);
  // accent bar + dark pill
  ctx.fillStyle = 'rgba(10,10,12,0.82)';
  roundRect(ctx, x, y, bw + Math.round(fs * 0.4), bh, Math.round(bh * 0.18)); ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, Math.round(fs * 0.18), bh);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillText(text.toUpperCase(), x + Math.round(fs * 0.4) + padX, y + bh / 2);
  return c;
}

function renderTimeline(W, H, years, accent) {
  const [c, ctx] = newOverlay(W, H);
  const y = Math.round(H * 0.86);
  const x0 = Math.round(W * 0.12), x1 = Math.round(W * 0.88);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = Math.max(3, Math.round(H * 0.006));
  ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
  const n = years.length;
  const fs = Math.round(H * 0.034);
  ctx.font = `bold ${fs}px ${FONT}`; ctx.textAlign = 'center';
  years.forEach((yr, i) => {
    const px = n === 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (n - 1);
    ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(px, y, Math.round(H * 0.012), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'bottom';
    ctx.fillText(String(yr), px, y - Math.round(H * 0.028));
  });
  return c;
}

function renderTitle(W, H, title, subtitle, accent) {
  const [c, ctx] = newOverlay(W, H);
  // bottom-weighted dark scrim for legibility
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.15)'); g.addColorStop(0.5, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0.75)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // word-wrap the title big and centered (lower third weighted)
  const fs = Math.round(H * 0.085);
  ctx.font = `bold ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const maxW = W * 0.86;
  const words = String(title).split(/\s+/); const lines = []; let line = '';
  for (const w of words) { const test = line ? line + ' ' + w : w; if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test; }
  if (line) lines.push(line);
  const lineH = Math.round(fs * 1.12);
  const blockH = lines.length * lineH;
  let y = Math.round(H * 0.5) - blockH / 2;
  // accent rule above the title
  ctx.fillStyle = accent; ctx.fillRect(Math.round(W / 2 - W * 0.06), y - Math.round(fs * 0.55), Math.round(W * 0.12), Math.max(4, Math.round(H * 0.008)));
  for (const l of lines) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillText(l, W / 2 + 3, y + 3); // soft shadow
    ctx.fillStyle = '#fff'; ctx.fillText(l, W / 2, y);
    y += lineH;
  }
  if (subtitle) {
    const sfs = Math.round(H * 0.04);
    ctx.font = `bold ${sfs}px ${FONT}`; ctx.fillStyle = accent;
    ctx.fillText(String(subtitle).toUpperCase(), W / 2, y + Math.round(sfs * 0.6));
  }
  return c;
}

function renderCard(W, H, title, bullets, accent) {
  const [c, ctx] = newOverlay(W, H);
  const cw = Math.round(W * 0.62), ch = Math.round(H * 0.7);
  const x = Math.round((W - cw) / 2), y = Math.round((H - ch) / 2);
  ctx.fillStyle = 'rgba(12,14,20,0.9)'; roundRect(ctx, x, y, cw, ch, Math.round(H * 0.03)); ctx.fill();
  ctx.strokeStyle = accent; ctx.lineWidth = Math.max(3, Math.round(H * 0.006)); ctx.stroke();
  const pad = Math.round(cw * 0.07);
  let ty = y + pad;
  const tfs = Math.round(H * 0.05);
  ctx.fillStyle = accent; ctx.font = `bold ${tfs}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText(String(title || 'REVISION').toUpperCase(), x + pad, ty);
  ty += Math.round(tfs * 1.8);
  const bfs = Math.round(H * 0.038);
  ctx.font = `bold ${bfs}px ${FONT}`;
  for (const b of (bullets || []).slice(0, 6)) {
    ctx.fillStyle = accent; ctx.fillText('•', x + pad, ty);
    ctx.fillStyle = '#fff'; ctx.fillText(String(b), x + pad + Math.round(bfs * 1.2), ty);
    ty += Math.round(bfs * 1.7);
  }
  return c;
}

async function run(ctx) {
  const cfg = (ctx.node && ctx.node.runner && ctx.node.runner.config) || {};
  const outputPath = str(cfg.outputPath);
  if (!outputPath) return { ok: false, error: `${TAG}: missing outputPath` };
  const outAbs = resolveInProject(ctx.projectDir, outputPath);
  if (!outAbs) return { ok: false, error: `${TAG}: outputPath escapes project` };

  const base = ctx.inputs[str(cfg.baseInput, 'base_video')];
  const basePath = typeof base === 'string' ? base : undefined;
  if (!basePath || !existsSync(basePath)) return { ok: false, error: `${TAG}: baseInput resolved no video (${JSON.stringify(base)})` };

  // scene plan
  let plan = ctx.inputs[str(cfg.planInput, 'scene_plan')];
  if (typeof plan === 'string') { try { plan = JSON.parse(plan); } catch {} }
  if (!plan || !Array.isArray(plan.scenes)) {
    for (const v of Object.values(ctx.inputs)) { const o = typeof v === 'string' ? safe(v) : v; if (o && Array.isArray(o.scenes)) { plan = o; break; } }
  }
  if (!plan || !Array.isArray(plan.scenes)) return { ok: false, error: `${TAG}: no scene_plan with .scenes` };

  // scene durations → cumulative start times (hard-cut concat assumed)
  const clipMap = (ctx.inputs[str(cfg.scenesInput, 'scene_clip')] && typeof ctx.inputs[str(cfg.scenesInput, 'scene_clip')] === 'object') ? ctx.inputs[str(cfg.scenesInput, 'scene_clip')] : {};
  const W = num(cfg.width, 1280), H = num(cfg.height, 720);
  const accent = str(cfg.accent, '#ffcc33');
  const tmp = mkdtempSync(join(tmpdir(), 'vgfx-'));
  const overlays = []; // {png, start, end}
  let t = 0, firstDur = 0;
  for (const sc of plan.scenes) {
    const dur = ffprobeDur(clipMap[sc.id]) ?? num(sc.duration, 8);
    if (firstDur === 0) firstDur = dur;
    const sStart = t, sEnd = t + dur;
    const kws = Array.isArray(sc.keywords) ? sc.keywords : [];
    kws.slice(0, 4).forEach((kw, i) => {
      const png = join(tmp, `kw_${sc.id}_${i}.png`);
      writeFileSync(png, renderKeyword(W, H, String(kw), i, accent).toBuffer('image/png'));
      overlays.push({ png, start: +(sStart + 1.0 + i * 1.3).toFixed(2), end: +(sEnd - 0.2).toFixed(2) });
    });
    if (sc.timeline && Array.isArray(sc.timeline.years) && sc.timeline.years.length) {
      const png = join(tmp, `tl_${sc.id}.png`);
      writeFileSync(png, renderTimeline(W, H, sc.timeline.years, accent).toBuffer('image/png'));
      overlays.push({ png, start: +(sStart + 0.8).toFixed(2), end: +(sEnd - 0.2).toFixed(2) });
    }
    if (sc.card && (sc.card.title || Array.isArray(sc.card.bullets))) {
      const png = join(tmp, `card_${sc.id}.png`);
      writeFileSync(png, renderCard(W, H, sc.card.title, sc.card.bullets, accent).toBuffer('image/png'));
      overlays.push({ png, start: +(sStart + 0.6).toFixed(2), end: +(sEnd - 0.1).toFixed(2) });
    }
    t = sEnd;
  }

  // ── opening TITLE CARD over the first scene (acts as the thumbnail / first frame) ──
  const titleText = str(cfg.title) || str(plan.title);
  if (titleText && firstDur > 0) {
    const png = join(tmp, 'title.png');
    writeFileSync(png, renderTitle(W, H, titleText, str(cfg.subtitle), accent).toBuffer('image/png'));
    const titleEnd = +Math.min(num(cfg.titleSeconds, 3.5), firstDur - 0.2).toFixed(2);
    // unshift so the title is composited FIRST (under later overlays), visible from t=0
    overlays.unshift({ png, start: 0, end: titleEnd });
  }

  mkdirSync(dirname(outAbs), { recursive: true });
  if (overlays.length === 0) {
    // nothing to draw — copy through
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', basePath, '-c', 'copy', outAbs]);
    ctx.log && ctx.log(`${TAG}: no overlays; passed through`);
    return { ok: true, outputPath };
  }

  // ffmpeg: chain timed overlays over the base
  const args = ['-y', '-loglevel', 'error', '-i', basePath];
  for (const o of overlays) args.push('-i', o.png);
  let prev = '[0:v]'; const parts = [];
  overlays.forEach((o, i) => {
    const out = i === overlays.length - 1 ? '[vout]' : `[v${i}]`;
    parts.push(`${prev}[${i + 1}:v]overlay=0:0:enable='between(t,${o.start},${o.end})'${out}`);
    prev = `[v${i}]`;
  });
  args.push('-filter_complex', parts.join(';'), '-map', '[vout]', '-map', '0:a?', '-c:a', 'copy', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', outAbs);
  ctx.log && ctx.log(`${TAG}: compositing ${overlays.length} timed overlays over ${(t).toFixed(1)}s video`);
  execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  return { ok: true, outputPath, metadata: { overlays: overlays.length, totalSeconds: +t.toFixed(2) } };
}

function safe(s) { try { return JSON.parse(s); } catch { return null; } }
function describe() {
  return { id: 'video.graphics', displayName: 'Timed Video Graphics Overlay',
    description: 'Timed keyword lower-thirds, event timeline and revision card composited onto a base video — programmatic canvas text, no image-model lettering.',
    capabilities: ['video', 'motion-graphics', 'lettering'], modalities: { input: ['video', 'text'], output: ['video'] },
    configSchema: { type: 'object', properties: { outputPath: {}, baseInput: {}, planInput: {}, scenesInput: {}, width: {}, height: {}, accent: {} } }, costHint: 'free' };
}
const manifest = {
  tool: 'video.graphics', version: '0.1.0', engineCompat: '>=0.1.0', credentials: [],
  displayName: 'Timed Video Graphics Overlay',
  description: 'Burns timed keyword lower-thirds, an event timeline and a revision card onto a base video (programmatic canvas text + ffmpeg compositing).',
  entry: 'index.js', permissions: { network: [], filesystem: 'project', subprocess: true, env: [] },
};
export const runners = [{ manifest, runner: { describe, run } }];
export default runners;
