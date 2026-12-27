import type {
  ActiveAppTask,
  FirewallCategory,
  MediaAppId,
  MediaPlayerState,
  MirrorActionFeedItem,
  MirrorAppId,
  MirrorCardItem,
  ScreenMirrorState,
} from './types';

export interface MediaTrackEntry {
  app: Exclude<MediaAppId, 'None'>;
  title: string;
  artistOrChannel: string;
  durationSec: number;
  genreTag: string;
}

export const SPOTIFY_PLAYLIST: MediaTrackEntry[] = [
  {
    app: 'Spotify',
    title: 'Synthwave Focus — Midnight Drive',
    artistOrChannel: 'Neon Pulse Radio • Spotify',
    durationSec: 218,
    genreTag: 'SYNTHWAVE',
  },
  {
    app: 'Spotify',
    title: 'Lo-Fi Coding Beats — Rain Over Tokyo',
    artistOrChannel: 'Deep Work Mix • Spotify',
    durationSec: 194,
    genreTag: 'LO-FI',
  },
  {
    app: 'Spotify',
    title: 'Orbital Velocity (Instrumental)',
    artistOrChannel: 'Aether Circuit • Spotify',
    durationSec: 242,
    genreTag: 'ELECTRONIC',
  },
  {
    app: 'Spotify',
    title: 'Neural Drift — Focus Flow',
    artistOrChannel: 'Knull Curated • Spotify',
    durationSec: 205,
    genreTag: 'AMBIENT',
  },
];

export const YOUTUBE_PLAYLIST: MediaTrackEntry[] = [
  {
    app: 'YouTube',
    title: 'Playwright + Gemini Vision Autonomous Agents',
    artistOrChannel: 'AI Systems Lab • YouTube',
    durationSec: 745,
    genreTag: 'TUTORIAL',
  },
  {
    app: 'YouTube',
    title: 'TypeScript Async Concurrency Masterclass',
    artistOrChannel: 'Code Architecture • YouTube',
    durationSec: 612,
    genreTag: 'DEV',
  },
  {
    app: 'YouTube',
    title: 'Three.js Custom Shaders & Selective Bloom',
    artistOrChannel: 'Graphics Forge • YouTube',
    durationSec: 830,
    genreTag: 'WEBGL',
  },
  {
    app: 'YouTube',
    title: 'Human-in-the-Loop AI Security Firewalls',
    artistOrChannel: 'SecOps Daily • YouTube',
    durationSec: 528,
    genreTag: 'SECURITY',
  },
];

const APP_THEMES: Record<
  MirrorAppId,
  { accent: string; headerBg: string; badge: string }
> = {
  MakeMyTrip: { accent: '#ef4444', headerBg: '#1b1122', badge: 'MAKEMYTRIP • TRAVEL' },
  Zomato: { accent: '#f43f5e', headerBg: '#230d16', badge: 'ZOMATO • FOOD' },
  Blinkit: { accent: '#facc15', headerBg: '#1f1c0b', badge: 'BLINKIT • 10-MIN' },
  Spotify: { accent: '#22c55e', headerBg: '#0b1e14', badge: 'SPOTIFY • AUDIO' },
  YouTube: { accent: '#ff3b30', headerBg: '#210d0f', badge: 'YOUTUBE • VIDEO' },
  Instagram: { accent: '#ec4899', headerBg: '#220f1e', badge: 'INSTAGRAM • SOCIAL' },
  WhatsApp: { accent: '#10b981', headerBg: '#0b1f1a', badge: 'WHATSAPP • ADB' },
  PC: { accent: '#38e2ff', headerBg: '#0a1829', badge: 'PC BRIDGE • OS' },
  Phone: { accent: '#a855f7', headerBg: '#191029', badge: 'ANDROID ADB' },
  Standby: { accent: '#38e2ff', headerBg: '#091426', badge: 'OMNI-MIRROR • READY' },
};

export class OmniAppController {
  public media: MediaPlayerState;
  public mirror: ScreenMirrorState;
  public backgroundTasks: ActiveAppTask[] = [];
  private spotifyIdx = 0;
  private youtubeIdx = 0;
  private feedSeq = 1;

  constructor() {
    this.media = {
      app: 'None',
      playing: false,
      title: 'No media playing',
      artistOrChannel: 'Say "Play [song] on Spotify" or "YouTube tutorial"',
      progressSec: 0,
      durationSec: 218,
      volume: 70,
    };

    this.mirror = {
      app: 'Standby',
      device: 'BROWSER',
      urlOrWindow: 'knull://omni-browser/standby',
      headline: 'Omni-App Vision Mirror Ready',
      stepTrail: ['Browser-Use + Vision LLM Armed', 'PC & Android ADB Bridges Online'],
      activeStepIndex: 0,
      actionStatus: 'idle',
      cursor: { x: 0.5, y: 0.52, targetX: 0.5, targetY: 0.52, clicking: false },
      highlightBox: null,
      cards: [
        { title: 'Spotify / YouTube', sub: 'Instant background media control', badge: 'READY' },
        { title: 'MakeMyTrip / Zomato / Blinkit', sub: 'Playwright + Vision checkout guard', badge: 'ARMED' },
        { title: 'WhatsApp / Instagram / PC', sub: 'Human-in-the-Loop Security Firewall', badge: 'GUARDED' },
      ],
      actionFeed: [
        {
          id: 'feed-boot-1',
          time: 'T+00:00',
          app: 'Standby',
          text: 'Omni-Control Vision Mirror initialized (Browser + PC + Android ADB).',
          level: 'info',
        },
      ],
      firewallPaused: false,
      firewallBanner: null,
    };

    this.backgroundTasks = [
      { id: 'bg-adb', app: 'Phone', label: 'Android ADB Bridge Connected', status: 'running' },
    ];
  }

  public playSpotify(query?: string, timestamp = 'LIVE'): MediaPlayerState {
    const clean = (query ?? '').trim();
    let track: MediaTrackEntry;
    if (clean.length > 0) {
      const lower = clean.toLowerCase();
      const matched = SPOTIFY_PLAYLIST.find(
        (t) =>
          t.title.toLowerCase().includes(lower) ||
          t.genreTag.toLowerCase().includes(lower) ||
          t.artistOrChannel.toLowerCase().includes(lower)
      );
      if (matched) {
        track = matched;
      } else {
        const formatted = clean.charAt(0).toUpperCase() + clean.slice(1);
        track = {
          app: 'Spotify',
          title: formatted,
          artistOrChannel: 'Spotify Instant Mix • Background',
          durationSec: 214,
          genreTag: 'SPOTIFY',
        };
      }
    } else {
      track = SPOTIFY_PLAYLIST[this.spotifyIdx % SPOTIFY_PLAYLIST.length];
    }

    this.media = {
      app: 'Spotify',
      playing: true,
      title: track.title,
      artistOrChannel: track.artistOrChannel,
      progressSec: 0,
      durationSec: track.durationSec,
      volume: this.media.volume,
    };

    this.upsertBackgroundTask({
      id: 'bg-media',
      app: 'Spotify',
      label: `Playing: ${track.title.slice(0, 26)}`,
      status: 'running',
    });

    this.setMirrorScene({
      app: 'Spotify',
      device: 'PC',
      urlOrWindow: `spotify:track:${encodeURIComponent(track.title.toLowerCase().replace(/\s+/g, '-').slice(0, 24))}`,
      headline: track.title,
      stepTrail: ['Launching Spotify URI', 'Matching Track', 'Playing in Background'],
      activeStepIndex: 2,
      actionStatus: 'playing',
      targetX: 0.24,
      targetY: 0.72,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.28, w: 0.84, h: 0.28, label: 'SPOTIFY NOW PLAYING', color: '#22c55e' },
      cards: [
        { title: track.title, sub: track.artistOrChannel, badge: 'PLAYING', active: true },
        { title: 'Background Audio Routing', sub: 'Active window uninterrupted • Media keys synced', badge: `VOL ${this.media.volume}%` },
        { title: 'Up Next', sub: SPOTIFY_PLAYLIST[(this.spotifyIdx + 1) % SPOTIFY_PLAYLIST.length].title, badge: 'QUEUE' },
      ],
      firewallPaused: false,
      firewallBanner: null,
    });
    this.pushFeed(timestamp, 'Spotify', `Streaming "${track.title}" in background.`, 'ok');
    return { ...this.media };
  }

  public playYouTube(query?: string, timestamp = 'LIVE'): MediaPlayerState {
    const clean = (query ?? '').trim();
    let video: MediaTrackEntry;
    if (clean.length > 0) {
      const lower = clean.toLowerCase();
      const matched = YOUTUBE_PLAYLIST.find(
        (v) =>
          v.title.toLowerCase().includes(lower) ||
          v.genreTag.toLowerCase().includes(lower) ||
          lower.split(/\s+/).some((tok) => tok.length >= 4 && v.title.toLowerCase().includes(tok))
      );
      if (matched) {
        video = matched;
      } else {
        const formatted = clean.charAt(0).toUpperCase() + clean.slice(1);
        video = {
          app: 'YouTube',
          title: formatted,
          artistOrChannel: 'YouTube HD Stream • Auto-Play',
          durationSec: 640,
          genreTag: 'VIDEO',
        };
      }
    } else {
      video = YOUTUBE_PLAYLIST[this.youtubeIdx % YOUTUBE_PLAYLIST.length];
    }

    this.media = {
      app: 'YouTube',
      playing: true,
      title: video.title,
      artistOrChannel: video.artistOrChannel,
      progressSec: 0,
      durationSec: video.durationSec,
      volume: this.media.volume,
    };

    this.upsertBackgroundTask({
      id: 'bg-media',
      app: 'YouTube',
      label: `YouTube: ${video.title.slice(0, 26)}`,
      status: 'running',
    });

    this.setMirrorScene({
      app: 'YouTube',
      device: 'BROWSER',
      urlOrWindow: `youtube.com/watch?v=${video.genreTag.toLowerCase()}_hd`,
      headline: video.title,
      stepTrail: ['Opening YouTube', 'Vision Search Query', 'Auto-Playing Video'],
      activeStepIndex: 2,
      actionStatus: 'playing',
      targetX: 0.5,
      targetY: 0.44,
      clicking: true,
      highlightBox: { x: 0.08, y: 0.26, w: 0.84, h: 0.34, label: 'YOUTUBE PLAYER [1080P]', color: '#ff3b30' },
      cards: [
        { title: video.title, sub: video.artistOrChannel, badge: 'LIVE HD', active: true },
        { title: 'Playback Controls', sub: 'Voice skip / pause / volume bound to Knull', badge: 'ACTIVE' },
        { title: 'Next Recommended', sub: YOUTUBE_PLAYLIST[(this.youtubeIdx + 1) % YOUTUBE_PLAYLIST.length].title, badge: 'UP NEXT' },
      ],
      firewallPaused: false,
      firewallBanner: null,
    });
    this.pushFeed(timestamp, 'YouTube', `Playing "${video.title}" on YouTube.`, 'ok');
    return { ...this.media };
  }

  public togglePlayPause(force?: boolean, timestamp = 'LIVE'): MediaPlayerState {
    if (this.media.app === 'None') {
      return this.playSpotify(undefined, timestamp);
    }
    this.media.playing = force !== undefined ? force : !this.media.playing;
    this.upsertBackgroundTask({
      id: 'bg-media',
      app: this.media.app,
      label: `${this.media.playing ? 'Playing' : 'Paused'}: ${this.media.title.slice(0, 22)}`,
      status: this.media.playing ? 'running' : 'paused',
    });
    this.pushFeed(
      timestamp,
      this.media.app,
      `${this.media.playing ? 'Resumed' : 'Paused'} "${this.media.title}".`,
      'info'
    );
    return { ...this.media };
  }

  public nextTrack(timestamp = 'LIVE'): MediaPlayerState {
    if (this.media.app === 'YouTube') {
      this.youtubeIdx = (this.youtubeIdx + 1) % YOUTUBE_PLAYLIST.length;
      return this.playYouTube(YOUTUBE_PLAYLIST[this.youtubeIdx].title, timestamp);
    }
    this.spotifyIdx = (this.spotifyIdx + 1) % SPOTIFY_PLAYLIST.length;
    return this.playSpotify(SPOTIFY_PLAYLIST[this.spotifyIdx].title, timestamp);
  }

  public setMediaVolume(vol: number): number {
    this.media.volume = Math.max(0, Math.min(100, Math.round(vol)));
    return this.media.volume;
  }

  public upsertBackgroundTask(task: ActiveAppTask): void {
    const idx = this.backgroundTasks.findIndex((t) => t.id === task.id);
    if (idx >= 0) {
      this.backgroundTasks[idx] = task;
    } else {
      this.backgroundTasks.unshift(task);
    }
    if (this.backgroundTasks.length > 5) {
      this.backgroundTasks.length = 5;
    }
  }

  public setMirrorScene(opts: {
    app: MirrorAppId;
    device: ScreenMirrorState['device'];
    urlOrWindow: string;
    headline: string;
    stepTrail: string[];
    activeStepIndex: number;
    actionStatus: ScreenMirrorState['actionStatus'];
    targetX?: number;
    targetY?: number;
    clicking?: boolean;
    highlightBox?: ScreenMirrorState['highlightBox'];
    cards: MirrorCardItem[];
    firewallPaused?: boolean;
    firewallBanner?: string | null;
  }): void {
    this.mirror.app = opts.app;
    this.mirror.device = opts.device;
    this.mirror.urlOrWindow = opts.urlOrWindow;
    this.mirror.headline = opts.headline;
    this.mirror.stepTrail = opts.stepTrail;
    this.mirror.activeStepIndex = opts.activeStepIndex;
    this.mirror.actionStatus = opts.actionStatus;
    if (opts.targetX !== undefined) this.mirror.cursor.targetX = opts.targetX;
    if (opts.targetY !== undefined) this.mirror.cursor.targetY = opts.targetY;
    this.mirror.cursor.clicking = Boolean(opts.clicking);
    this.mirror.highlightBox = opts.highlightBox ?? null;
    this.mirror.cards = opts.cards;
    this.mirror.firewallPaused = Boolean(opts.firewallPaused);
    this.mirror.firewallBanner = opts.firewallBanner ?? null;
  }

  public pushFeed(
    time: string,
    app: MirrorAppId,
    text: string,
    level: MirrorActionFeedItem['level'] = 'info'
  ): void {
    this.feedSeq += 1;
    this.mirror.actionFeed.unshift({
      id: `feed-${this.feedSeq}`,
      time,
      app,
      text,
      level,
    });
    if (this.mirror.actionFeed.length > 18) {
      this.mirror.actionFeed.length = 18;
    }
  }

  public step(dt: number): void {
    // Advance media playback timer
    if (this.media.playing && this.media.app !== 'None') {
      this.media.progressSec += dt;
      if (this.media.progressSec >= this.media.durationSec) {
        this.media.progressSec = 0;
      }
    }

    // Smoothly interpolate AI vision cursor toward target
    const lerp = Math.min(1, dt * 7.5);
    this.mirror.cursor.x += (this.mirror.cursor.targetX - this.mirror.cursor.x) * lerp;
    this.mirror.cursor.y += (this.mirror.cursor.targetY - this.mirror.cursor.y) * lerp;
  }
}

export function formatMediaTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function getFirewallCategoryMeta(cat: FirewallCategory): {
  badge: string;
  subtitle: string;
  accent: string;
} {
  if (cat === 'financial') {
    return {
      badge: 'FINANCIAL / BOOKING FIREWALL',
      subtitle: 'Auto-paused before payment, UPI transfer, or final ticket confirmation.',
      accent: '#ffb347',
    };
  }
  if (cat === 'destructive') {
    return {
      badge: 'DESTRUCTIVE ACTION FIREWALL',
      subtitle: 'Auto-paused before permanent file deletion or app data wipe.',
      accent: '#f43f5e',
    };
  }
  if (cat === 'social') {
    return {
      badge: 'EXTERNAL SOCIAL FIREWALL',
      subtitle: 'Auto-paused before sending outbound message or publishing public post.',
      accent: '#ec4899',
    };
  }
  return {
    badge: 'CRITICAL SYSTEM FIREWALL',
    subtitle: 'Human-in-the-Loop owner verification required before execution.',
    accent: '#38e2ff',
  };
}

/**
 * Renders the simulated Live Screen Mirror viewport (used in both the Right Bento Mirror tab
 * and inside the Security Permission Required Firewall Modal).
 */
export function renderScreenMirrorCanvas(
  canvas: HTMLCanvasElement,
  state: ScreenMirrorState,
  elapsed: number,
  compact = false
): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(240, Math.round((rect.width || 320) * dpr));
  const h = Math.max(150, Math.round((rect.height || 195) * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const theme = APP_THEMES[state.app] ?? APP_THEMES.Standby;
  const px = (n: number) => n * dpr;

  // Background
  ctx.fillStyle = '#040a16';
  ctx.fillRect(0, 0, w, h);

  // Subtle vision-grid backdrop
  ctx.strokeStyle = 'rgba(56, 226, 255, 0.06)';
  ctx.lineWidth = Math.max(1, dpr * 0.75);
  const step = px(20);
  for (let x = 0; x < w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Top Chrome Bar (Browser / PC / Android ADB)
  const barH = px(compact ? 22 : 24);
  ctx.fillStyle = theme.headerBg;
  ctx.fillRect(0, 0, w, barH);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, barH - px(1.5), w, px(1.5));

  // Traffic dots
  const dotY = barH * 0.5;
  ['#f43f5e', '#ffb347', '#10b981'].forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(px(10 + i * 9), dotY, px(2.6), 0, Math.PI * 2);
    ctx.fill();
  });

  // URL / Window pill
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(px(38), px(4), w - px(112), barH - px(8));
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `600 ${px(8.5)}px SpaceMono, monospace`;
  ctx.textBaseline = 'middle';
  const urlText = state.urlOrWindow.length > 32 ? `${state.urlOrWindow.slice(0, 31)}…` : state.urlOrWindow;
  ctx.fillText(urlText, px(43), dotY);

  // Device badge on right
  ctx.fillStyle = theme.accent;
  ctx.font = `700 ${px(8)}px SpaceMono, monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(state.device, w - px(8), dotY);
  ctx.textAlign = 'left';

  // App Headline Row
  const headY = barH + px(14);
  ctx.fillStyle = theme.accent;
  ctx.font = `700 ${px(8.5)}px SpaceMono, monospace`;
  ctx.fillText(theme.badge, px(10), headY);

  const statusText = state.firewallPaused
    ? 'PAUSED AT FIREWALL'
    : state.actionStatus.toUpperCase();
  ctx.fillStyle = state.firewallPaused ? '#fb7185' : '#67e8f9';
  ctx.textAlign = 'right';
  ctx.fillText(statusText, w - px(10), headY);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 ${px(compact ? 11 : 12)}px ChakraPetch, sans-serif`;
  const titleTrim = state.headline.length > 36 ? `${state.headline.slice(0, 35)}…` : state.headline;
  ctx.fillText(titleTrim, px(10), headY + px(14));

  // Cards / App content rows
  const cardsStartY = headY + px(25);
  const availH = h - cardsStartY - px(compact ? 26 : 30);
  const count = Math.min(3, state.cards.length);
  const gap = px(5);
  const cardH = count > 0 ? Math.max(px(26), (availH - gap * (count - 1)) / count) : px(30);

  for (let i = 0; i < count; i++) {
    const c = state.cards[i];
    const cy = cardsStartY + i * (cardH + gap);
    ctx.fillStyle = c.active ? 'rgba(56, 226, 255, 0.14)' : 'rgba(11, 20, 38, 0.85)';
    ctx.strokeStyle = c.active ? theme.accent : 'rgba(148, 163, 184, 0.24)';
    ctx.lineWidth = Math.max(1, dpr);
    ctx.beginPath();
    ctx.roundRect(px(10), cy, w - px(20), cardH, px(5));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = `700 ${px(9.5)}px ChakraPetch, sans-serif`;
    const ct = c.title.length > 30 ? `${c.title.slice(0, 29)}…` : c.title;
    ctx.fillText(ct, px(17), cy + cardH * 0.36);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `400 ${px(8)}px SpaceMono, monospace`;
    const cs = c.sub.length > 38 ? `${c.sub.slice(0, 37)}…` : c.sub;
    ctx.fillText(cs, px(17), cy + cardH * 0.72);

    if (c.badge) {
      ctx.fillStyle = c.active ? theme.accent : '#bae6fd';
      ctx.font = `700 ${px(8)}px SpaceMono, monospace`;
      ctx.textAlign = 'right';
      ctx.fillText(c.badge, w - px(17), cy + cardH * 0.5);
      ctx.textAlign = 'left';
    }
  }

  // Vision LLM Bounding Box Highlight
  if (state.highlightBox) {
    const hb = state.highlightBox;
    const bx = hb.x * w;
    const by = hb.y * h;
    const bw = hb.w * w;
    const bh = hb.h * h;
    const pulse = 0.65 + 0.35 * Math.sin(elapsed * 5.2);

    ctx.save();
    ctx.strokeStyle = hb.color;
    ctx.globalAlpha = pulse;
    ctx.lineWidth = px(1.6);
    ctx.setLineDash([px(5), px(3)]);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.setLineDash([]);

    // Label pill cleanly anchored at top-right inside the bounding box so it never overlaps adjacent text
    ctx.globalAlpha = 0.94;
    ctx.font = `700 ${px(7.5)}px SpaceMono, monospace`;
    const lblW = ctx.measureText(hb.label).width + px(8);
    const lblX = Math.max(bx + px(2), bx + bw - lblW - px(2));
    const lblY = by + px(2);
    ctx.fillStyle = hb.color;
    ctx.fillRect(lblX, lblY, lblW, px(11));
    ctx.fillStyle = '#030712';
    ctx.fillText(hb.label, lblX + px(4), lblY + px(5.8));
    ctx.restore();
  }

  // Animated AI Vision Cursor
  const curX = state.cursor.x * w;
  const curY = state.cursor.y * h;
  if (state.cursor.clicking) {
    const r = px(6 + ((elapsed * 22) % 14));
    ctx.save();
    ctx.strokeStyle = theme.accent;
    ctx.globalAlpha = Math.max(0.1, 1 - r / px(22));
    ctx.lineWidth = px(1.5);
    ctx.beginPath();
    ctx.arc(curX, curY, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Pointer triangle
  ctx.save();
  ctx.translate(curX, curY);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#020617';
  ctx.lineWidth = px(1.2);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, px(12));
  ctx.lineTo(px(3.8), px(9.2));
  ctx.lineTo(px(9.5), px(9.2));
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Bottom Status / Firewall Freeze Bar
  const footH = px(compact ? 20 : 22);
  const footY = h - footH;
  if (state.firewallPaused) {
    ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
    ctx.fillRect(0, footY, w, footH);
    ctx.fillStyle = '#f43f5e';
    ctx.fillRect(0, footY, w, px(1.5));
    ctx.fillStyle = '#fecdd3';
    ctx.font = `700 ${px(8.5)}px SpaceMono, monospace`;
    const msg = state.firewallBanner ?? 'SECURITY FIREWALL: PAUSED PENDING APPROVAL';
    ctx.fillText(`🔒 ${msg.slice(0, 44)}`, px(8), footY + footH * 0.54);
  } else {
    ctx.fillStyle = 'rgba(6, 14, 28, 0.92)';
    ctx.fillRect(0, footY, w, footH);
    ctx.fillStyle = 'rgba(56, 226, 255, 0.3)';
    ctx.fillRect(0, footY, w, px(1));
    ctx.fillStyle = '#93c5fd';
    ctx.font = `600 ${px(8)}px SpaceMono, monospace`;
    const stepText = state.stepTrail[state.activeStepIndex] ?? 'Vision Agent Ready';
    ctx.fillText(`VISION STEP: ${stepText.slice(0, 44)}`, px(8), footY + footH * 0.54);
  }
}
