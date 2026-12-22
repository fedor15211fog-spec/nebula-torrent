/* ==========================================================================
   NEBULA TORRENT — boot, polling, window chrome, input wiring
   ========================================================================== */
(function () {
  'use strict';
  var NB = window.NB;
  var S = NB.S;
  var $ = NB.$, $$ = NB.$$, setClass = NB.setClass, setText = NB.setText, setAttr = NB.setAttr;

  // ========================================================================
  // polling
  // ========================================================================
  var pollTimer = 0;

  function poll() {
    if (S.polling || !S.booted) return;
    S.polling = true;
    NB.api().snapshot().then(function (snap) {
      NB.applySnapshot(snap);
      S.pollCount++;
      if (S.detailsOpen && S.selected && S.pollCount % 2 === 0) NB.refreshDetails();
      S.polling = false;
    }).catch(function () {
      S.polling = false;
    });
  }

  NB.pollSoon = function (ms) { setTimeout(poll, ms == null ? 100 : ms); };

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(poll, 500);
    poll();
  }

  // ========================================================================
  // boot
  // ========================================================================
  function boot() {
    if (S.booted) return;
    bridgeSeen = true;
    var bootSub = $('#bootSub');
    var say = function (t) { if (bootSub) bootSub.textContent = t; };
    var api = NB.api();
    if (!api || typeof api.bootstrap !== 'function') { say('нет связи с движком'); return; }
    say('запуск движка…');
    Promise.resolve().then(function () { return api.bootstrap(); }).then(function (res) {
      S.app = res.app || {};
      S.config = res.config || {};
      S.publicTrackers = res.public_trackers || [];
      S.graph = new NB.SpeedGraph($('#globalGraph'));
      NB.graph = S.graph;
      var snap = res.snapshot || {};
      S.lastEventId = snap.last_event_id || 0;
      S.booted = true;
      NB.applySnapshot(snap, true);
      requestAnimationFrame(function () {
        NB.positionNavPill();
        NB.updateEmptyState(S.cards.size === 0);
        var act = $('.tab.is-active');
        if (act) NB.moveInk(act, $('#tabInk'));
      });
      say('готово');

      // reveal
      $('#app').classList.add('is-ready');
      setTimeout(function () {
        $$('.card.enter').forEach(function (c) { c.classList.remove('enter'); });
      }, 1800);
      var bootNode = $('#boot');
      bootNode.classList.add('is-hidden');
      setTimeout(function () { if (bootNode.parentNode) bootNode.parentNode.removeChild(bootNode); }, 1000);
      startPolling();
    }).catch(function (err) {
      say('ошибка запуска: ' + ((err && err.message) || err));
      NB.reportError('boot failed: ' + ((err && err.stack) || err));
    });
  }

  var bridgeSeen = false;
  window.addEventListener('pywebviewready', function () { bridgeSeen = true; boot(); });

  // Opened directly in a browser (no Python backend)? Explain it and fall back
  // to a simulated engine so the interface can still be previewed.
  function startDemo() {
    if (bridgeSeen) return;
    if (!window.NB_DEMO) {
      var sub = $('#bootSub');
      if (sub) sub.textContent = 'движок не найден — запусти run.bat или python main.py';
      return;
    }
    window.pywebview = { api: window.NB_DEMO.createApi() };
    var banner = $('#demoBanner');
    if (banner) banner.hidden = false;
    boot();
  }

  function detectBridge() {
    if (/[?&]demo=1/.test(location.search)) { startDemo(); return; }
    function ready() {
      return !!(window.pywebview && window.pywebview.api && typeof window.pywebview.api.bootstrap === 'function');
    }
    if (window.pywebview) bridgeSeen = true;
    if (ready()) { setTimeout(boot, 30); return; }
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (window.pywebview) bridgeSeen = true;
      if (ready()) { clearInterval(timer); boot(); return; }
      if (tries >= 14 && !bridgeSeen) {
        // No pywebview object at all -> page was opened in a normal browser.
        clearInterval(timer);
        startDemo();
      } else if (tries >= 80) {
        // pywebview is present, but the bridge never became ready.
        clearInterval(timer);
        boot();
      }
    }, 150);
  }

  // ========================================================================
  // sidebar nav
  // ========================================================================
  NB.positionNavPill = function () {
    var active = $('#nav .nav-item.is-active');
    var pill = $('#navPill');
    if (!active || !pill) return;
    pill.style.transform = 'translateY(' + active.offsetTop + 'px)';
    pill.style.height = active.offsetHeight + 'px';
  };

  function setFilter(filter) {
    S.filter = filter;
    $$('#nav .nav-item').forEach(function (b) { b.classList.toggle('is-active', b.dataset.filter === filter); });
    NB.positionNavPill();
    NB.applyView(true);
  }

  // ========================================================================
  // window chrome
  // ========================================================================
  function toggleMax() {
    NB.api().win_toggle_max().then(function (r) {
      setClass($('#app'), 'is-maximized', !!(r && r.maximized));
      setTimeout(function () { if (NB.graph) NB.graph.resize(); }, 380);
    }).catch(function () {});
  }

  function initWindowChrome() {
    $('#winMin').addEventListener('click', function () { NB.api().win_minimize().catch(function () {}); });
    $('#winMax').addEventListener('click', toggleMax);
    $('#winClose').addEventListener('click', function () {
      NB.api().win_close().catch(function () {});
    });
    // never let the native drag handler steal clicks from the window buttons
    $('#titlebarActions').addEventListener('mousedown', function (e) { e.stopPropagation(); });
    $('#titlebar').addEventListener('dblclick', function (e) {
      if (e.target.closest('#titlebarActions')) return;
      toggleMax();
    });

    // edge resize handles
    var make = function (cls, dir) {
      var node = document.createElement('div');
      node.className = 'rz ' + cls;
      document.body.appendChild(node);
      node.addEventListener('mousedown', function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        NB.api().win_get_size().then(function (start) {
          var dpr = window.devicePixelRatio || 1;
          var sx = e.screenX, sy = e.screenY;
          var pending = null, raf = 0, lastSent = 0;
          var flush = function () {
            raf = 0;
            if (!pending) return;
            var now = performance.now();
            if (now - lastSent < 28) { raf = requestAnimationFrame(flush); return; }
            lastSent = now;
            var p = pending; pending = null;
            NB.api().win_resize(p.w, p.h).catch(function () {});
          };
          var move = function (ev) {
            var dx = (ev.screenX - sx) * dpr, dy = (ev.screenY - sy) * dpr;
            var w = start.width, h = start.height;
            if (dir.indexOf('e') !== -1) w = Math.max(1000, Math.round(start.width + dx));
            if (dir.indexOf('s') !== -1) h = Math.max(660, Math.round(start.height + dy));
            pending = { w: w, h: h };
            if (!raf) raf = requestAnimationFrame(flush);
          };
          var up = function () {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
            if (pending) { NB.api().win_resize(pending.w, pending.h).catch(function () {}); pending = null; }
            setTimeout(function () { if (NB.graph) NB.graph.resize(); NB.positionNavPill(); }, 220);
          };
          window.addEventListener('mousemove', move);
          window.addEventListener('mouseup', up);
        }).catch(function () {});
      });
    };
    make('rz-e', 'e');
    make('rz-s', 's');
    make('rz-se', 'se');
  }

  // ========================================================================
  // ripple
  // ========================================================================
  function initRipple() {
    $$('.btn-add, .btn-primary, .btn-ghost, .btn-danger, .btn-warn, .chip-btn, .tool-btn').forEach(function (node) {
      var cs = window.getComputedStyle(node);
      if (cs.position === 'static') node.style.position = 'relative';
      if (cs.overflow !== 'hidden') node.style.overflow = 'hidden';
      NB.attachRipple(node);
    });
  }

  // ========================================================================
  // input wiring
  // ========================================================================
  function initEvents() {
    // add buttons
    $('#btnAdd').addEventListener('click', NB.openAdd);
    $('#emptyAdd').addEventListener('click', NB.openAdd);
    $('#btnAch').addEventListener('click', NB.openAchievements);
    $('#btnSettings').addEventListener('click', NB.openSettings);
    $('#btnDiag').addEventListener('click', NB.openDiag);

    // nav
    $('#nav').addEventListener('click', function (e) {
      var b = e.target.closest('.nav-item');
      if (b) setFilter(b.dataset.filter);
    });

    // search
    var searchInput = $('#search');
    var searchClear = $('#searchClear');
    var onSearch = NB.debounce(function () {
      S.search = searchInput.value || '';
      searchClear.hidden = !S.search;
      NB.applyView(true);
    }, 110);
    searchInput.addEventListener('input', onSearch);
    searchClear.addEventListener('click', function () {
      searchInput.value = '';
      S.search = '';
      searchClear.hidden = true;
      NB.applyView(true);
      searchInput.focus();
    });

    // sort
    $('#sort').addEventListener('change', function () {
      S.sort = this.value;
      NB.applyView(true);
    });

    // pause / resume all
    $('#btnPauseAll').addEventListener('click', function () {
      var ids = [];
      S.cards.forEach(function (c) {
        if (c.data && c.data.state !== 'paused' && c.data.state !== 'completed') ids.push(c.id);
      });
      if (!ids.length) { NB.toast('info', 'Нечего ставить на паузу', ''); return; }
      Promise.all(ids.map(function (id) { return NB.api().pause(id).catch(function () {}); })).then(function () {
        NB.toast('info', 'Пауза для ' + ids.length + ' торрентов', '');
        NB.pollSoon(70);
      });
    });
    $('#btnResumeAll').addEventListener('click', function () {
      var ids = [];
      S.cards.forEach(function (c) { if (c.data && c.data.state === 'paused') ids.push(c.id); });
      if (!ids.length) { NB.toast('info', 'Нет торрентов на паузе', ''); return; }
      Promise.all(ids.map(function (id) { return NB.api().resume(id).catch(function () {}); })).then(function () {
        NB.toast('info', 'Продолжаем ' + ids.length + ' торрентов', '');
        NB.pollSoon(70);
      });
    });

    // details drawer
    $('#detClose').addEventListener('click', NB.closeDetails);
    $('#detTogglePause').addEventListener('click', function () { if (S.selected) NB.togglePause(S.selected); });
    $('#detMode').addEventListener('click', function () { if (S.selected) NB.cycleMode(S.selected); });
    $('#detFolder').addEventListener('click', function () {
      var c = S.selected && S.cards.get(S.selected);
      if (c && c.data) NB.call('reveal_path', [c.data.save_path || '']);
    });
    $('#detSavePath').addEventListener('click', function () {
      var c = S.selected && S.cards.get(S.selected);
      if (c && c.data && c.data.save_path) NB.call('reveal_path', [c.data.save_path]);
    });
    $('#detChangeFolder').addEventListener('click', function () {
      var id = S.selected;
      if (!id) return;
      var c = S.cards.get(id);
      var cur = (c && c.data && c.data.save_path) || S.config.download_dir || '';
      NB.api().pick_folder(cur).then(function (res) {
        if (!res || !res.ok) {
          NB.toast('error', 'Не получилось выбрать папку', (res && res.error) || '');
          return;
        }
        if (!res.path || res.path === cur) return;
        NB.call('set_save_path', [id, res.path], function () {
          NB.toast('info', 'Папка загрузки изменена', 'Файлы перемещаются в: ' + res.path + '. Перемещение идёт в фоне.');
          NB.pollSoon(150);
          NB.refreshDetails();
        });
      }).catch(function (err) { NB.toast('error', 'Ошибка', String((err && err.message) || err)); });
    });
    $('#detRecheck').addEventListener('click', function () {
      if (!S.selected) return;
      NB.call('recheck', [S.selected], function () {
        NB.toast('info', 'Проверка файлов запущена', 'Хеши пересчитываются, прогресс может на секунду сброситься.');
        NB.pollSoon(150);
      });
    });
    $('#detBoost').addEventListener('click', function () {
      var id = S.selected;
      if (!id) return;
      NB.api().boost_trackers(id).then(function (res) {
        if (res && res.ok) {
          NB.toast('info', res.added ? 'Добавлено публичных трекеров: ' + res.added : 'Все публичные трекеры уже добавлены',
            'Отправлен переанонс. Новые пиры обычно подтягиваются за 10–60 секунд.');
          NB.pollSoon(150);
          NB.refreshDetails();
        } else {
          NB.toast('error', 'Не получилось', (res && res.error) || '');
        }
      }).catch(function (err) { NB.toast('error', 'Ошибка', String(err)); });
    });
    $('#detRemove').addEventListener('click', function () {
      if (S.selected) NB.openConfirm(S.selected);
    });
    $('#detSeq').addEventListener('change', function () {
      if (!S.selected) return;
      var on = this.checked;
      NB.call('set_sequential', [S.selected, on], function () {
        NB.pollSoon(60);
      });
    });
    $('#detTabs').addEventListener('click', function (e) {
      var b = e.target.closest('.tab');
      if (b && b.dataset.tab !== S.detailsTab) NB.setDetailsTab(b.dataset.tab);
    });

    // re-position inks after fonts/layout settle
    window.addEventListener('resize', NB.debounce(function () {
      NB.positionNavPill();
      var act = $('.tab.is-active');
      if (act) NB.moveInk(act, $('#tabInk'));
      var ma = $('#addTabs .mtab.is-active');
      if (ma) NB.moveInk(ma, $('#mtabInk'));
    }, 90));
  }

  // ========================================================================
  // keyboard shortcuts
  // ========================================================================
  function initKeyboard() {
    window.addEventListener('keydown', function (e) {
      var target = e.target;
      var inField = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.isContentEditable);
      if (e.key === 'Escape') {
        if (NB.closeTopModal && NB.closeTopModal()) return;
        if (S.detailsOpen) NB.closeDetails();
        else if (inField && target.blur) target.blur();
        return;
      }
      if (e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (e.code === 'KeyN') { e.preventDefault(); NB.openAdd(); return; }
        if (e.code === 'KeyF') { e.preventDefault(); var s = $('#search'); s.focus(); s.select(); return; }
        if (e.code === 'Comma') { e.preventDefault(); NB.openSettings(); return; }
      }
      if (inField) return;
      if (e.code === 'Space' && S.selected) { e.preventDefault(); NB.togglePause(S.selected); }
      if (e.key === 'Delete' && S.selected) { e.preventDefault(); NB.openConfirm(S.selected); }
    });
  }

  // ========================================================================
  // init
  // ========================================================================
  function initStatic() {
    NB.injectSvgDefs();
    NB.initStars();
    NB.initDetailsInteractions();
    NB.initModals();
    NB.initDnD();
    initWindowChrome();
    initRipple();
    initEvents();
    initKeyboard();
    NB.positionNavPill();
    detectBridge();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initStatic);
  else initStatic();
})();
