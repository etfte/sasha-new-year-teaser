(() => {
  const scene = document.getElementById('envelope-scene');
  const waxSeal = document.getElementById('wax-seal');
  const envelopeWrapper = document.getElementById('envelope-wrapper');
  const letterDeck = document.getElementById('letter-deck');
  const pages = Array.from(document.querySelectorAll('.letter-page'));
  const replayBtn = document.getElementById('replay-btn');
  const soundToggle = document.getElementById('sound-toggle');
  const fxLayer = document.getElementById('fx-layer') || document.body;

  // Public Google Apps Script Web App URL that forwards the status to Telegram Bot
  const IS_SILENT_PREVIEW = new URLSearchParams(window.location.search).get('silent') === '1';
  const WISH_WEBHOOK_URL = IS_SILENT_PREVIEW
    ? ''
    : 'https://script.google.com/macros/s/AKfycbyuRMTbuC7OG3tiIcFHkmZfqimtwIhpr3-LWJgbHgGh__ytuxN7YsgxEQiOBXyavtfZ/exec';

  const FINALE_PAGE_INDEX = 1;
  const OPEN_COUNT_STORAGE_KEY = 'sasha_ny2027_teaser_open_count_v1';
  const RESET_EPOCH_STORAGE_KEY = 'sasha_ny2027_teaser_reset_epoch_v1';

  let isOpen = false;
  let isAnimating = false;
  let currentIndex = 0;
  let hasReportedOpen = false;
  let hasReportedFinale = false;
  let hasReportedClose = false;
  const pageLoadedAtMs = Date.now();
  let openedAtMs = 0;
  let windImpulse = 0;
  let soundEnabled = true;
  let audioCtx = null;
  let rustleBuffer = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let lastFlipAt = 0;

  function getAudioContext() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function getRustleBuffer(ctx) {
    if (rustleBuffer) return rustleBuffer;
    const duration = 0.24;
    const length = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Smooth brown/pink blend so paper sounds warm & velvety without harsh hiss
      last = (last + 0.16 * white) / 1.16;
      data[i] = last * 2.6;
    }
    rustleBuffer = buffer;
    return rustleBuffer;
  }

  function playPaperRustle(intensity = 1) {
    if (!soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = getRustleBuffer(ctx);
    src.playbackRate.setValueAtTime(0.92 + Math.random() * 0.16, now);

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.Q.setValueAtTime(1.15, now);
    bandpass.frequency.setValueAtTime(640, now);
    bandpass.frequency.exponentialRampToValueAtTime(1280, now + 0.08);
    bandpass.frequency.exponentialRampToValueAtTime(780, now + 0.2);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(2200, now);

    const gain = ctx.createGain();
    const peak = 0.032 * intensity;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.038);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

    src.connect(bandpass);
    bandpass.connect(lowpass);
    lowpass.connect(gain);
    gain.connect(ctx.destination);

    src.start(now);
    src.stop(now + 0.22);
  }

  function playChime(notes = [523.25, 659.25, 783.99], volumeScale = 1) {
    if (!soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    notes.forEach((freq, i) => {
      const now = ctx.currentTime + i * 0.075;

      // Warm celesta fundamental + soft octave shimmer routed through a gentle lowpass filter
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, now);

      const oscMain = ctx.createOscillator();
      const gainMain = ctx.createGain();
      oscMain.type = 'triangle';
      oscMain.frequency.setValueAtTime(freq, now);

      const peak = 0.034 * volumeScale;
      gainMain.gain.setValueAtTime(0.0001, now);
      gainMain.gain.linearRampToValueAtTime(peak, now + 0.018);
      gainMain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);

      const oscOver = ctx.createOscillator();
      const gainOver = ctx.createGain();
      oscOver.type = 'sine';
      oscOver.frequency.setValueAtTime(freq * 2, now);
      gainOver.gain.setValueAtTime(0.0001, now);
      gainOver.gain.linearRampToValueAtTime(peak * 0.16, now + 0.014);
      gainOver.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

      oscMain.connect(gainMain);
      oscOver.connect(gainOver);
      gainMain.connect(filter);
      gainOver.connect(filter);
      filter.connect(ctx.destination);

      oscMain.start(now);
      oscOver.start(now);
      oscMain.stop(now + 1.0);
      oscOver.stop(now + 0.46);
    });
  }

  function spawnSealRipple(originX, originY) {
    const ring = document.createElement('span');
    ring.className = 'seal-ripple';
    ring.style.left = `${originX}px`;
    ring.style.top = `${originY}px`;
    fxLayer.appendChild(ring);

    const anim = ring.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.75)', opacity: 0.95 },
        { transform: 'translate(-50%, -50%) scale(2.45)', opacity: 0 }
      ],
      {
        duration: 680,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards'
      }
    );

    anim.onfinish = () => ring.remove();
  }

  function incrementOpenCount() {
    if (IS_SILENT_PREVIEW) return 1;
    try {
      const prev = parseInt(window.localStorage.getItem(OPEN_COUNT_STORAGE_KEY) || '0', 10) || 0;
      const next = prev + 1;
      window.localStorage.setItem(OPEN_COUNT_STORAGE_KEY, String(next));
      return next;
    } catch {
      return 1;
    }
  }

  function resetOpenCount() {
    try {
      window.localStorage.removeItem(OPEN_COUNT_STORAGE_KEY);
    } catch {}
  }

  function formatDurationRu(totalSec) {
    if (totalSec < 60) {
      return `${totalSec} сек`;
    }
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return secs > 0 ? `${mins} мин ${secs} сек` : `${mins} мин`;
  }

  function burstParticles(originX, originY, count = 18, customSymbols = null) {
    const symbols = customSymbols || ['✨', '❄️', '💛', '❤️', '⭐'];
    for (let i = 0; i < count; i++) {
      const el = document.createElement('span');
      el.className = 'spark-particle';
      el.textContent = symbols[i % symbols.length];
      el.style.left = `${originX}px`;
      el.style.top = `${originY}px`;
      fxLayer.appendChild(el);

      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const distance = 65 + Math.random() * 115;
      const dx = Math.cos(angle) * distance;
      const dy = Math.sin(angle) * distance - 25;
      const rot = (Math.random() - 0.5) * 260;

      const anim = el.animate(
        [
          { transform: 'translate(-50%, -50%) scale(0.4) rotate(0deg)', opacity: 1 },
          {
            transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1.1) rotate(${rot}deg)`,
            opacity: 0
          }
        ],
        {
          duration: 900 + Math.random() * 400,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          fill: 'forwards'
        }
      );

      anim.onfinish = () => el.remove();
    }
  }

  function updatePagesState() {
    pages.forEach((page, idx) => {
      page.classList.remove('is-active', 'is-flipped');

      if (idx < currentIndex) {
        page.classList.add('is-flipped');
      } else if (idx === currentIndex) {
        page.classList.add('is-active');
      }
    });

    scene.classList.toggle('is-finale', isOpen && currentIndex >= FINALE_PAGE_INDEX);
  }

  function detectDeviceLabel() {
    const ua = navigator.userAgent || '';
    const screenTag = `${Math.min(window.screen.width, window.screen.height)}×${Math.max(
      window.screen.width,
      window.screen.height
    )}`;
    let device = '🌐 Браузер';

    if (/iPhone/i.test(ua)) {
      device = `📱 iPhone (iOS) · ${screenTag}`;
    } else if (/iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      device = `📱 iPad (iPadOS) · ${screenTag}`;
    } else if (/Android/i.test(ua)) {
      device = /SM-|Samsung/i.test(ua)
        ? `📱 Samsung (Android) · ${screenTag}`
        : `📱 Android · ${screenTag}`;
    } else if (/Windows/i.test(ua)) {
      device = '💻 ПК (Windows)';
    } else if (/Macintosh|Mac OS/i.test(ua)) {
      device = '💻 Mac';
    }

    if (/Telegram/i.test(ua) || typeof window.TelegramWebviewProxy !== 'undefined') {
      device += ' · Telegram';
    }

    return device;
  }

  function resetAllLocalProgress() {
    resetOpenCount();
    if (!isOpen) {
      hasReportedOpen = false;
      openedAtMs = 0;
    } else if (!openedAtMs) {
      openedAtMs = Date.now();
    hasReportedClose = false;
    }
    hasReportedFinale = false;
    hasReportedClose = false;
  }

  // Sync with remote reset triggered from the Telegram Bot button
  async function syncRemoteResetEpoch() {
    if (!WISH_WEBHOOK_URL) return;
    try {
      const res = await fetch(WISH_WEBHOOK_URL, { method: 'GET', cache: 'no-store' });
      if (!res.ok) return;
      const info = await res.json();
      if (!info || !info.resetEpoch) return;

      const remoteEpoch = String(info.resetEpoch);
      const localEpoch = window.localStorage.getItem(RESET_EPOCH_STORAGE_KEY);
      if (localEpoch !== remoteEpoch) {
        if (localEpoch !== null || remoteEpoch !== '0') {
          resetAllLocalProgress();
        }
        window.localStorage.setItem(RESET_EPOCH_STORAGE_KEY, remoteEpoch);
      }
    } catch {}
  }

  function notifyStatusSilently(statusTitle, fallbackLabel, eventType = 'status') {
    if (!WISH_WEBHOOK_URL) return;
    const nowStr = new Date().toLocaleString('ru-RU');
    const device = detectDeviceLabel();
    const sentAt = `${nowStr}\n${device}`;
    const payload = JSON.stringify({
      type: eventType,
      text: `${statusTitle}\n\n🕒 ${sentAt}`,
      wish: fallbackLabel,
      device,
      source: 'Открытка для Саши · 2027',
      sentAt
    });

    fetch(WISH_WEBHOOK_URL, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: payload
    }).catch(() => {});
  }

  function openEnvelope() {
    if (isOpen || isAnimating) return;
    isOpen = true;
    isAnimating = true;
    currentIndex = 0;
    lastFlipAt = Date.now();
    updatePagesState();

    scene.classList.remove('is-closing', 'is-sealing', 'is-resetting');
    scene.classList.add('is-open', 'is-opening');

    const rect = waxSeal.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    spawnSealRipple(centerX, centerY);
    burstParticles(centerX, centerY, 22);
    windImpulse = 0.85;
    playPaperRustle(1.15);
    playChime([523.25, 659.25, 783.99, 1046.5], 0.95);

    openedAtMs = Date.now();
    hasReportedClose = false;

    if (!hasReportedOpen) {
      hasReportedOpen = true;
      const openCount = incrementOpenCount();
      if (openCount >= 2) {
        notifyStatusSilently(
          `🔁 Саша снова открыла открытку перечитать (уже ${openCount}-й раз)!`,
          `[Повторное чтение] Саша снова открыла открытку (уже ${openCount}-й раз)! 🔁`,
          'open'
        );
      } else {
        notifyStatusSilently(
          '🔓 Саша только что открыла новогодний конверт!',
          '[Статус] Саша только что открыла конверт! 🔓',
          'open'
        );
      }
    }

    window.setTimeout(() => {
      scene.classList.remove('is-opening');
      isAnimating = false;
    }, 660);
  }

  function closeEnvelope() {
    if (!isOpen || isAnimating) return;
    isAnimating = true;

    if (!hasReportedClose) {
      hasReportedClose = true;
      const startRef = openedAtMs || pageLoadedAtMs;
      const elapsedSec = Math.max(1, Math.round((Date.now() - startRef) / 1000));
      const durationStr = formatDurationRu(elapsedSec);
      const readSummary =
        currentIndex >= FINALE_PAGE_INDEX
          ? '✉️ Саша почитала и сложила письмо обратно в конверт!'
          : '✉️ Саша сложила письмо обратно в конверт!';
      notifyStatusSilently(
        `${readSummary}\n\n⏱ Время в открытке: ${durationStr}`,
        `[Статус] ${readSummary} (⏱ Время в открытке: ${durationStr})`,
        'status'
      );
    }

    // Phase 1 (0–320ms): active card shrinks & tucks inside rising pocket while flap stays open behind
    scene.classList.remove('is-opening', 'is-open', 'is-sealing', 'is-finale');
    scene.classList.add('is-closing');
    playPaperRustle(1.05);
    playChime([659.25, 523.25], 0.85);

    // Phase 2 (320–720ms): card is inside pocket, bring flap to front & fold shut + stamp wax seal
    window.setTimeout(() => {
      scene.classList.add('is-sealing');
    }, 320);

    // Silent reset once envelope is completely sealed
    window.setTimeout(() => {
      scene.classList.add('is-resetting');
      scene.classList.remove('is-closing', 'is-sealing');
      isOpen = false;
      currentIndex = 0;
      updatePagesState();
      void scene.offsetHeight;

      requestAnimationFrame(() => {
        scene.classList.remove('is-resetting');
        isAnimating = false;
      });
    }, 780);
  }

  function goToPage(index) {
    if (!isOpen || isAnimating) return;
    if (index < 0 || index >= pages.length || index === currentIndex) return;
    const now = Date.now();
    if (now - lastFlipAt < 260) return;

    windImpulse = index > currentIndex ? -2.4 : 2.1;
    lastFlipAt = now;
    currentIndex = index;
    updatePagesState();
    playPaperRustle(0.95);
    playChime(
      index >= FINALE_PAGE_INDEX ? [523.25, 659.25, 783.99, 1046.5] : [587.33, 783.99],
      index >= FINALE_PAGE_INDEX ? 0.95 : 0.65
    );

    if (index === FINALE_PAGE_INDEX) {
      const rect = scene.getBoundingClientRect();
      burstParticles(rect.left + rect.width / 2, rect.top + rect.height / 2, 20);

      if (!hasReportedFinale) {
        hasReportedFinale = true;
        const startRef = openedAtMs || pageLoadedAtMs;
        const elapsedSec = Math.max(1, Math.round((Date.now() - startRef) / 1000));
        const durationStr = formatDurationRu(elapsedSec);
        notifyStatusSilently(
          `❤️ Саша дочитала открытку до последней страницы!\n\n⏱ Пролистала за: ${durationStr}`,
          `[Статус] Саша дочитала открытку до конца! ❤️ (⏱ Пролистала за: ${durationStr})`
        );
      }
    }
  }

  // Click on wax seal or closed envelope opens it
  waxSeal.addEventListener('click', (e) => {
    e.stopPropagation();
    openEnvelope();
  });

  envelopeWrapper.addEventListener('click', () => {
    if (!isOpen) {
      openEnvelope();
    }
  });

  // Click on active page flips forward to Page 2
  pages.forEach((page, idx) => {
    page.addEventListener('click', (e) => {
      if (!isOpen || isAnimating) return;
      if (e.target.closest('button')) {
        return;
      }
      if (idx === currentIndex && currentIndex < FINALE_PAGE_INDEX) {
        goToPage(currentIndex + 1);
      }
    });
  });

  // Swipe navigation for touch devices
  letterDeck.addEventListener(
    'touchstart',
    (e) => {
      if (!isOpen || e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );

  letterDeck.addEventListener(
    'touchmove',
    (e) => {
      if (!isOpen || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        if (e.cancelable) e.preventDefault();
      }
    },
    { passive: false }
  );

  letterDeck.addEventListener(
    'touchend',
    (e) => {
      if (!isOpen || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
        if (dx < 0) {
          goToPage(currentIndex + 1);
        } else {
          goToPage(currentIndex - 1);
        }
      }
    },
    { passive: true }
  );

  replayBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeEnvelope();
  });

  // Sound toggle
  soundToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    soundEnabled = !soundEnabled;
    soundToggle.classList.toggle('is-muted', !soundEnabled);
    if (soundEnabled) {
      playChime([659.25, 880]);
    }
  });

  // Keyboard navigation (ignore when typing wish inside textarea/input)
  document.addEventListener('keydown', (e) => {
    if (e.target && e.target.closest && e.target.closest('textarea, input')) {
      return;
    }
    if (!isOpen && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openEnvelope();
      return;
    }
    if (!isOpen) return;
    if (e.key === 'ArrowRight' || e.key === ' ') {
      e.preventDefault();
      goToPage(currentIndex + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goToPage(currentIndex - 1);
    } else if (e.key === 'Escape') {
      closeEnvelope();
    }
  });

  // Snowfall + Crystalline Flakes + Card-Flip Breeze + Shooting Star (Retina-aware)
  const canvas = document.getElementById('snow-canvas');
  const ctx = canvas.getContext('2d');
  let particles = [];
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let finaleMix = 0;
  let shootingStar = null;
  let nextShootingStarAt = performance.now() + 3600;

  function spawnShootingStar(nowMs) {
    const fromLeft = Math.random() < 0.65;
    const startX = fromLeft
      ? viewW * (0.08 + Math.random() * 0.48)
      : viewW * (0.44 + Math.random() * 0.48);
    const startY = viewH * (0.05 + Math.random() * 0.22);
    const angle = fromLeft
      ? 0.32 + Math.random() * 0.18
      : Math.PI - (0.32 + Math.random() * 0.18);
    const distance = Math.min(viewW, 560) * (0.38 + Math.random() * 0.22);

    shootingStar = {
      startX,
      startY,
      vx: Math.cos(angle) * distance,
      vy: Math.sin(angle) * distance,
      tailLen: 68 + Math.random() * 44,
      angle,
      startedAt: nowMs,
      duration: 980 + Math.random() * 260
    };
  }

  function drawShootingStar(nowMs) {
    if (!shootingStar) {
      if (nowMs >= nextShootingStarAt) {
        spawnShootingStar(nowMs);
      }
      return;
    }

    const t = (nowMs - shootingStar.startedAt) / shootingStar.duration;
    if (t >= 1) {
      shootingStar = null;
      nextShootingStarAt = nowMs + 8500 + Math.random() * 4500;
      return;
    }

    // Smooth ease-out position & bell-curve fade
    const eased = 1 - Math.pow(1 - t, 1.65);
    const headX = shootingStar.startX + shootingStar.vx * eased;
    const headY = shootingStar.startY + shootingStar.vy * eased;
    const alpha = Math.sin(t * Math.PI) * 0.82;
    const curTail = shootingStar.tailLen * (0.45 + 0.55 * Math.sin(t * Math.PI));
    const tailX = headX - Math.cos(shootingStar.angle) * curTail;
    const tailY = headY - Math.sin(shootingStar.angle) * curTail;

    ctx.save();
    const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
    grad.addColorStop(0, 'rgba(246, 218, 148, 0)');
    grad.addColorStop(0.65, `rgba(248, 224, 166, ${(alpha * 0.38).toFixed(3)})`);
    grad.addColorStop(1, `rgba(255, 252, 242, ${alpha.toFixed(3)})`);

    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.45;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(headX, headY);
    ctx.stroke();

    // Soft starlight head spark
    ctx.fillStyle = `rgba(255, 252, 240, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(headX, headY, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function createParticles() {
    const count = Math.min(104, Math.floor((viewW * viewH) / 11800));
    particles = Array.from({ length: count }, (_, idx) => {
      const isWarmBokeh = idx % 10 === 0;
      const isCrystal = !isWarmBokeh && idx % 11 === 0;
      const isGold = !isWarmBokeh && !isCrystal && idx % 7 === 0;
      const isBokeh = !isWarmBokeh && !isCrystal && !isGold && idx % 9 === 0;
      return {
        x: Math.random() * viewW,
        y: Math.random() * viewH,
        r: isWarmBokeh
          ? 10 + Math.random() * 14
          : isCrystal
          ? 4.2 + Math.random() * 3.2
          : isBokeh
          ? 3.5 + Math.random() * 3.5
          : 1 + Math.random() * 2.1,
        speedY: isWarmBokeh
          ? 0.12 + Math.random() * 0.22
          : isCrystal
          ? 0.35 + Math.random() * 0.45
          : isBokeh
          ? 0.25 + Math.random() * 0.45
          : 0.4 + Math.random() * 0.95,
        drift: (Math.random() - 0.5) * 0.45,
        alpha: isWarmBokeh
          ? 0.06 + Math.random() * 0.08
          : isCrystal
          ? 0.2 + Math.random() * 0.22
          : isBokeh
          ? 0.1 + Math.random() * 0.14
          : 0.28 + Math.random() * 0.54,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.012,
        isWarmBokeh,
        isCrystal,
        isGold,
        isBokeh
      };
    });
  }

  function drawCrystal(x, y, radius, rotation, alpha, goldBlend) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    const g = Math.round(250 - goldBlend * 26);
    const b = Math.round(240 - goldBlend * 92);
    ctx.strokeStyle = `rgba(255, ${g}, ${b}, ${alpha + goldBlend * 0.12})`;
    ctx.lineWidth = 0.9 + goldBlend * 0.2;
    ctx.lineCap = 'round';

    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(0, -radius);
      ctx.lineTo(0, radius);
      ctx.stroke();

      // Tiny frost branches
      const bOffset = radius * 0.52;
      const bLen = radius * 0.32;
      ctx.beginPath();
      ctx.moveTo(-bLen * 0.7, -bOffset - bLen * 0.5);
      ctx.lineTo(0, -bOffset);
      ctx.lineTo(bLen * 0.7, -bOffset - bLen * 0.5);
      ctx.moveTo(-bLen * 0.7, bOffset + bLen * 0.5);
      ctx.lineTo(0, bOffset);
      ctx.lineTo(bLen * 0.7, bOffset + bLen * 0.5);
      ctx.stroke();

      ctx.rotate(Math.PI / 3);
    }
    ctx.restore();
  }

  function drawSnow(nowMs = performance.now()) {
    ctx.clearRect(0, 0, viewW, viewH);

    drawShootingStar(nowMs);

    const targetMix = isOpen && currentIndex >= FINALE_PAGE_INDEX ? 1 : 0;
    finaleMix += (targetMix - finaleMix) * 0.035;
    windImpulse *= 0.942;
    if (Math.abs(windImpulse) < 0.008) {
      windImpulse = 0;
    }

    for (const p of particles) {
      const depthFactor = p.isWarmBokeh ? 0.35 : p.isCrystal ? 1.2 : p.isBokeh ? 0.55 : 0.88;
      p.phase += 0.015;
      p.y += p.speedY * (1 - finaleMix * 0.18) - Math.abs(windImpulse) * 0.12 * depthFactor;
      p.x += p.drift + Math.sin(p.phase) * 0.35 + windImpulse * depthFactor;
      p.rot += p.rotSpeed + windImpulse * 0.011;

      const margin = p.isWarmBokeh ? 28 : 12;
      if (p.y > viewH + margin) {
        p.y = -margin;
        p.x = Math.random() * viewW;
      }
      if (p.x > viewW + margin) p.x = -margin;
      if (p.x < -margin) p.x = viewW + margin;

      if (p.isWarmBokeh) {
        const pulse = 0.78 + Math.sin(p.phase * 1.4) * 0.22;
        const bokehAlpha = p.alpha * pulse * (1 + finaleMix * 0.45);
        const bg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        bg.addColorStop(0, `rgba(255, 228, 162, ${bokehAlpha.toFixed(3)})`);
        bg.addColorStop(0.55, `rgba(246, 198, 108, ${(bokehAlpha * 0.45).toFixed(3)})`);
        bg.addColorStop(1, 'rgba(246, 198, 108, 0)');
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.isCrystal) {
        drawCrystal(p.x, p.y, p.r, p.rot, p.alpha, finaleMix);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (1 + finaleMix * 0.18), 0, Math.PI * 2);
        if (p.isGold) {
          const pulse = 0.7 + Math.sin(p.phase * 2) * 0.3;
          ctx.fillStyle = `rgba(246, 216, 140, ${Math.min(0.95, p.alpha * pulse + finaleMix * 0.22)})`;
        } else {
          // Smoothly warm snow ivory (255,250,240) toward golden candlelight (248,218,146) on Page 6
          const rCol = Math.round(255 - finaleMix * 7);
          const gCol = Math.round(250 - finaleMix * 32);
          const bCol = Math.round(240 - finaleMix * 94);
          const pulse = finaleMix > 0.05 ? 0.85 + Math.sin(p.phase * 1.8) * 0.15 * finaleMix : 1;
          ctx.fillStyle = `rgba(${rCol}, ${gCol}, ${bCol}, ${p.alpha * pulse})`;
        }
        ctx.fill();
      }
    }

    requestAnimationFrame(drawSnow);
  }

  function initNewYearCountdown() {
    const labelEl = document.getElementById('ny-countdown-label');
    const timeEl = document.getElementById('ny-countdown-time');
    if (!labelEl || !timeEl) return;

    const targetMs = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();
    const pad2 = (value) => String(value).padStart(2, '0');

    const renderCountdown = () => {
      const diffSeconds = Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
      if (diffSeconds <= 0) {
        labelEl.textContent = 'С Новым 2027 годом!';
        timeEl.textContent = '✨';
        return false;
      }

      const days = Math.floor(diffSeconds / 86400);
      const hours = Math.floor((diffSeconds % 86400) / 3600);
      const minutes = Math.floor((diffSeconds % 3600) / 60);
      const seconds = diffSeconds % 60;

      labelEl.textContent = 'До Нового года:';
      timeEl.textContent = `${days}д ${pad2(hours)}ч ${pad2(minutes)}м ${pad2(seconds)}с`;
      return true;
    };

    if (renderCountdown()) {
      const timerId = window.setInterval(() => {
        if (!renderCountdown()) {
          window.clearInterval(timerId);
        }
      }, 1000);
    }
  }

  resizeCanvas();
  createParticles();
  drawSnow();

  window.addEventListener('resize', () => {
    resizeCanvas();
    createParticles();
  });

  initNewYearCountdown();
  updatePagesState();
  syncRemoteResetEpoch();
})();
