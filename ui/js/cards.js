/* ==========================================================================
   NEBULA TORRENT — snapshot application + torrent cards
   ========================================================================== */
(function () {
  'use strict';
  var NB = window.NB;
  var S = NB.S;
  var $ = NB.$, setText = NB.setText, setHTML = NB.setHTML, setClass = NB.setClass, setStyle = NB.setStyle, setAttr = NB.setAttr;
  var fmtBytes = NB.fmtBytes, fmtSpeed = NB.fmtSpeed, fmtEta = NB.fmtEta, fmtPct = NB.fmtPct, icon = NB.icon, esc = NB.escapeHtml;

  var RING_R = 24;
  var RING_C = 2 * Math.PI * RING_R;
  var DOWNLOAD_STATES = { downloading: 1, metadata: 1, checking: 1, queued: 1, allocating: 1 };
  var MODE_NEXT = { normal: 'download', download: 'upload', upload: 'normal' };

  function effectiveMode(t) {
    if (!t) return 'normal';
    return t.mode || 'normal';
  }

  function modeCaption(t) {
    var mode = effectiveMode(t);
    if (mode === 'download') return 'только загрузка';
    if (mode === 'upload') return 'только раздача';
    return '';
  }

  NB.injectSvgDefs = function () {
    var holder = document.createElement('div');
    holder.innerHTML =
      '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>' +
      '<linearGradient id="gradRing" x1="0%" y1="0%" x2="100%" y2="100%">' +
      '<stop offset="0%" stop-color="#8b5cf6"/><stop offset="55%" stop-color="#22d3ee"/><stop offset="100%" stop-color="#f0abfc"/>' +
      '</linearGradient></defs></svg>';
    document.body.appendChild(holder.firstChild);
  };

  NB.isDownloading = function (state) { return !!DOWNLOAD_STATES[state]; };

  // ========================================================================
  // snapshot entry point
  // ========================================================================
  NB.applySnapshot = function (snap, initial) {
    if (!snap) return;
    var prevSnap = S.snap;
    S.snap = snap;
    var list = snap.torrents || [];
    var seen = new Set();
    var fresh = [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      seen.add(t.id);
      var card = S.cards.get(t.id);
      if (!card) {
        card = NB.createCard(t, S.cards.size + fresh.length);
        S.cards.set(t.id, card);
        fresh.push(card);
      }
      NB.updateCard(card, t);
    }
    // remove cards that disappeared (removed from another place)
    S.cards.forEach(function (card, id) {
      if (!seen.has(id)) {
        card.el.remove();
        S.cards.delete(id);
        if (S.selected === id) NB.closeDetails();
      }
    });
    if (fresh.length) {
      // insert all fresh cards into DOM at right positions via applyView
      fresh.forEach(function (c) { $('#list').appendChild(c.el); });
    }
    NB.applyView(!initial && fresh.length === 0);
    NB.updateNavCounts();
    // events -> toasts
    var events = snap.events || [];
    for (var e = 0; e < events.length; e++) {
      var ev = events[e];
      if (ev.id > S.lastEventId) {
        if (S.booted) NB.toast(ev.kind || 'info', ev.title || '', ev.text || '');
        if (ev.id > S.lastEventId) S.lastEventId = ev.id;
      }
    }
    if (snap.last_event_id > S.lastEventId && !events.length) S.lastEventId = snap.last_event_id;
    if (NB.updateAchBadge) NB.updateAchBadge(snap.achievements);
    if (S.openModals && S.openModals.indexOf('achOverlay') !== -1 && NB.renderAchievements) NB.renderAchievements();
    NB.updateHero(snap);
    NB.updateStorage(snap.session || {});
    if (S.detailsOpen) NB.renderDetailsHeader();
  };

  // ========================================================================
  // session header widgets
  // ========================================================================
  NB.updateHero = function (snap) {
    var s = snap.session || {};
    var downEl = $('#globalDown'), downUnit = $('#globalDownUnit');
    var upEl = $('#globalUp'), upUnit = $('#globalUpUnit');
    NB.tweenNumber(downEl, s.down || 0, function (v) {
      var p = NB.splitSpeed(v);
      downEl.textContent = p[0]; downUnit.textContent = p[1];
    }, 450);
    NB.tweenNumber(upEl, s.up || 0, function (v) {
      var p = NB.splitSpeed(v);
      upEl.textContent = p[0]; upUnit.textContent = p[1];
    }, 450);
    setText($('#graphDown'), fmtSpeed(s.down || 0));
    setText($('#graphUp'), fmtSpeed(s.up || 0));

    var torrents = snap.torrents || [];
    var active = 0, downloaded = 0;
    for (var i = 0; i < torrents.length; i++) {
      if (NB.isDownloading(torrents[i].state)) active++;
      downloaded += torrents[i].done || 0;
    }
    setText($('#metaActive'), String(active));
    setText($('#metaDownloaded'), fmtBytes(downloaded));

    // titlebar chips
    var dhtChip = $('#tbDht'), portChip = $('#tbPort');
    var dhtOk = s.dht_running && (s.dht_nodes || 0) > 0;
    setHTML(dhtChip, '<i class="dot ' + (dhtOk ? 'green' : (s.dht_running ? 'amber' : 'red')) + '"></i>DHT <b>' + NB.fmtInt(s.dht_nodes || 0) + '</b>');
    dhtChip.classList.toggle('is-good', !!dhtOk);
    dhtChip.classList.toggle('is-warn', !!s.dht_running && !dhtOk);
    dhtChip.classList.toggle('is-bad', !s.dht_running);
    var portClass = !s.listening ? 'bad' : (s.port_mapped ? 'good' : 'warn');
    setHTML(portChip, '<i class="dot ' + (portClass === 'good' ? 'green' : (portClass === 'warn' ? 'amber' : 'red')) + '"></i>Порт <b>' + (s.port || '—') + '</b>');
    portChip.classList.toggle('is-good', portClass === 'good');
    portChip.classList.toggle('is-warn', portClass === 'warn');
    portChip.classList.toggle('is-bad', portClass === 'bad');

    // sidebar diag
    setText($('#diagDht'), NB.fmtInt(s.dht_nodes || 0) + ' узлов');
    $('#diagDhtDot').className = 'dot ' + (dhtOk ? 'green' : (s.dht_running ? 'amber' : 'red'));
    setText($('#diagPort'), (s.port || '—') + (s.port_mapped ? ' · открыт' : (s.listening ? ' · закрыт' : ' · нет')));
    $('#diagPortDot').className = 'dot ' + (portClass === 'good' ? 'green' : (portClass === 'warn' ? 'amber' : 'red'));
    setText($('#diagPeers'), NB.fmtInt(s.peers || 0));
    setText($('#diagIp'), s.external_ip || '—');
    setAttr($('#diagIp'), 'title', s.external_ip || 'внешний IP ещё не получен');

    // settings / diagnostics live widgets
    if (S.booted) {
      NB.updateDiagWidgets(s);
    }
    if (NB.graph) NB.graph.push(snap.history || []);
  };

  NB.updateStorage = function (s) {
    if (!s.disk_total) return;
    var used = s.disk_total - s.disk_free;
    var pct = Math.max(0, Math.min(100, (used / s.disk_total) * 100));
    setStyle($('#storageFill'), 'width', pct.toFixed(1) + '%');
    setText($('#diskFree'), fmtBytes(s.disk_free));
    setText($('#diskTotal'), fmtBytes(s.disk_total));
    setText($('#storagePath'), s.download_dir || '—');
    setAttr($('#storagePath'), 'title', s.download_dir || '');
  };

  // ========================================================================
  // cards
  // ========================================================================
  function ringIconName(state) {
    switch (state) {
      case 'downloading': return 'arrowDown';
      case 'seeding': return 'arrowUp';
      case 'completed': return 'check';
      case 'paused': return 'pause';
      case 'checking': case 'metadata': return 'spin';
      case 'error': return 'alert';
      default: return 'clock';
    }
  }

  NB.createCard = function (t, index) {
    var el = document.createElement('article');
    el.className = 'card enter';
    el.dataset.id = t.id;
    el.style.setProperty('--i', String(index));
    el.innerHTML =
      '<div class="ring">' +
        '<div class="ring-orbit"></div>' +
        '<svg viewBox="0 0 56 56"><circle class="ring-track" cx="28" cy="28" r="' + RING_R + '"></circle>' +
        '<circle class="ring-bar" cx="28" cy="28" r="' + RING_R + '" stroke-dasharray="' + RING_C.toFixed(2) + '" stroke-dashoffset="' + RING_C.toFixed(2) + '"></circle></svg>' +
        '<div class="ring-icon"></div>' +
      '</div>' +
      '<div class="card-main">' +
        '<div class="card-title-row"><div class="card-title"></div><span class="state-badge"></span></div>' +
        '<div class="card-sub"></div>' +
        '<div class="bar-row">' +
          '<div class="bar"><div class="bar-fill"></div><div class="bar-shine"></div><div class="bar-tip"></div></div>' +
          '<div class="card-pct">0%</div>' +
        '</div>' +
        '<div class="card-stats">' +
          '<span class="stat down">' + icon('down') + '<b class="st-down">0 B/s</b></span>' +
          '<span class="stat up">' + icon('up') + '<b class="st-up">0 B/s</b></span>' +
          '<span class="stat peers">' + icon('users') + '<b class="st-peers">0</b></span>' +
          '<span class="stat dim st-size">—</span>' +
        '</div>' +
      '</div>' +
      '<div class="card-side">' +
        '<canvas class="spark" width="176" height="60"></canvas>' +
        '<div class="card-actions">' +
          '<button class="icon-btn act-pause" title="Пауза">' + icon('pause') + '</button>' +
          '<button class="icon-btn act-mode" title="Режим передачи">' + icon('swap') + '</button>' +
          '<button class="icon-btn act-seq" title="Последовательная загрузка">' + icon('seq') + '</button>' +
          '<button class="icon-btn act-folder" title="Открыть папку">' + icon('folder') + '</button>' +
          '<button class="icon-btn danger act-remove" title="Удалить">' + icon('trash') + '</button>' +
        '</div>' +
      '</div>';

    var card = {
      id: t.id,
      el: el,
      data: null,
      hist: [],
      els: {
        ringBar: $('.ring-bar', el),
        ringIcon: $('.ring-icon', el),
        title: $('.card-title', el),
        badge: $('.state-badge', el),
        sub: $('.card-sub', el),
        barFill: $('.bar-fill', el),
        barTip: $('.bar-tip', el),
        pct: $('.card-pct', el),
        down: $('.st-down', el),
        up: $('.st-up', el),
        peers: $('.st-peers', el),
        size: $('.st-size', el),
        spark: $('.spark', el),
        actMode: $('.act-mode', el),
        actPause: $('.act-pause', el),
        actSeq: $('.act-seq', el),
        actFolder: $('.act-folder', el),
        actRemove: $('.act-remove', el)
      }
    };

    // entrance animation cleanup so :hover transform works afterwards
    el.addEventListener('animationend', function onEnd(ev) {
      if (ev.animationName === 'cardIn') {
        el.classList.remove('enter');
        el.removeEventListener('animationend', onEnd);
      }
    });

    el.addEventListener('click', function (ev) {
      if (ev.target.closest('button')) return;
      NB.selectCard(t.id);
    });

    card.els.actPause.addEventListener('click', function (ev) {
      ev.stopPropagation();
      NB.togglePause(t.id);
    });
    card.els.actMode.addEventListener('click', function (ev) {
      ev.stopPropagation();
      NB.cycleMode(t.id);
    });
    card.els.actSeq.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var cur = S.cards.get(t.id);
      if (!cur) return;
      NB.call('set_sequential', [t.id, !cur.data.sequential], function () { NB.pollSoon(80); });
    });
    card.els.actFolder.addEventListener('click', function (ev) {
      ev.stopPropagation();
      NB.call('reveal_path', [t.save_path || '']);
    });
    card.els.actRemove.addEventListener('click', function (ev) {
      ev.stopPropagation();
      NB.openConfirm(t.id);
    });

    return card;
  };

  NB.updateCard = function (card, t) {
    var el = card.el, e = card.els;
    var prev = card.data || {};
    card.data = t;

    // --- state dependent visuals
    if (prev.state !== t.state) {
      el.dataset.state = t.state;
      e.badge.dataset.state = t.state;
      setText(e.badge, NB.stateLabel(t.state));
      setClass(e.badge, 'pulse', t.state === 'downloading' || t.state === 'metadata' || t.state === 'checking' || t.state === 'queued');
      setHTML(e.ringIcon, icon(ringIconName(t.state), (t.state === 'checking' || t.state === 'metadata') ? 'spin-icon' : ''));
      if ((t.state === 'completed' || t.state === 'seeding') && (prev.state === 'downloading' || prev.state === 'metadata' || prev.state === 'checking')) {
        if (!NB.REDUCED) {
          try {
            el.animate([
              { boxShadow: '0 0 0 0 rgba(52,211,153,0.0)' },
              { boxShadow: '0 0 0 5px rgba(52,211,153,0.32), 0 0 46px rgba(52,211,153,0.45)' },
              { boxShadow: '0 0 0 0 rgba(52,211,153,0.0)' }
            ], { duration: 1300, easing: 'ease-out' });
          } catch (err) {}
        }
      }
      // pause button icon
      setHTML(e.actPause, icon(t.state === 'paused' ? 'play' : 'pause'));
      setAttr(e.actPause, 'title', t.state === 'paused' ? 'Продолжить' : 'Пауза');
    }
    setClass(e.actSeq, 'is-on', !!t.sequential);
    var eff = effectiveMode(t);
    if (card.effMode !== eff) {
      card.effMode = eff;
      setHTML(e.actMode, icon(eff === 'download' ? 'arrowDown' : (eff === 'upload' ? 'arrowUp' : 'swap')));
      setAttr(e.actMode, 'title', 'Режим: ' + (eff === 'download' ? 'только загрузка' : (eff === 'upload' ? 'только раздача' : 'сбалансированный')));
    }
    setClass(e.actMode, 'is-on', eff !== 'normal');

    // --- title
    setText(e.title, t.name);
    setAttr(e.title, 'title', t.name);

    // --- subtitle line
    var parts = [];
    if (t.state === 'error') {
      parts.push('<span style="color:var(--red)">' + esc(t.error || 'ошибка') + '</span>');
    } else if (t.state === 'metadata') {
      parts.push('ищем пиров через DHT и трекеры…');
    } else if (t.state === 'checking') {
      parts.push('проверка частей ' + NB.fmtInt(t.verified_pieces) + ' / ' + NB.fmtInt(t.num_pieces));
    } else if (t.state === 'downloading') {
      parts.push('осталось <b>' + fmtEta(t.eta) + '</b>');
    } else if (t.state === 'paused') {
      parts.push('на паузе');
    } else if (t.state === 'completed') {
      parts.push('скачан полностью');
    } else if (t.state === 'seeding') {
      parts.push('раздаётся');
    }
    if (t.has_metadata) {
      var seeds = Math.max(t.seeds || 0, t.tracker_seeds || 0);
      parts.push('сидов <b>' + seeds + '</b>');
      parts.push('пиров <b>' + (t.peers || 0) + '</b>');
      parts.push('рейтинг <b>' + (t.ratio || 0).toFixed(2) + '</b>');
    }
    var modeCap = modeCaption(t);
    if (modeCap) parts.push('<span class="mode-tag ' + eff + '">' + esc(modeCap) + '</span>');
    if (t.state === 'downloading' && !t.peers) parts.push('<span class="hint">нет пиров — проверь трекеры</span>');
    setHTML(e.sub, parts.join('<span class="sep">·</span>'));

    // --- progress
    var pct = Math.max(0, Math.min(1, t.progress || 0));
    setStyle(e.barFill, 'width', (pct * 100).toFixed(2) + '%');
    setStyle(e.barTip, 'left', (pct * 100).toFixed(2) + '%');
    setStyle(e.ringBar, 'strokeDashoffset', (RING_C * (1 - pct)).toFixed(2));
    NB.tweenNumber(e.pct, pct, function (v) { e.pct.textContent = fmtPct(v); }, 440);

    // --- stats
    setText(e.down, fmtSpeed(t.down || 0));
    setText(e.up, fmtSpeed(t.up || 0));
    setText(e.peers, String(t.peers || 0));
    setAttr(e.size, 'title', t.save_path || '');
    if (t.has_metadata) {
      setText(e.size, fmtBytes(t.done || 0) + ' / ' + fmtBytes(t.wanted || 0));
    } else {
      setText(e.size, 'размер неизвестен');
    }

    // --- sparkline history
    card.hist.push(t.down || 0);
    if (card.hist.length > NB.SPARK_SLOTS) card.hist.shift();
    NB.drawSpark(e.spark, card.hist, t.state);

    // selected state
    setClass(el, 'is-selected', S.selected === t.id);
  };

  // ========================================================================
  // filtering / sorting / FLIP reorder
  // ========================================================================
  function matchFilter(t, filter) {
    switch (filter) {
      case 'downloading': return !!DOWNLOAD_STATES[t.state];
      case 'seeding': return t.state === 'seeding';
      case 'completed': return t.state === 'completed' || t.state === 'seeding';
      case 'paused': return t.state === 'paused';
      default: return true;
    }
  }

  function matchSearch(t, q) {
    if (!q) return true;
    return (t.name || '').toLowerCase().indexOf(q) !== -1;
  }

  var COMPARATORS = {
    added: function (a, b) { return (b.added || 0) - (a.added || 0); },
    name: function (a, b) { return (a.name || '').localeCompare(b.name || '', 'ru'); },
    progress: function (a, b) { return (b.progress || 0) - (a.progress || 0); },
    down: function (a, b) { return (b.down || 0) - (a.down || 0); },
    size: function (a, b) { return (b.wanted || 0) - (a.wanted || 0); }
  };

  NB.applyView = function (animate) {
    var list = $('#list');
    var q = (S.search || '').trim().toLowerCase();
    var all = [];
    S.cards.forEach(function (c) { if (c.data) all.push(c); });
    var visible = all.filter(function (c) { return matchFilter(c.data, S.filter) && matchSearch(c.data, q); });
    var cmp = COMPARATORS[S.sort] || COMPARATORS.added;
    visible.sort(function (a, b) { return cmp(a.data, b.data); });

    var visSet = new Set(visible);
    // Is the DOM already in the exact desired state?  Re-appending nodes on
    // every poll would restart all CSS animations inside the cards and cause
    // needless layout work (visible as twitching/jank).
    var current = [];
    var displayDirty = false;
    for (var ci = 0; ci < list.children.length; ci++) {
      var cel = list.children[ci];
      var cid = cel.dataset.id;
      var card = S.cards.get(cid);
      if (!card) continue;
      if (visSet.has(card)) {
        current.push(card);
        if (cel.style.display === 'none') displayDirty = true;
      } else if (cel.style.display !== 'none') {
        displayDirty = true;
      }
    }
    var sameOrder = current.length === visible.length;
    if (sameOrder) {
      for (var oi = 0; oi < visible.length; oi++) {
        if (current[oi] !== visible[oi]) { sameOrder = false; break; }
      }
    }
    if (!sameOrder || displayDirty) {
      var first = new Map();
      if (animate && !NB.REDUCED) {
        current.forEach(function (c) { first.set(c, c.el.getBoundingClientRect().top); });
      }
      all.forEach(function (c) {
        if (!visSet.has(c) && c.el.style.display !== 'none') c.el.style.display = 'none';
      });
      var frag = document.createDocumentFragment();
      visible.forEach(function (c) {
        if (c.el.style.display === 'none') c.el.style.display = '';
        frag.appendChild(c.el);
      });
      list.appendChild(frag);
      if (first.size) {
        visible.forEach(function (c) {
          var oldTop = first.get(c);
          if (oldTop == null) return;
          var newTop = c.el.getBoundingClientRect().top;
          var dy = oldTop - newTop;
          if (Math.abs(dy) > 1.5) {
            try {
              var running = c.el._flipAnim;
              if (running) { try { running.cancel(); } catch (e2) {} }
              c.el._flipAnim = c.el.animate(
                [{ transform: 'translateY(' + dy + 'px)' }, { transform: 'translateY(0)' }],
                { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
              );
            } catch (err) {}
          }
        });
      }
    }

    // empty state
    var wrap = $('#listWrap');
    var isEmpty = visible.length === 0;
    wrap.classList.toggle('is-empty', isEmpty);
    if (isEmpty) NB.updateEmptyState(all.length === 0);
  };

  NB.updateEmptyState = function (noTorrentsAtAll) {
    var title = $('#emptyTitle'), text = $('#emptyText'), btn = $('#emptyAdd');
    if (noTorrentsAtAll) {
      setText(title, 'Пока пусто');
      text.innerHTML = 'Кинь сюда magnet-ссылку или .torrent — и начнём. <br>Или нажми <kbd>Ctrl N</kbd>.';
      btn.hidden = false;
    } else if (S.search) {
      setText(title, 'Ничего не найдено');
      setText(text, 'Попробуй изменить запрос или сбросить фильтр.');
      btn.hidden = true;
    } else {
      setText(title, 'Здесь пусто');
      setText(text, 'В этой категории пока нет торрентов.');
      btn.hidden = true;
    }
  };

  NB.updateNavCounts = function () {
    var counts = { all: 0, downloading: 0, seeding: 0, completed: 0, paused: 0 };
    S.cards.forEach(function (c) {
      var t = c.data; if (!t) return;
      counts.all++;
      if (DOWNLOAD_STATES[t.state]) counts.downloading++;
      if (t.state === 'seeding') counts.seeding++;
      if (t.state === 'completed' || t.state === 'seeding') counts.completed++;
      if (t.state === 'paused') counts.paused++;
    });
    NB.$$('.nav-count').forEach(function (node) {
      var key = node.dataset.count;
      var next = String(counts[key] == null ? 0 : counts[key]);
      if (node.textContent !== next) {
        node.textContent = next;
        if (key !== 'all' && next !== '0') {
          node.classList.remove('bump');
          void node.offsetWidth;
          node.classList.add('bump');
        }
      }
    });
  };

  // ========================================================================
  // actions
  // ========================================================================
  NB.togglePause = function (id) {
    var card = S.cards.get(id);
    if (!card || !card.data) return;
    var method = card.data.state === 'paused' ? 'resume' : 'pause';
    NB.call(method, [id], function () { NB.pollSoon(70); });
  };

  NB.cycleMode = function (id) {
    var card = S.cards.get(id);
    if (!card || !card.data) return;
    var cur = effectiveMode(card.data);
    var next = MODE_NEXT[cur] || 'normal';
    var labels = {
      normal: 'сбалансированный',
      download: 'только загрузка',
      upload: 'только раздача'
    };
    NB.call('set_torrent_mode', [id, next], function () {
      NB.toast('info', 'Режим: ' + labels[next], next === 'upload'
        ? 'Загрузка остановлена, торрент только раздаёт. Нажми ещё раз, чтобы вернуть сбалансированный режим.'
        : (next === 'download' ? 'Отдача остановлена, торрент только загружает.' : 'Снова качаем и раздаём — сбалансированный режим.'));
      NB.pollSoon(80);
      if (S.detailsOpen && S.selected === id) NB.refreshDetails();
    });
  };

  // Generic safe api call: shows toast on failure
  NB.call = function (method, args, onOk) {
    var p;
    try { p = NB.api()[method].apply(NB.api(), args || []); } catch (err) { NB.toast('error', 'Ошибка', String(err)); return; }
    p.then(function (res) {
      if (res && res.ok === false) {
        NB.toast('error', 'Не получилось', res.error || 'неизвестная ошибка');
      } else if (onOk) {
        onOk(res);
      }
    }).catch(function (err) {
      NB.toast('error', 'Ошибка', String((err && err.message) || err));
    });
  };

  // ========================================================================
  // selection
  // ========================================================================
  NB.selectCard = function (id) {
    if (!S.cards.has(id)) return;
    if (S.selected === id && S.detailsOpen) return;
    S.selected = id;
    S.cards.forEach(function (c) { setClass(c.el, 'is-selected', c.id === id); });
    NB.openDetails(id);
  };

  NB.removeCardAnimated = function (id) {
    var card = S.cards.get(id);
    if (!card) return;
    S.cards.delete(id);
    var el = card.el;
    if (NB.REDUCED) { el.remove(); NB.afterRemove(); return; }
    var h = el.offsetHeight;
    el.classList.add('leaving');
    var anim;
    try {
      anim = el.animate([
        { opacity: 1, transform: 'none', height: h + 'px', marginBottom: '10px', paddingTop: '15px', paddingBottom: '15px' },
        { opacity: 0, transform: 'translateX(36px) scale(0.96)', height: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }
      ], { duration: 340, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' });
    } catch (err) { el.remove(); NB.afterRemove(); return; }
    anim.onfinish = function () { el.remove(); NB.afterRemove(); };
  };

  NB.afterRemove = function () {
    NB.applyView(true);
    NB.updateNavCounts();
    NB.updateEmptyState(S.cards.size === 0);
  };
})();
