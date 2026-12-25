/* ==========================================================================
   NEBULA TORRENT — modals: add / settings / diagnostics / confirm / drop
   ========================================================================== */
(function () {
  'use strict';
  var NB = window.NB;
  var S = NB.S;
  var $ = NB.$, $$ = NB.$$, setText = NB.setText, setHTML = NB.setHTML, setClass = NB.setClass, setStyle = NB.setStyle, setAttr = NB.setAttr;
  var esc = NB.escapeHtml, fmtBytes = NB.fmtBytes, fmtSpeed = NB.fmtSpeed, icon = NB.icon;

  // ========================================================================
  // generic modal helpers
  // ========================================================================
  NB.openModal = function (id) {
    var ov = document.getElementById(id);
    if (!ov) return;
    ov.hidden = false;
    void ov.offsetWidth;
    ov.classList.add('is-open');
    S.openModals = S.openModals || [];
    if (S.openModals.indexOf(id) === -1) S.openModals.push(id);
  };

  NB.closeModal = function (id) {
    var ov = document.getElementById(id);
    if (!ov || ov.hidden) return;
    ov.classList.remove('is-open');
    S.openModals = (S.openModals || []).filter(function (x) { return x !== id; });
    setTimeout(function () { if (!ov.classList.contains('is-open')) ov.hidden = true; }, 330);
  };

  NB.closeTopModal = function () {
    if (!S.openModals || !S.openModals.length) return false;
    NB.closeModal(S.openModals[S.openModals.length - 1]);
    return true;
  };

  function setBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = !!busy;
    var label = btn.querySelector('.btn-label');
    var spin = btn.querySelector('.spinner');
    if (label) label.hidden = !!busy;
    if (spin) spin.hidden = !busy;
  }

  function showError(sel, msg, ok) {
    var node = $(sel);
    if (!node) return;
    node.textContent = msg || '';
    node.classList.toggle('ok', !!ok);
    if (msg) {
      node.style.animation = 'none';
      void node.offsetWidth;
      node.style.animation = 'errShake 0.4s cubic-bezier(0.36, 0.07, 0.19, 0.97)';
    }
  }

  // ========================================================================
  // ADD TORRENT
  // ========================================================================
  NB.openAdd = function () {
    S.addSavePath = S.config.download_dir || '';
    setText($('#addSavePath'), S.addSavePath || '—');
    setAttr($('#addSavePath'), 'title', S.addSavePath || '');
    showError('#addError', '');
    $('#pickedFiles').innerHTML = '';
    NB.openModal('addOverlay');
    NB.setAddTab(S.addTab || 'magnet');
    setTimeout(function () {
      var a = $('#addTabs .mtab.is-active');
      if (a) NB.moveInk(a, $('#mtabInk'));
      if (S.addTab === 'magnet') { try { $('#magnetInput').focus(); } catch (e) {} }
    }, 60);
  };

  NB.setAddTab = function (tab) {
    S.addTab = tab;
    $$('#addTabs .mtab').forEach(function (b) {
      var on = b.dataset.mtab === tab;
      b.classList.toggle('is-active', on);
      if (on) NB.moveInk(b, $('#mtabInk'));
    });
    $$('.mpane').forEach(function (p) { p.classList.toggle('is-active', p.dataset.mpane === tab); });
    var label = $('#addSubmit .btn-label');
    if (label) label.textContent = tab === 'magnet' ? 'Добавить' : 'Выбрать .torrent';
    showError('#addError', '');
  };

  function extractMagnets(text) {
    var out = [];
    var tokens = String(text || '').split(/\s+/);
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i].trim();
      if (tok.toLowerCase().indexOf('magnet:') === 0) out.push(tok);
    }
    return out;
  }

  function readFileB64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error('не удалось прочитать файл')); };
      fr.readAsDataURL(file);
    });
  }

  function finishAdd(added, duplicates, errors, closeModal) {
    if (added > 0) {
      var txt = added + ' ' + plural(added, 'торрент добавлен', 'торрента добавлено', 'торрентов добавлено');
      if (duplicates) txt += ' · ' + duplicates + ' уже в списке';
      NB.toast('good', 'Готово', txt);
    } else if (duplicates > 0 && !errors.length) {
      NB.toast('info', 'Уже в списке', duplicates + ' ' + plural(duplicates, 'торрент уже был добавлен ранее', 'торрента уже были добавлены ранее', 'торрентов уже были добавлены ранее'));
    }
    if (errors && errors.length) {
      NB.toast('error', added ? 'Добавлено частично' : 'Не удалось добавить', errors.slice(0, 2).join(' · '));
    }
    if (closeModal && (added > 0 || duplicates > 0) && !errors.length) {
      NB.closeModal('addOverlay');
      $('#magnetInput').value = '';
    }
    NB.pollSoon(60);
  }

  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  async function addMagnets(magnets, savePath) {
    var added = 0, dups = 0, errors = [];
    for (var i = 0; i < magnets.length; i++) {
      try {
        var res = await NB.api().add_magnet(magnets[i], savePath || null);
        if (res && res.ok) { if (res.duplicate) dups++; else added++; }
        else errors.push((res && res.error) || 'не удалось добавить magnet');
      } catch (err) {
        errors.push(String((err && err.message) || err));
      }
    }
    return { added: added, duplicates: dups, errors: errors };
  }
  NB.addMagnets = addMagnets;

  async function submitAdd() {
    var btn = $('#addSubmit');
    if (S.addTab === 'magnet') {
      var magnets = extractMagnets($('#magnetInput').value);
      if (!magnets.length) {
        showError('#addError', 'Вставь magnet-ссылку — она начинается с «magnet:?xt=urn:btih:…»');
        return;
      }
      setBusy(btn, true);
      var r = await addMagnets(magnets, S.addSavePath || null);
      setBusy(btn, false);
      if (!r.added && !r.duplicates && r.errors.length) {
        showError('#addError', r.errors[0]);
        return;
      }
      if (r.errors.length) showError('#addError', r.errors[0]);
      finishAdd(r.added, r.duplicates, r.errors.length ? [] : [], !r.errors.length);
    } else {
      await pickTorrentFiles();
    }
  }

  async function pickTorrentFiles() {
    var btn = $('#addSubmit');
    setBusy(btn, true);
    var res;
    try {
      res = await NB.api().pick_torrent_files(S.addSavePath || null);
    } catch (err) {
      setBusy(btn, false);
      showError('#addError', String((err && err.message) || err));
      return;
    }
    setBusy(btn, false);
    if (!res || res.ok === false) {
      showError('#addError', (res && res.error) || 'Не удалось открыть диалог выбора файла');
      return;
    }
    if (res.cancelled) return;
    var list = res.added || [];
    var errs = res.errors || [];
    if (errs.length) showError('#addError', errs[0]);
    var added = list.filter(function (x) { return !x.duplicate; }).length;
    var dups = list.length - added;
    if (added || dups) {
      finishAdd(added, dups, [], !errs.length && !added ? false : !errs.length);
    }
  }

  async function addDroppedFiles(files, text) {
    var torrents = [], others = [];
    files.forEach(function (f) { if (/\.torrent$/i.test(f.name)) torrents.push(f); else others.push(f); });
    var magnets = extractMagnets(text || '');
    var added = 0, dups = 0, errors = [];

    for (var i = 0; i < torrents.length; i++) {
      try {
        var b64 = await readFileB64(torrents[i]);
        var res = await NB.api().add_torrent_bytes(b64, torrents[i].name, S.addSavePath || S.config.download_dir || null);
        if (res && res.ok) { if (res.duplicate) dups++; else added++; }
        else errors.push((res && res.error) || ('не удалось добавить ' + torrents[i].name));
      } catch (err) {
        errors.push(String((err && err.message) || err));
      }
    }
    if (magnets.length) {
      var r = await addMagnets(magnets, (S.detailsOpen || (S.openModals || []).indexOf('addOverlay') !== -1) ? S.addSavePath || null : null);
      added += r.added; dups += r.duplicates; errors = errors.concat(r.errors);
    }

    if (torrents.length || magnets.length) {
      finishAdd(added, dups, errors, false);
    }
    if (others.length && !torrents.length) {
      NB.toast('warn', 'Это не .torrent', 'Перетаскивай файлы .torrent или magnet-ссылку (текстом).');
    }
  }

  NB.initDnD = function () {
    var overlay = $('#dropOverlay');
    var depth = 0;
    var accepted = function (e) {
      var dt = e.dataTransfer;
      if (!dt) return false;
      var types = dt.types || [];
      for (var i = 0; i < types.length; i++) {
        if (types[i] === 'Files' || types[i] === 'text/uri-list') return true;
      }
      return false;
    };
    window.addEventListener('dragenter', function (e) {
      if (!accepted(e)) return;
      e.preventDefault();
      depth++;
      overlay.classList.add('is-active');
    });
    window.addEventListener('dragover', function (e) {
      if (!accepted(e)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
    });
    window.addEventListener('dragleave', function (e) {
      if (!accepted(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) overlay.classList.remove('is-active');
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      depth = 0;
      overlay.classList.remove('is-active');
      var files = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      var text = '';
      try { text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || ''; } catch (err) {}
      if (!files.length && !extractMagnets(text).length) return;
      addDroppedFiles(files, text);
    });
  };

  // ========================================================================
  // CONFIRM REMOVE
  // ========================================================================
  NB.openConfirm = function (id) {
    var card = S.cards.get(id);
    if (!card || !card.data) return;
    S.confirmId = id;
    setText($('#confirmTitle'), 'Удалить торрент?');
    setHTML($('#confirmText'),
      '«' + esc(card.data.name) + '»<br><br>«Убрать из списка» — файлы останутся на диске.<br>«Удалить с файлами» — загруженное будет стёрто безвозвратно.');
    NB.openModal('confirmOverlay');
  };

  async function doRemove(deleteFiles) {
    var id = S.confirmId;
    NB.closeModal('confirmOverlay');
    if (!id) return;
    try {
      var res = await NB.api().remove(id, !!deleteFiles);
      if (res && res.ok === false) { NB.toast('error', 'Не удалось удалить', res.error || ''); return; }
    } catch (err) {
      NB.toast('error', 'Не удалось удалить', String((err && err.message) || err));
      return;
    }
    if (S.selected === id) NB.closeDetails();
    NB.removeCardAnimated(id);
    NB.toast('info',
      deleteFiles ? 'Торрент и файлы удалены' : 'Торрент убран из списка',
      deleteFiles ? 'Файлы торрента удалены с диска.' : 'Файлы остались на диске.');
    NB.pollSoon(70);
  }

  // ========================================================================
  // SETTINGS
  // ========================================================================
  NB.renderSettingsForm = function () {
    var c = S.config || {};
    S.settingsDir = c.download_dir || '';
    setText($('#setDownloadDir'), c.download_dir || '—');
    setAttr($('#setDownloadDir'), 'title', c.download_dir || '');
    $('#setPort').value = c.port != null ? c.port : 6881;
    $('#setMaxConn').value = c.max_connections != null ? c.max_connections : 500;
    $('#setMaxDown').value = c.max_download_kb || 0;
    $('#setMaxUp').value = c.max_upload_kb || 0;
    $('#setDht').checked = !!c.dht;
    $('#setLsd').checked = !!c.lsd;
    $('#setUpnp').checked = !!c.upnp;
    $('#setNatpmp').checked = !!c.natpmp;
    $('#setEnc').checked = !!c.encryption;
    $('#setPublic').checked = !!c.add_public_trackers;
    $('#setSeq').checked = !!c.sequential_default;
    showError('#setError', '');
  };

  NB.openSettings = function () {
    NB.renderSettingsForm();
    NB.openModal('settingsOverlay');
    NB.updateDiagWidgets((S.snap || {}).session || {});
  };

  async function saveSettings() {
    var btn = $('#setSave');
    var values = {
      download_dir: S.settingsDir || S.config.download_dir,
      port: parseInt($('#setPort').value, 10) || 6881,
      max_connections: parseInt($('#setMaxConn').value, 10) || 500,
      max_download_kb: Math.max(0, parseInt($('#setMaxDown').value, 10) || 0),
      max_upload_kb: Math.max(0, parseInt($('#setMaxUp').value, 10) || 0),
      dht: $('#setDht').checked,
      lsd: $('#setLsd').checked,
      upnp: $('#setUpnp').checked,
      natpmp: $('#setNatpmp').checked,
      encryption: $('#setEnc').checked,
      add_public_trackers: $('#setPublic').checked,
      sequential_default: $('#setSeq').checked
    };
    setBusy(btn, true);
    var res;
    try {
      res = await NB.api().save_settings(values);
    } catch (err) {
      setBusy(btn, false);
      showError('#setError', String((err && err.message) || err));
      return;
    }
    setBusy(btn, false);
    if (!res || res.ok === false) {
      showError('#setError', (res && res.error) || 'Не удалось сохранить настройки');
      return;
    }
    S.config = res.config || S.config;
    NB.toast('good', 'Настройки сохранены', 'Изменения сети применяются сразу, порт — в течение пары секунд.');
    NB.closeModal('settingsOverlay');
    NB.pollSoon(80);
  }

  // ========================================================================
  // DIAGNOSTICS
  // ========================================================================
  NB.updateDiagWidgets = function (s) {
    var dhtOk = s.dht_running && (s.dht_nodes || 0) > 0;
    setText($('#setDiagDht'), s.dht_running ? NB.fmtInt(s.dht_nodes || 0) + ' узлов' : 'выключен');
    setText($('#setDiagPort'), (s.port || '—') + (s.port_mapped ? ' · открыт' : (s.listening ? ' · закрыт извне' : ' · не слушается')));
    setText($('#setDiagIncoming'), s.has_incoming ? 'есть' : 'нет');
    setText($('#setDiagIp'), s.external_ip || 'неизвестен');
    var note = $('#setDiagNote');
    if (note) {
      var cls = 'diag-note', msg;
      if (!s.listening) {
        cls += ' bad';
        msg = 'Порт ' + (s.port || '?') + ' не удалось открыть для прослушивания — возможно, он занят другой программой. Смени порт в настройках выше.';
      } else if (!s.port_mapped) {
        cls += ' warn';
        msg = 'Порт ' + s.port + ' слушается, но роутер не открыл его извне (UPnP / NAT-PMP не сработали). Исходящие соединения работают, входящие — нет. Включи проброс порта в роутере или проверь VPN/файрвол.';
      } else {
        cls += ' good';
        msg = 'Порт ' + s.port + ' открыт для входящих' + (s.external_ip ? ' · внешний IP ' + s.external_ip : '') + '. Тебя видно другим пирам.';
      }
      if (note._cls !== cls) { note._cls = cls; note.className = cls; }
      setText(note, msg);
    }
    if (S.openModals && S.openModals.indexOf('diagOverlay') !== -1) NB.renderDiag();
  };

  NB.openDiag = function () {
    NB.renderDiag();
    NB.openModal('diagOverlay');
  };

  NB.renderDiag = function () {
    var s = (S.snap || {}).session || {};
    var card = S.selected ? S.cards.get(S.selected) : null;
    var t = card ? card.data : null;
    var checks = [];
    var d = S.details && S.selected === card.id ? S.details : null;

    // DHT
    if (!s.dht_running) {
      checks.push({ k: 'bad', title: 'DHT выключен', text: 'Включи DHT в настройках. Без него magnet-ссылки без трекеров не смогут найти пиров.' });
    } else if ((s.dht_nodes || 0) < 1) {
      checks.push({ k: 'warn', title: 'DHT запущен, но узлы ещё не найдены', text: 'Обычно занимает 10–30 секунд после запуска. Если узлов так и нет — провайдер или файрвол режет UDP.' });
    } else {
      checks.push({ k: 'good', title: 'DHT работает: ' + NB.fmtInt(s.dht_nodes) + ' узлов', text: 'Поиск пиров по info-hash идёт без трекеров.' });
    }

    // port
    if (!s.listening) {
      checks.push({ k: 'bad', title: 'Порт не слушается', text: 'Порт ' + (s.port || '?') + ' занят или заблокирован. Смени его в настройках или перезапусти программу.' });
    } else if (!s.port_mapped) {
      checks.push({ k: 'warn', title: 'Порт ' + s.port + ' слушается, но извне закрыт', text: 'UPnP / NAT-PMP не сработали. Исходящие соединения работают, но входящие могут не проходить. Включи проброс порта ' + s.port + ' (TCP+UDP) в роутере или проверь VPN/файрвол/антивирус.' });
    } else {
      checks.push({ k: 'good', title: 'Порт ' + s.port + ' открыт для входящих', text: 'Тебя видно пирами' + (s.external_ip ? ' · внешний IP ' + s.external_ip : '') + '.' });
    }

    // encryption
    checks.push({
      k: S.config.encryption ? 'good' : 'warn',
      title: 'Шифрование соединений: ' + (S.config.encryption ? 'включено' : 'выключено'),
      text: S.config.encryption ? 'Помогает, если провайдер пытается резать BitTorrent-трафик.' : 'Если провайдер душит торренты — включи шифрование в настройках.'
    });

    if (t) {
      var trs = (d && d.trackers) || [];
      checks.push({
        k: trs.length ? 'good' : 'warn',
        title: trs.length ? 'Трекеров в торренте: ' + trs.length : 'Трекеров нет',
        text: trs.length ? 'Нажми «Трекеры» в карточке, чтобы добавить публичные и переанонсировать.' : 'Поиск идёт только через DHT и PEX. Нажми «Трекеры» в карточке торрента.'
      });
      if (t.state === 'error') {
        checks.push({ k: 'bad', title: 'Ошибка торрента', text: t.error || 'Не удалось запустить загрузку.' });
      } else if (t.peers > 0) {
        checks.push({ k: 'good', title: 'Пиры подключены: ' + t.peers, text: 'Сидов: ' + Math.max(t.seeds || 0, t.tracker_seeds || 0) + ' · скорость ↓ ' + fmtSpeed(t.down) + '.' });
      } else if (!t.has_metadata) {
        checks.push({ k: 'warn', title: 'Метаданные ещё не получены', text: 'Ни один пир пока не отдал .torrent-информацию. Если сидов у раздачи нет — ждать нечего; попробуй другую ссылку или добавь трекеры.' });
      } else if ((t.tracker_seeds || 0) === 0 && (t.tracker_leechers || 0) === 0) {
        checks.push({ k: 'bad', title: 'Пиров нет, трекер молчит', text: 'Трекер не сообщает о сидах/личах. Возможно, раздача мертва (0 сидов) или трекеры заблокированы. Добавь публичные трекеры кнопкой «Трекеры» и подожди 1–2 минуты.' });
      } else {
        checks.push({ k: 'warn', title: 'Пиров нет, хотя трекер о них знает', text: 'Трекер сообщает: сидов ' + (t.tracker_seeds || 0) + ', личей ' + (t.tracker_leechers || 0) + '. Соединение не устанавливается — чаще всего это закрытый порт, VPN или блокировка провайдера. Добавь публичные трекеры и проверь порт.' });
      }
    }

    var iconOf = { good: 'ok', warn: 'alert', bad: 'x' };
    var html = '';
    for (var i = 0; i < checks.length; i++) {
      var c = checks[i];
      html +=
        '<div class="check-row ' + c.k + '" style="--i:' + i + '">' +
          '<div class="check-icon">' + icon(iconOf[c.k] || 'info') + '</div>' +
          '<div class="check-text"><b>' + esc(c.title) + '</b><small>' + esc(c.text) + '</small></div>' +
        '</div>';
    }
    setHTML($('#diagChecks'), html);

    // trackers table
    var trs2 = (d && d.trackers) || [];
    var tHtml = '';
    if (!t) {
      tHtml = '<div class="det-empty">Выбери торрент в списке и открой «Диагностику» ещё раз — здесь появится статус его трекеров.</div>';
    } else if (!trs2.length) {
      tHtml = '<div class="det-empty">У выбранного торрента нет трекеров — только DHT / PEX.</div>';
    } else {
      for (var j = 0; j < trs2.length; j++) {
        var tr = trs2[j];
        var proto = tr.url.toLowerCase().indexOf('https://') === 0 ? 'TLS' : (tr.url.toLowerCase().indexOf('udp://') === 0 ? 'UDP' : 'HTTP');
        var dot = tr.status === 'ok' ? 'green' : (tr.status === 'error' ? 'red' : 'amber');
        tHtml +=
          '<div class="tracker-row" title="' + esc(tr.url) + '">' +
            '<span class="tracker-proto ' + (proto === 'TLS' ? 'tls' : '') + '">' + proto + '</span>' +
            '<span class="tracker-url">' + esc(tr.url) + '</span>' +
            '<span class="tracker-msg">' + esc(tr.message ? String(tr.message).slice(0, 48) : (tr.status === 'ok' ? 'работает' : 'ожидание')) + '</span>' +
            '<i class="dot ' + dot + '"></i>' +
          '</div>';
      }
    }
    setHTML($('#diagTrackers'), tHtml);
  };

  // ========================================================================
  // ACHIEVEMENTS
  // ========================================================================
  function fmtAchValue(unit, value) {
    value = Number(value) || 0;
    if (unit === 'bytes') return fmtBytes(value);
    if (unit === 'seconds') return NB.fmtDur(value);
    if (unit === 'ratio') return value.toFixed(2);
    if (unit === 'bytes_per_sec') return fmtSpeed(value);
    return NB.fmtInt(value);
  }

  function fmtAchDate(ts) {
    if (!ts) return '';
    try {
      var d = new Date(ts * 1000);
      var dd = String(d.getDate()).padStart(2, '0');
      var mm = String(d.getMonth() + 1).padStart(2, '0');
      return dd + '.' + mm + '.' + d.getFullYear();
    } catch (e) { return ''; }
  }

  NB.updateAchBadge = function (data) {
    var badge = $('#achBadge');
    if (!badge || !data) return;
    setText(badge, (data.unlocked || 0) + '/' + (data.total || 0));
    badge.classList.toggle('is-full', !!data.total && data.unlocked >= data.total);
  };

  NB.renderAchievements = function () {
    var data = (S.snap || {}).achievements;
    var body = $('#achBody');
    if (!body) return;
    NB.updateAchBadge(data);
    if (!data) {
      body._achStruct = '';
      body._achEls = null;
      setHTML(body, '<div class="det-empty">Достижения появятся, когда движок запустится.</div>');
      return;
    }
    setText($('#achProgressTitle'), 'Открыто ' + (data.unlocked || 0) + ' из ' + (data.total || 0));
    setText($('#achProgressPct'), (data.percent || 0) + '%');
    setStyle($('#achProgressBar'), 'width', (data.percent || 0) + '%');

    var cats = data.categories || [];
    // Structure = everything that changes card markup. Numeric progress
    // changes on every snapshot, so it is patched in place below instead of
    // rebuilding the whole grid (which would reset hover/animation state).
    var struct = String(data.unlocked) + '/' + String(data.total);
    var live = [];
    for (var sc = 0; sc < cats.length; sc++) {
      var scat = cats[sc];
      var sitems = scat.items || [];
      var sdone = 0;
      for (var sn = 0; sn < sitems.length; sn++) if (sitems[sn].unlocked) sdone++;
      struct += '|' + scat.title + ':' + sdone + '/' + sitems.length;
      for (var si = 0; si < sitems.length; si++) {
        var sit = sitems[si];
        struct += '|' + sit.id + ':' + (sit.unlocked ? '1' + (sit.unlocked_at || '') : (sit.secret ? 's' : '0')) + ':' + sit.unit + ':' + sit.target + ':' + sit.title + ':' + sit.desc + ':' + sit.icon;
        if (!sit.unlocked && !sit.secret && sit.unit !== 'bool') live.push(sit);
      }
    }

    if (body._achStruct === struct && body._achEls) {
      for (var li = 0; li < live.length; li++) {
        var lit = live[li];
        var els = body._achEls[lit.id];
        if (!els) continue;
        setText(els.state, (lit.percent || 0) + '%');
        setStyle(els.fill, 'width', (lit.percent || 0) + '%');
        setText(els.val, fmtAchValue(lit.unit, lit.progress) + ' / ' + fmtAchValue(lit.unit, lit.target));
      }
      return;
    }
    body._achStruct = struct;

    var html = '';
    for (var c = 0; c < cats.length; c++) {
      var cat = cats[c];
      var items = cat.items || [];
      var doneInCat = 0;
      for (var n = 0; n < items.length; n++) if (items[n].unlocked) doneInCat++;
      html +=
        '<section class="ach-cat">' +
          '<div class="ach-cat-head"><h3>' + esc(cat.title) + '</h3><span>' + doneInCat + ' / ' + items.length + '</span></div>' +
          '<div class="ach-grid">';
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var cls = 'ach-card' + (it.unlocked ? ' is-done' : (it.secret ? ' is-secret' : ''));
        var state = '';
        if (it.unlocked) state = '<span class="ach-state">✓ ' + esc(fmtAchDate(it.unlocked_at)) + '</span>';
        else if (it.secret) state = '<span class="ach-state">секрет</span>';
        else state = '<span class="ach-state">' + (it.percent || 0) + '%</span>';
        var bar = '';
        if (it.unlocked) {
          bar = '<div class="ach-prog"><div class="ach-bar"><div class="ach-bar-fill" style="width:100%"></div></div></div>';
        } else if (it.secret) {
          bar = '';
        } else if (it.unit === 'bool') {
          bar = '<div class="ach-prog"><span class="ach-val">Ещё не открыто</span></div>';
        } else {
          var valText = fmtAchValue(it.unit, it.progress) + ' / ' + fmtAchValue(it.unit, it.target);
          bar = '<div class="ach-prog"><div class="ach-bar"><div class="ach-bar-fill" style="width:' + (it.percent || 0) + '%"></div></div>' +
            '<span class="ach-val">' + esc(valText) + '</span></div>';
        }
        html +=
          '<div class="' + cls + '" data-ach-id="' + esc(it.id) + '">' +
            '<div class="ach-icon">' + esc(it.icon) + '</div>' +
            '<div class="ach-info">' +
              '<div class="ach-title-row"><b>' + esc(it.title) + '</b>' + state + '</div>' +
              '<div class="ach-desc">' + esc(it.desc) + '</div>' +
              bar +
            '</div>' +
          '</div>';
      }
      html += '</div></section>';
    }
    setHTML(body, html || '<div class="det-empty">Пока нет ни одного достижения.</div>');
    body._achEls = {};
    var cards = body.querySelectorAll('.ach-card[data-ach-id]');
    for (var k = 0; k < cards.length; k++) {
      var card = cards[k];
      body._achEls[card.dataset.achId] = {
        state: card.querySelector('.ach-state'),
        fill: card.querySelector('.ach-bar-fill'),
        val: card.querySelector('.ach-val')
      };
    }
  };

  NB.openAchievements = function () {
    NB.renderAchievements();
    NB.openModal('achOverlay');
  };

  // ========================================================================
  // static wiring for modal interactions
  // ========================================================================
  NB.initModals = function () {
    // overlay backdrop click + [data-close]
    $$('.overlay').forEach(function (ov) {
      ov.addEventListener('mousedown', function (e) {
        if (e.target === ov) NB.closeModal(ov.id);
      });
    });
    $$('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { NB.closeModal(btn.dataset.close); });
    });

    // add modal
    $('#addTabs').addEventListener('click', function (e) {
      var b = e.target.closest('.mtab');
      if (b) NB.setAddTab(b.dataset.mtab);
    });
    $('#torrentDrop').addEventListener('click', function () { pickTorrentFiles(); });
    var dz = $('#torrentDrop');
    dz.addEventListener('dragenter', function () { dz.classList.add('is-over'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('is-over'); });
    dz.addEventListener('drop', function () { dz.classList.remove('is-over'); });
    $('#addSubmit').addEventListener('click', submitAdd);
    $('#addPickFolder').addEventListener('click', async function () {
      try {
        var res = await NB.api().pick_folder(S.addSavePath || S.config.download_dir);
        if (res && res.ok && res.path) {
          S.addSavePath = res.path;
          setText($('#addSavePath'), res.path);
          setAttr($('#addSavePath'), 'title', res.path);
        }
      } catch (err) { NB.toast('error', 'Ошибка', String(err)); }
    });
    $('#magnetPaste').addEventListener('click', function () {
      var ta = $('#magnetInput');
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        NB.toast('warn', 'Буфер недоступен', 'Нажми Ctrl+V в поле ввода');
        ta.focus();
        return;
      }
      navigator.clipboard.readText().then(function (txt) {
        if (!txt || !txt.trim()) { NB.toast('info', 'В буфере пусто', ''); return; }
        ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + txt.trim();
        ta.focus();
      }).catch(function () {
        NB.toast('warn', 'Нет доступа к буферу', 'Нажми Ctrl+V в поле ввода');
        ta.focus();
      });
    });
    $('#magnetInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submitAdd(); }
    });

    // settings modal
    $('#setPickFolder').addEventListener('click', async function () {
      try {
        var res = await NB.api().pick_folder(S.settingsDir || S.config.download_dir);
        if (res && res.ok && res.path) {
          S.settingsDir = res.path;
          setText($('#setDownloadDir'), res.path);
          setAttr($('#setDownloadDir'), 'title', res.path);
        }
      } catch (err) { NB.toast('error', 'Ошибка', String(err)); }
    });
    $('#setSave').addEventListener('click', saveSettings);
    $('#setReopenPorts').addEventListener('click', function () {
      NB.api().reopen_ports().then(function () {
        NB.toast('info', 'Переоткрываю порты', 'UPnP / NAT-PMP запрос отправлен роутеру — результат появится через несколько секунд.');
        NB.pollSoon(1200);
      }).catch(function () {});
    });

    // diagnostics modal
    $('#diagReopen').addEventListener('click', function () {
      NB.api().reopen_ports().then(function () {
        NB.toast('info', 'Переоткрываю порты', 'Запрос отправлен роутеру.');
        NB.pollSoon(1200);
      }).catch(function () {});
    });

    // confirm dialog
    $('#confirmKeep').addEventListener('click', function () { doRemove(false); });
    $('#confirmDelete').addEventListener('click', function () { doRemove(true); });
  };
})();
