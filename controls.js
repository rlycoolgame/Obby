// Keyboard, mouse and multi-touch input. Touch controls never disable the
// keyboard, so Bluetooth keyboards and desktop browsers keep working.

const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyC', 'ControlLeft', 'ControlRight', 'KeyM']);

export const DEFAULT_SETTINGS = {
  touchSize: 1, joystick: 'left', sensitivity: 1, quality: 'auto', sound: true,
};

export function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem('deathrun_settings') || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  localStorage.setItem('deathrun_settings', JSON.stringify(settings));
}

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
}

export class Controls {
  constructor(settings) {
    this.settings = settings;
    this.keys = {};
    this.touch = { x: 0, y: 0, sprint: false, jump: false, slide: false };
    this.jumpQueued = false;
    this.slideQueued = false;
    this.trapQueue = [];
    this.lookDX = 0;
    this.lookDY = 0;
    this.touchMode = isTouchDevice();
    this.stickPointer = null;
    this.lookPointer = null;
    this.bindKeyboard();
    this.bindMouse();
    if (this.touchMode) this.bindTouch();
    document.addEventListener('contextmenu', (e) => {
      if (e.target.closest('#gameCanvas, #touchControls')) e.preventDefault();
    });
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  bindKeyboard() {
    addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      this.keys[e.code] = true;
      if (e.code === 'Space' && !e.repeat) this.jumpQueued = true;
      if ((e.code === 'KeyC' || e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat) this.slideQueued = true;
      if (!e.repeat && /^Digit[0-9]$/.test(e.code)) {
        const n = e.code === 'Digit0' ? 9 : Number(e.code.slice(5)) - 1;
        this.trapQueue.push(n);
      }
      if (!e.repeat && e.code === 'Minus') this.trapQueue.push(10);
      if (!e.repeat && e.code === 'Equal') this.trapQueue.push(11);
    }, { passive: false });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
  }

  bindMouse() {
    const canvas = document.getElementById('gameCanvas');
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerType === 'touch') return;
      this.lookDX += (e.clientX - lastX) * this.settings.sensitivity;
      this.lookDY += (e.clientY - lastY) * this.settings.sensitivity;
      lastX = e.clientX;
      lastY = e.clientY;
    });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    canvas.addEventListener('pointercancel', () => { dragging = false; });
    canvas.addEventListener('wheel', (e) => {
      this.lookDY += e.deltaY * 0.02 * this.settings.sensitivity;
      e.preventDefault();
    }, { passive: false });
  }

  bindTouch() {
    document.body.classList.add('touch');
    const zone = document.getElementById('stickZone');
    const base = document.getElementById('stickBase');
    const knob = document.getElementById('stickKnob');
    const look = document.getElementById('lookZone');

    const moveStick = (e) => {
      const r = base.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const max = r.width * 0.32;
      const len = Math.hypot(dx, dy);
      if (len > max) { dx = dx / len * max; dy = dy / len * max; }
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      this.touch.x = dx / max;
      this.touch.y = dy / max;
    };

    zone.addEventListener('pointerdown', (e) => {
      if (this.stickPointer !== null) return;
      e.preventDefault();
      this.stickPointer = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      base.style.left = `${e.clientX - zone.getBoundingClientRect().left}px`;
      base.style.top = `${e.clientY - zone.getBoundingClientRect().top}px`;
      base.style.transform = 'translate(-50%, -50%)';
      moveStick(e);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickPointer) moveStick(e);
    });
    const endStick = (e) => {
      if (e.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.touch.x = this.touch.y = 0;
      knob.style.transform = 'translate(-50%, -50%)';
      base.style.left = '50%';
      base.style.top = '50%';
    };
    zone.addEventListener('pointerup', endStick);
    zone.addEventListener('pointercancel', endStick);

    look.addEventListener('pointerdown', (e) => {
      if (this.lookPointer !== null) return;
      this.lookPointer = e.pointerId;
      look.setPointerCapture(e.pointerId);
      this.lastLook = { x: e.clientX, y: e.clientY };
    });
    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointer) return;
      this.lookDX += (e.clientX - this.lastLook.x) * this.settings.sensitivity;
      this.lookDY += (e.clientY - this.lastLook.y) * this.settings.sensitivity;
      this.lastLook = { x: e.clientX, y: e.clientY };
    });
    const endLook = (e) => { if (e.pointerId === this.lookPointer) this.lookPointer = null; };
    look.addEventListener('pointerup', endLook);
    look.addEventListener('pointercancel', endLook);

    const hold = (id, key, queue) => {
      const el = document.getElementById(id);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        el.classList.add('pressed');
        this.touch[key] = true;
        if (queue) this[queue] = true;
      });
      const up = (e) => {
        e.preventDefault();
        el.classList.remove('pressed');
        this.touch[key] = false;
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    hold('jumpBtn', 'jump', 'jumpQueued');
    hold('slideBtn', 'slide', 'slideQueued');
    hold('sprintBtn', 'sprint');
  }

  poll() {
    const k = this.keys;
    let x = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0) + this.touch.x;
    let y = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0) - this.touch.y;
    const mag = Math.min(1, Math.hypot(x, y));
    const sprint = !!(k.ShiftLeft || k.ShiftRight || this.touch.sprint || mag > 0.92);
    const out = {
      x: Math.max(-1, Math.min(1, x)),
      y: Math.max(-1, Math.min(1, y)),
      sprint,
      jump: this.jumpQueued,
      slide: this.slideQueued,
      lookDX: this.lookDX,
      lookDY: this.lookDY,
      traps: this.trapQueue.splice(0),
    };
    this.jumpQueued = false;
    this.slideQueued = false;
    this.lookDX = 0;
    this.lookDY = 0;
    return out;
  }
}
