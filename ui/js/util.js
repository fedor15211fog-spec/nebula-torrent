/* ==========================================================================
   NEBULA TORRENT — frontend shared helpers (window.NB namespace)
   ========================================================================== */
(function () {
  'use strict';

  var NB = window.NB = {};

  // ---------- dom ----------
  NB.$ = function (sel, root) { return (root || document).querySelector(sel); };
  NB.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  NB.api = function () { return window.pywebview.api; };
  NB.clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };

  NB.REDUCED = false;
  try { NB.REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  NB.setText = function (node, text) {
    if (!node) return;
    if (node._text !== text) { node._text = text; node.textContent = text; }
  };
  NB.setHTML = function (node, html) {
    if (!node) return;
    if (node._html !== html) { node._html = html; node.innerHTML = html; }
  };
  NB.setClass = function (node, cls, on) { if (node) node.classList.toggle(cls, !!on); };
  NB.setStyle = function (node, prop, val) {
    if (!node) return;
    var k = '_s_' + prop;
    if (node[k] !== val) { node[k] = val; node.style[prop] = val; }
  };
  NB.setAttr = function (node, attr, val) {
    if (!node) return;
    var k = '_a_' + attr;
    if (node[k] !== val) { node[k] = val; if (val == null) node.removeAttribute(attr); else node.setAttribute(attr, val); }
  };
  NB.debounce = function (fn, ms) {
    var t = 0;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  };
  NB.rafThrottle = function (fn) {
    var scheduled = false, lastArgs = null;
    return function () {
      lastArgs = arguments;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(function () { scheduled = false; fn.apply(null, lastArgs); });
    };
  };
  NB.escapeHtml = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };

  // ---------- formatters ----------
  NB.fmtBytes = function (n, digits) {
    n = Number(n) || 0;
    if (n < 1024) return Math.round(n) + ' B';
    var units = ['KB', 'MB', 'GB', 'TB', 'PB'];
    var i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
    var d = digits == null ? (n >= 100 ? 0 : 1) : digits;
    return n.toFixed(d) + ' ' + units[i];
  };

  NB.splitSpeed = function (bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return [String(Math.round(n)), 'B/s'];
    var units = ['KB/s', 'MB/s', 'GB/s'];
    var i = -1, v = n;
    do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
    return [v.toFixed(v >= 100 ? 0 : 1), units[i]];
  };

  NB.fmtSpeed = function (b) {
    var p = NB.splitSpeed(b);
    return p[0] + ' ' + p[1];
  };

  NB.fmtEta = function (sec) {
    if (sec == null || sec < 0) return '—';
    sec = Math.round(sec);
    if (sec < 60) return '00:' + String(sec).padStart(2, '0');
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h > 0 ? String(h).padStart(2, '0') + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  };

  NB.fmtPct = function (p) {
    p = Number(p) || 0;
    if (p >= 0.9995) return '100%';
    return (p * 100).toFixed(1) + '%';
  };

  NB.fmtInt = function (n) {
    n = Math.round(Number(n) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  };

  NB.fmtDur = function (sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    if (sec < 60) return sec + ' с';
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m < 60) return s ? m + ' мин ' + s + ' с' : m + ' мин';
    var h = Math.floor(m / 60), mm = m % 60;
    return mm ? h + ' ч ' + mm + ' мин' : h + ' ч';
  };

  // Smoothly tweens a number on an element. render(value) is called each frame.
  NB.tweenNumber = function (el, target, render, duration) {
    if (!el) return;
    target = Number(target) || 0;
    duration = duration == null ? 420 : duration;
    var from = el._tweenVal == null ? target : el._tweenVal;
    if (el._tweenRaf) cancelAnimationFrame(el._tweenRaf);
    if (NB.REDUCED || from === target) {
      el._tweenVal = target;
      render(target);
      return;
    }
    var start = performance.now();
    var step = function (now) {
      var t = Math.max(0, Math.min(1, (now - start) / duration));
      var e = 1 - Math.pow(1 - t, 3);
      var cur = from + (target - from) * e;
      el._tweenVal = cur;
      render(cur);
      if (t < 1) el._tweenRaf = requestAnimationFrame(step);
      else { el._tweenVal = target; el._tweenRaf = 0; render(target); }
    };
    el._tweenRaf = requestAnimationFrame(step);
  };

  // ---------- icons ----------
  NB.ICONS = {
    pause: '<path d="M9 6v12M15 6v12"/>',
    play: '<path d="M8 5.5l11 6.5-11 6.5z"/>',
    down: '<path d="M12 4v14m0 0l-5-5m5 5l5-5"/>',
    up: '<path d="M12 20V6m0 0l-5 5m5-5l5 5"/>',
    check: '<path d="M5 12.5l4.2 4.2L19 7"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.8M17.5 14.2A5 5 0 0 1 20.5 19"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>',
    folder: '<path d="M4 7a2 2 0 0 1 2-2h3.5l2 2H18a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
    refresh: '<path d="M19 12a7 7 0 1 1-2.1-5M19 4v4h-4"/>',
    bolt: '<path d="M13 3L5 13h5l-1 8 8-10h-5z"/>',
    seq: '<path d="M4 7h10M4 12h7M4 17h4M17 9l3 3-3 3"/>',
    x: '<path d="M7 7l10 10M17 7L7 17"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.5"/>',
    ok: '<path d="M5 12.5l4.2 4.2L19 7"/>',
    file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14 0 18M12 3c-3 3.5-3 14 0 18"/>',
    spin: '<path d="M12 3a9 9 0 1 0 9 9"/>',
    arrowDown: '<path d="M12 5v13m0 0l-5-5m5 5l5-5"/>',
    arrowUp: '<path d="M12 19V6m0 0l-5 5m5-5l5 5"/>',
    swap: '<path d="M4 9h13m0 0l-3-3m3 3l-3 3M20 15H7m0 0l3-3m-3 3l3 3"/>',
    metadata: '<circle cx="12" cy="12" r="8.5" stroke-dasharray="3 4"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    trophy: '<path d="M8 4h8v3.2a4 4 0 0 1-8 0z"/><path d="M8 5.2H5.2v1.2A3.2 3.2 0 0 0 8.2 9.5M16 5.2h2.8v1.2a3.2 3.2 0 0 1-3 3.1"/><path d="M12 11.2v4.3M8.5 20h7M9.5 15.5h5v4.5h-5z"/>'
  };

  NB.icon = function (name, cls) {
    return '<svg viewBox="0 0 24 24"' + (cls ? ' class="' + cls + '"' : '') + '>' + (NB.ICONS[name] || '') + '</svg>';
  };

  NB.STATE_LABEL = {
    downloading: 'Скачивание',
    seeding: 'Раздача',
    completed: 'Завершён',
    paused: 'Пауза',
    checking: 'Проверка',
    metadata: 'Метаданные',
    queued: 'В очереди',
    error: 'Ошибка'
  };
  NB.stateLabel = function (s) { return NB.STATE_LABEL[s] || 'Ожидание'; };

  // ---------- toasts ----------
  NB.toast = function (kind, title, text) {
    var wrap = NB.$('#toasts');
    if (!wrap) return;
    var icons = { good: 'ok', success: 'ok', warn: 'alert', error: 'alert', info: 'info', achieve: 'trophy' };
    var isAch = kind === 'achieve';
    var node = document.createElement('div');
    node.className = 'toast ' + kind;
    node.innerHTML =
      '<div class="toast-icon">' + NB.icon(icons[kind] || 'info') + '</div>' +
      '<div class="toast-content">' +
        (isAch ? '<div class="toast-kicker">Достижение открыто</div>' : '') +
        '<div class="toast-title">' + NB.escapeHtml(title) + '</div>' +
        (text ? '<div class="toast-text">' + NB.escapeHtml(text) + '</div>' : '') + '</div>' +
      '<div class="toast-progress run"></div>';
    wrap.appendChild(node);
    var kill = function () {
      if (node._dead) return;
      node._dead = true;
      node.classList.add('out');
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 340);
    };
    node.addEventListener('click', kill);
    setTimeout(kill, isAch ? 8000 : 5000);
    // keep at most 5 toasts
    while (wrap.children.length > 5) wrap.removeChild(wrap.firstChild);
  };

  // ---------- ripple for buttons ----------
  NB.attachRipple = function (node) {
    node.addEventListener('click', function (e) {
      var rect = node.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height);
      var span = document.createElement('span');
      span.className = 'ripple';
      span.style.width = span.style.height = size + 'px';
      span.style.left = (e.clientX - rect.left - size / 2) + 'px';
      span.style.top = (e.clientY - rect.top - size / 2) + 'px';
      node.appendChild(span);
      setTimeout(function () { if (span.parentNode) span.parentNode.removeChild(span); }, 650);
    });
  };

  // ---------- global state ----------
  NB.S = {
    booted: false,
    app: {},
    config: {},
    snap: null,
    cards: new Map(),
    selected: null,
    details: null,
    detailsOpen: false,
    detailsTab: 'files',
    detailsKey: '',
    detBodyKey: '',
    detailsTick: 0,
    filter: 'all',
    search: '',
    sort: 'added',
    lastEventId: 0,
    polling: false,
    pollCount: 0,
    addTab: 'magnet',
    addSavePath: '',
    pendingFiles: [],
    settingsDir: '',
    confirmId: null,
    bootTime: performance.now()
  };

  // ---------- JS error reporting to python log ----------
  function reportError(message) {
    try {
      if (window.pywebview && window.pywebview.api && window.pywebview.api.log_js) {
        window.pywebview.api.log_js('error', String(message)).catch(function () {});
      }
    } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    reportError((e.message || 'error') + ' @ ' + (e.filename || '') + ':' + (e.lineno || 0) + ':' + (e.colno || 0));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    reportError('unhandled rejection: ' + (r && r.message ? r.message : String(r)));
  });
  NB.reportError = reportError;
})();
