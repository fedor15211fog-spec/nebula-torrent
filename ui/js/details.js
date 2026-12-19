/* ==========================================================================
   NEBULA TORRENT — details drawer (files / peers / trackers / piece map)
   ========================================================================== */
(function () {
  'use strict';
  var NB = window.NB;
  var S = NB.S;
  var $ = NB.$, $$ = NB.$$, setText = NB.setText, setHTML = NB.setHTML, setClass = NB.setClass, setStyle = NB.setStyle, setAttr = NB.setAttr;
  var esc = NB.escapeHtml, fmtBytes = NB.fmtBytes, fmtSpeed = NB.fmtSpeed, fmtEta = NB.fmtEta, fmtPct = NB.fmtPct, icon = NB.icon;

  var pieceEls = null;
  var pieceCls = null;

  function moveInk(btn, ink) {
    if (!btn || !ink) return;
    var parent = btn.parentElement;
    var pr = parent.getBoundingClientRect();
    var br = btn.getBoundingClientRect();
    ink.style.width = br.width + 'px';
    ink.style.transform = 'translateX(' + (br.left - pr.left) + 'px)';
  }
  NB.moveInk = moveInk;

  // ========================================================================
  // open / close
  // ========================================================================
  NB.openDetails = function (id) {
    S.detailsOpen = true;
    S.details = null;
    S.detBodyKey = '';
    S.detailsKey = '';
    pieceEls = null; pieceCls = null;
    $('#app').classList.add('details-open');
    $('#details').setAttribute('aria-hidden', 'false');
    NB.renderDetailsHeader();
    setHTML($('#detBody'), '<div class="det-empty">Загружаем детали…</div>');
    NB.refreshDetails();
    // re-position tab ink now that layout exists
    requestAnimationFrame(function () {
      var active = $('.tab.is-active');
      if (active) moveInk(active, $('#tabInk'));
    });
    if (NB.graph) NB.graph.resize();
  };

  NB.closeDetails = function () {
    if (!S.detailsOpen && !S.selected) return;
    S.detailsOpen = false;
    S.selected = null;
    S.details = null;
    $('#app').classList.remove('details-open');
    $('#details').setAttribute('aria-hidden', 'true');
    S.cards.forEach(function (c) { setClass(c.el, 'is-selected', false); });
    if (NB.graph) NB.graph.resize();
  };

  NB.refreshDetails = function () {
    if (!S.detailsOpen || !S.selected) return;
    var id = S.selected;
    NB.api().details(id).then(function (d) {
      if (S.selected !== id || !S.detailsOpen) return;
      S.details = d || {};
      S.detailsKey = id;
      NB.renderDetBody();
    }).catch(function (err) {
      NB.reportError('details: ' + err);
    });
  };

  // ========================================================================
  // header (live from snapshot)
  // ========================================================================
  NB.renderDetailsHeader = function () {
    if (!S.selected) return;
    var card = S.cards.get(S.selected);
    if (!card || !card.data) return;
    var t = card.data;

    setText($('#detState'), NB.stateLabel(t.state) + (t.state === 'downloading' && t.eta > 0 ? ' · осталось ' + fmtEta(t.eta) : ''));
    setText($('#detName'), t.name);
    setAttr($('#detName'), 'title', t.name);

    var pct = Math.max(0, Math.min(1, t.progress || 0));
    NB.tweenNumber($('#detPct'), pct, function (v) { $('#detPct').textContent = fmtPct(v); }, 440);
    setStyle($('#detBar'), 'width', (pct * 100).toFixed(2) + '%');
    setClass($('#detBar').parentElement, 'is-downloading', t.state === 'downloading');
    setText($('#detSize'), t.has_metadata ? (fmtBytes(t.done) + ' / ' + fmtBytes(t.wanted)) : 'метаданные не получены');
    setText($('#detDown'), fmtSpeed(t.down));
    setText($('#detUp'), fmtSpeed(t.up));
    setText($('#detEta'), t.state === 'completed' || t.state === 'seeding' || !t.has_metadata ? '—' : fmtEta(t.eta));
    setText($('#detRatio'), (t.ratio || 0).toFixed(2));

    // pause button label
    var pauseHtml;
    if (t.state === 'paused') pauseHtml = icon('play') + '<span>Продолжить</span>';
    else pauseHtml = icon('pause') + '<span>Пауза</span>';
    setHTML($('#detTogglePause'), pauseHtml);
    setClass($('#detTogglePause'), 'is-on', t.state === 'paused');

    var modeBtn = $('#detMode');
    if (modeBtn) {
      var eff = t.auto_mode ? 'upload' : (t.mode || 'normal');
      var mlabel = eff === 'download' ? 'Только ↓' : (eff === 'upload' ? 'Только ↑' : 'Обычный');
      if (t.auto_mode) {
        var left = Math.max(0, (t.mode_until || 0) - ((S.snap && S.snap.ts) || (Date.now() / 1000)));
        mlabel += ' · ' + fmtEta(left);
      }
      setHTML(modeBtn, icon(eff === 'download' ? 'arrowDown' : (eff === 'upload' ? 'arrowUp' : 'swap')) + '<span>' + mlabel + '</span>');
      setClass(modeBtn, 'is-on', eff !== 'normal');
      setAttr(modeBtn, 'title', eff === 'download' ? 'Только скачивание — нажми, чтобы переключить'
        : (eff === 'upload' ? 'Только раздача — нажми, чтобы переключить' : 'Обычный режим — нажми, чтобы переключить'));
    }

    var seq = $('#detSeq');
    if (seq.checked !== !!t.sequential) seq.checked = !!t.sequential;

    var savePath = t.save_path || '';
    setText($('#detSavePath'), savePath || '—');
    setAttr($('#detSavePath'), 'title', savePath ? 'Открыть: ' + savePath : '');
    setText($('#detChangeFolder'), 'Изменить');

    renderPieceMap();
  };

  function renderPieceMap() {
    var wrap = $('#pieceMap');
    var d = S.details;
    var pieces = (d && d.pieces) || [];
    if (!pieces.length) {
      if (wrap.children.length) { wrap.innerHTML = ''; pieceEls = null; pieceCls = null; }
      return;
    }
    if (!pieceEls || pieceEls.length !== pieces.length) {
      var html = '';
      for (var i = 0; i < pieces.length; i++) html += '<i></i>';
      wrap.innerHTML = html;
      pieceEls = Array.prototype.slice.call(wrap.children);
      pieceCls = new Array(pieces.length);
    }
    for (var j = 0; j < pieces.length; j++) {
      var v = pieces[j];
      var cls = v >= 99.5 ? 'full' : (v > 0 ? 'on' : '');
      if (pieceCls[j] !== cls) { pieceCls[j] = cls; pieceEls[j].className = cls; }
    }
  }

  // ========================================================================
  // tabs
  // ========================================================================
  NB.setDetailsTab = function (tab) {
    S.detailsTab = tab;
    S.detBodyKey = '';
    $$('#detTabs .tab').forEach(function (b) {
      var on = b.dataset.tab === tab;
      b.classList.toggle('is-active', on);
      if (on) moveInk(b, $('#tabInk'));
    });
    NB.renderDetBody();
    NB.refreshDetails();
  };

  // ========================================================================
  // body
  // ========================================================================
  NB.renderDetBody = function () {
    var id = S.selected;
    if (!id) return;
    var card = S.cards.get(id);
    var t = card ? card.data : {};
    var d = S.details || {};
    var files = d.files || [], peers = d.peers || [], trackers = d.trackers || [];
    var tab = S.detailsTab;
    // Rebuild the pane only when its structure really changes.  Live values
    // (peers coming and going, speeds, progress, tracker statuses) are patched
    // in place — otherwise every poll re-inserts rows and restarts the rowIn
    // animation, which looks like files "blinking" in the list.
    var key = [id, tab, files.length, trackers.length, t.has_metadata ? 1 : 0].join('|');
    var body = $('#detBody');
    if (S.detBodyKey !== key) {
      S.detBodyKey = key;
      buildBody(body, tab, d, t);
    }
    if (tab === 'peers') syncPeers(body, peers, t);
    updateBodyLive(body, tab, d);

    setText($('#tabFilesCount'), String(files.length));
    setText($('#tabPeersCount'), String(peers.length));
    setText($('#tabTrackersCount'), String(trackers.length));
  };

  function buildBody(body, tab, d, t) {
    var html = '';
    var i;
    if (tab === 'files') {
      var files = d.files || [];
      if (!files.length) {
        html = '<div class="det-empty">' + (t.has_metadata
          ? 'В этом торренте нет файлов.'
          : 'Метаданные ещё не получены.<br>Как только найдётся пир и придёт .torrent-информация, здесь появится список файлов.') + '</div>';
      } else {
        for (i = 0; i < files.length; i++) {
          var f = files[i];
          html +=
            '<div class="file-row" data-index="' + i + '" style="--i:' + Math.min(i, 14) + '">' +
              '<button class="file-check" title="Скачивать / пропустить файл">' + icon('check') + '</button>' +
              '<div class="file-info">' +
                '<div class="file-name" title="' + esc(f.name) + '">' + esc(f.name) + '</div>' +
                '<div class="file-sub">' +
                  '<div class="mini-bar"><i></i></div>' +
                  '<span class="file-size">' + fmtBytes(f.size) + '</span>' +
                  '<span class="file-pct">0%</span>' +
                '</div>' +
              '</div>' +
            '</div>';
        }
      }
      body.innerHTML = html;
      return;
    }

    if (tab === 'peers') {
      var peers = d.peers || [];
      if (!peers.length) {
        html = peerEmptyHtml(t);
      } else {
        for (i = 0; i < peers.length; i++) html += peerRowHtml(peers[i], i);
      }
      body.innerHTML = html;
      return;
    }

    // trackers
    var trackers = d.trackers || [];
    if (!trackers.length) {
      html = '<div class="det-empty">Трекеров нет — поиск пиров идёт только через DHT и PEX.<br>Нажми «Трекеры» вверху, чтобы добавить рабочие публичные трекеры.</div>';
    } else {
      for (i = 0; i < trackers.length; i++) {
        var tr = trackers[i];
        var proto = tr.url.toLowerCase().indexOf('https://') === 0 ? 'TLS' : (tr.url.toLowerCase().indexOf('udp://') === 0 ? 'UDP' : 'HTTP');
        html +=
          '<div class="tracker-row" data-index="' + i + '" style="--i:' + Math.min(i, 14) + '" title="' + esc(tr.url) + '">' +
            '<span class="tracker-proto ' + (proto === 'TLS' ? 'tls' : '') + '">' + proto + '</span>' +
            '<span class="tracker-url">' + esc(tr.url) + '</span>' +
            '<span class="tracker-msg">' + esc(tr.message || '') + '</span>' +
            '<i class="dot ' + (tr.status === 'ok' ? 'green' : (tr.status === 'error' ? 'red' : 'amber')) + '"></i>' +
          '</div>';
      }
      html += '<div class="det-note">Зелёная точка — трекер ответил. Жёлтая — ещё не отвечал. Красная — ошибка или таймаут (попробуй «Трекеры» → добавить публичные и переанонсировать).</div>';
    }
    body.innerHTML = html;
  }

  function peerEmptyHtml(t) {
    return '<div class="det-empty">' + (t.has_metadata
      ? 'Пока ни одного подключённого пира.<br>Если торрент свежий — нажми «Трекеры», добавь публичные трекеры и переанонсируй.'
      : 'Пиров нет. Идёт поиск через DHT, трекеры и локальную сеть…') + '</div>';
  }

  function peerRowHtml(p, index) {
    var tags = '';
    for (var k = 0; k < (p.tags || []).length; k++) {
      var tg = p.tags[k];
      var cls = tg === 'seed' ? 'seed' : (tg === 'encrypted' ? 'enc' : (tg === 'uTP' ? 'utp' : ''));
      tags += '<span class="tag ' + cls + '">' + esc(tg) + '</span>';
    }
    return '<div class="peer-row" data-ip="' + esc(p.ip) + '" style="--i:' + Math.min(index, 14) + '">' +
      '<span class="peer-ip" title="' + esc(p.ip) + '">' + esc(p.ip) + '</span>' +
      '<span class="peer-client" title="' + esc(p.client) + '">' + esc(p.client) + '</span>' +
      '<span class="peer-tags">' + tags + '</span>' +
      '<span class="peer-speed"><span class="d">↓ 0 B/s</span> <span class="u">↑ 0 B/s</span></span>' +
    '</div>';
  }

  // Patch the peers pane in place: existing rows stay untouched (no animation
  // restart), new peers are appended, stale ones are removed.
  function syncPeers(body, peers, t) {
    var existing = {};
    var rows = [];
    for (var i = 0; i < body.children.length; i++) {
      var ch = body.children[i];
      if (ch.classList && ch.classList.contains('peer-row')) {
        existing[ch.dataset.ip] = ch;
        rows.push(ch);
      }
    }
    if (!peers.length) {
      if (rows.length || !body.querySelector('.det-empty')) body.innerHTML = peerEmptyHtml(t);
      return;
    }
    if (!rows.length) {
      var html = '';
      for (var n = 0; n < peers.length; n++) html += peerRowHtml(peers[n], n);
      body.innerHTML = html;
      return;
    }
    var seen = {};
    var frag = null;
    for (var j = 0; j < peers.length; j++) {
      var p = peers[j];
      seen[p.ip] = true;
      if (existing[p.ip]) continue;
      var tmp = document.createElement('div');
      tmp.innerHTML = peerRowHtml(p, Math.min(j, 14));
      if (!frag) frag = document.createDocumentFragment();
      frag.appendChild(tmp.firstChild);
    }
    if (frag) body.appendChild(frag);
    for (var r = 0; r < rows.length; r++) {
      if (!seen[rows[r].dataset.ip] && rows[r].parentNode === body) body.removeChild(rows[r]);
    }
  }

  function updateBodyLive(body, tab, d) {
    if (tab === 'files') {
      var files = d.files || [];
      var rows = body.children;
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row.classList || !row.classList.contains('file-row')) continue;
        var f = files[Number(row.dataset.index)];
        if (!f) continue;
        var on = f.priority > 0;
        var check = row.querySelector('.file-check');
        setClass(check, 'on', on);
        setClass(row, 'is-skipped', !on);
        var pct = Math.max(0, Math.min(1, f.progress || 0));
        setStyle(row.querySelector('.mini-bar i'), 'width', (pct * 100).toFixed(1) + '%');
        setText(row.querySelector('.file-pct'), on ? fmtPct(pct) : 'пропуск');
      }
      return;
    }
    if (tab === 'peers') {
      var peers = d.peers || [];
      var byIp = {};
      for (var j = 0; j < peers.length; j++) byIp[peers[j].ip] = peers[j];
      var prows = body.children;
      for (var r = 0; r < prows.length; r++) {
        var prow = prows[r];
        if (!prow.classList || !prow.classList.contains('peer-row')) continue;
        var p = byIp[prow.dataset.ip];
        if (!p) continue;
        var sp = prow.querySelector('.peer-speed');
        setHTML(sp, '<span class="d">↓ ' + fmtSpeed(p.down) + '</span> <span class="u">↑ ' + fmtSpeed(p.up) + '</span>');
      }
      return;
    }
    // trackers
    var trackers = d.trackers || [];
    var trows = body.children;
    for (var q = 0; q < trows.length; q++) {
      var trow = trows[q];
      if (!trow.classList || !trow.classList.contains('tracker-row')) continue;
      var tr = trackers[Number(trow.dataset.index)];
      if (!tr) continue;
      var dot = trow.querySelector('.dot');
      var st = tr.status || (tr.verified ? 'ok' : (tr.message ? 'error' : 'pending'));
      dot.className = 'dot ' + (st === 'ok' ? 'green' : (st === 'error' ? 'red' : 'amber'));
      var msg = trow.querySelector('.tracker-msg');
      var fallback = st === 'ok' ? 'работает' : (st === 'error' ? 'ошибка' : 'ожидание');
      setText(msg, tr.message ? String(tr.message).slice(0, 48) : fallback);
      setAttr(msg, 'title', tr.message || '');
    }
  }

  // file priority toggle (event delegation)
  NB.initDetailsInteractions = function () {
    $('#detBody').addEventListener('click', function (ev) {
      var btn = ev.target.closest('.file-check');
      if (!btn || !S.selected) return;
      var row = btn.closest('.file-row');
      var index = Number(row.dataset.index);
      var d = S.details; if (!d || !d.files) return;
      var f = d.files[index];
      if (!f) return;
      var next = f.priority > 0 ? 0 : 4;
      NB.call('set_file_priority', [S.selected, index, next], function () {
        f.priority = next;
        NB.refreshDetails();
      });
    });
  };
})();
