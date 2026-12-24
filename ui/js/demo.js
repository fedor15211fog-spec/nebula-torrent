/* ==========================================================================
   NEBULA TORRENT — demo bridge.
   Loaded only when the page is opened in a normal browser without the Python
   backend: simulates a running engine so the whole interface can be previewed
   (and shows a clear "демо-режим" banner).
   ========================================================================== */
(function () {
  'use strict';

  var MB = 1024 * 1024;
  var GB = 1024 * MB;
  var startedAt = Date.now() / 1000;
  var eventSeq = 0;
  var events = [];
  var firstLoad = true;
  var history = [];
  var lastSample = 0;

  var config = {
    download_dir: 'C:\\Users\\Demo\\Downloads\\Nebula',
    port: 6881, max_download_kb: 0, max_upload_kb: 0,
    dht: true, lsd: true, upnp: true, natpmp: true, encryption: true,
    max_connections: 500, add_public_trackers: true,
    sequential_default: false, first_and_last_pieces: false, close_to_tray: false
  };

  var CLIENTS = ['qBittorrent 4.6.7', 'Transmission 4.0.5', 'Deluge 2.1.1', 'rTorrent 0.9.8', 'libtorrent 2.1', 'WebTorrent 1.9', 'Tixati 3.29', 'BitComet 2.10'];
  var TRACKERS = [
    'udp://tracker.opentrackr.org:1337/announce',
    'udp://open.stealth.si:80/announce',
    'udp://tracker.torrent.eu.org:451/announce',
    'udp://exodus.desync.com:6969/announce',
    'https://tracker.tamersunion.org:443/announce',
    'udp://open.demonii.com:1337/announce',
    'udp://tracker.dler.org:6969/announce',
    'udp://opentracker.io:6969/announce'
  ];

  function rid(n) { var s = '', c = '0123456789abcdef'; for (var i = 0; i < n; i++) s += c[Math.floor(Math.random() * 16)]; return s; }

  function makeTorrent(o) {
    var t = {
      id: o.id || rid(40), name: o.name, state: o.state || 'downloading',
      progress: o.progress || 0, size: o.size, down: 0, up: 0,
      peers: o.peers == null ? 8 : o.peers, seeds: o.seeds == null ? 4 : o.seeds,
      added: o.added || (Date.now() / 1000 - (o.age || 3600)),
      baseDown: o.baseDown || 2.5 * MB, baseUp: o.baseUp || 180 * 1024,
      phase: Math.random() * 6.28, sequential: !!o.sequential,
      mode: 'normal',
      files: o.files || [{ name: o.name, size: o.size }],
      saved: 0, uploaded: 0, trackerSeeds: o.trackerSeeds == null ? (o.seeds || 4) + 6 : o.trackerSeeds,
      trackerLeechers: o.trackerLeechers == null ? 20 : o.trackerLeechers,
      error: null, has_metadata: true
    };
    return t;
  }

  var torrents = [
    makeTorrent({
      name: 'Sintel.2010.1080p.BluRay.x264-DEMO', size: 129302391, state: 'downloading', progress: 0.71,
      baseDown: 4.2 * MB, baseUp: 260 * 1024, peers: 24, seeds: 9, age: 640,
      files: [
        { name: 'Sintel.2010.1080p.BluRay.x264-DEMO.mkv', size: 126.4 * MB },
        { name: 'Samples/sintel-sample.mkv', size: 1.9 * MB },
        { name: 'Subtitles/ru.srt', size: 42 * 1024 },
        { name: 'Subtitles/en.srt', size: 38 * 1024 },
        { name: 'README.txt', size: 2048 }
      ]
    }),
    makeTorrent({
      name: 'archlinux-2026.12.01-x86_64.iso', size: 1.42 * GB, state: 'downloading', progress: 0.18,
      baseDown: 1.15 * MB, baseUp: 60 * 1024, peers: 11, seeds: 6, age: 190,
      files: [{ name: 'archlinux-2026.12.01-x86_64.iso', size: 1.42 * GB }, { name: 'sha256sums.txt', size: 1200 }]
    }),
    makeTorrent({
      name: 'ubuntu-24.04.3-desktop-amd64.iso', size: 6.1 * GB, state: 'seeding', progress: 1,
      baseDown: 0, baseUp: 1.4 * MB, peers: 7, seeds: 0, age: 86400, sequential: false,
      files: [{ name: 'ubuntu-24.04.3-desktop-amd64.iso', size: 6.1 * GB }]
    }),
    makeTorrent({
      name: 'Blender Open Movies Pack [4K]', size: 3.83 * GB, state: 'paused', progress: 0.37,
      baseDown: 0, baseUp: 0, peers: 0, seeds: 0, age: 43200,
      files: [
        { name: 'BigBuckBunny_4K.mp4', size: 1.4 * GB },
        { name: 'ElephantsDream_4K.mp4', size: 1.1 * GB },
        { name: 'TearsOfSteel_4K.mp4', size: 1.33 * GB }
      ]
    }),
    makeTorrent({
      name: 'Big.Buck.Bunny.2160p.60fps.mkv', size: 812 * MB, state: 'completed', progress: 1,
      baseDown: 0, baseUp: 0, peers: 0, seeds: 0, age: 172800, peers2: 0,
      files: [{ name: 'Big.Buck.Bunny.2160p.60fps.mkv', size: 812 * MB }]
    })
  ];
  torrents[2].saved = 6.1 * GB; torrents[2].uploaded = 42.5 * GB;
  torrents[4].saved = 812 * MB; torrents[4].uploaded = 0.2 * GB;
  torrents[0].saved = 0.71 * 129302391; torrents[1].saved = 0.18 * 1.42 * GB; torrents[3].saved = 0.37 * 3.83 * GB;

  // ---- achievements (mirrors nebula/achievements.py for the demo bridge) ----
  var ACH_CATS = [
    { id: 'sharing', title: 'Раздача и карма' },
    { id: 'download', title: 'Загрузка' },
    { id: 'modes', title: 'Режимы' },
    { id: 'features', title: 'Фишки Nebula' },
    { id: 'time', title: 'Время и скорость' }
  ];
  // [id, title, desc, icon, category, metric, target, unit, secret]
  var ACH = [
    ['first_gig', 'Проба пера', 'Раздать 1 ГБ суммарно за всё время.', '🌱', 'sharing', 'total_upload', 1 * GB, 'bytes', false],
    ['hero', 'Герой', 'Раздать 100 ГБ в одном торренте. Пиры скажут спасибо!', '🦸', 'sharing', 'max_torrent_upload', 100 * GB, 'bytes', false],
    ['legend', 'Легенда', 'Раздать 500 ГБ в одном торренте.', '👑', 'sharing', 'max_torrent_upload', 500 * GB, 'bytes', false],
    ['philanthropist', 'Меценат', 'Раздать 1 ТБ суммарно за всё время.', '😇', 'sharing', 'total_upload', 1024 * GB, 'bytes', false],
    ['altruist', 'Альтруист', 'Поднять общий рейтинг до 1.0, скачав хотя бы 1 ГБ.', '⚖️', 'sharing', 'ratio_1g', 1.0, 'ratio', false],
    ['robinhood', 'Робин Гуд', 'Общий рейтинг 2.0 при скачанных 10 ГБ и больше.', '🏹', 'sharing', 'ratio_10g', 2.0, 'ratio', false],
    ['karma', 'Карма плюс', 'Общий рейтинг 5.0 при скачанных 10 ГБ и больше.', '💎', 'sharing', 'ratio_10g', 5.0, 'ratio', false],
    ['courier', 'Курьер', 'Скачать 100 ГБ суммарно за всё время.', '📦', 'download', 'total_download', 100 * GB, 'bytes', false],
    ['plyushkin', 'Плюшкин', 'Скачать 500 ГБ суммарно за всё время. Место на диске ещё осталось?', '🗃️', 'download', 'total_download', 500 * GB, 'bytes', false],
    ['collector', 'Коллекционер', 'Скачать 1 ТБ суммарно за всё время — удалённые торренты тоже считаются.', '🏆', 'download', 'total_download', 1024 * GB, 'bytes', false],
    ['finisher', 'Финишёр', 'Полностью скачать свой первый торрент.', '🏁', 'download', 'completed_any', 1, 'bool', false],
    ['heavyweight', 'Тяжеловес', 'Полностью скачать торрент размером от 50 ГБ.', '🏋️', 'download', 'completed_big', 1, 'bool', false],
    ['zhlob', 'Жлоб', 'Провести больше 10 минут в режиме «только раздача».', '🤑', 'modes', 'mode_upload_seconds', 600, 'seconds', false],
    ['miser', 'Скупой рыцарь', 'Провести больше часа в режиме «только раздача».', '💰', 'modes', 'mode_upload_seconds', 3600, 'seconds', false],
    ['egoist', 'Эгоист', 'Провести больше 10 минут в режиме «только загрузка».', '😈', 'modes', 'mode_download_seconds', 600, 'seconds', false],
    ['zen', 'Дзен-баланс', 'Час в сбалансированном режиме с активным обменом.', '☯️', 'modes', 'mode_normal_seconds', 3600, 'seconds', false],
    ['juggler', 'Жонглёр', 'Переключить режим торрентов 10 раз.', '🎭', 'modes', 'mode_switches', 10, 'count', false],
    ['sneaky', 'Хитрый жук', 'Включить «только загрузка» для уже завершённого торрента.', '🥷', 'modes', 'sneaky', 1, 'bool', true],
    ['necromancer', 'Некромант', 'Воспользоваться кнопкой «Трекеры», чтобы оживить раздачу.', '🔮', 'features', 'boosts', 1, 'count', false],
    ['paranoiac', 'Параноик', 'Запустить проверку хешей торрента вручную.', '🔍', 'features', 'rechecks', 1, 'count', false],
    ['surgeon', 'Хирург', 'Исключить хотя бы один файл из загрузки многофайлового торрента.', '✂️', 'features', 'excluded_files', 1, 'count', false],
    ['octopus', 'Осьминог', 'Держать 10 торрентов активными одновременно (не на паузе).', '🐙', 'features', 'active_peak', 10, 'count', false],
    ['turtle', 'Черепаший шаг', 'Качать медленнее 100 КБ/с при включённом лимите скорости.', '🐢', 'features', 'turtle', 1, 'bool', true],
    ['wholesaler', 'Оптовик', 'Добавить 5 торрентов меньше чем за минуту.', '🛒', 'features', 'burst_adds', 5, 'count', true],
    ['pause_master', 'Мастер паузы', 'Ставить торренты на паузу 10 раз.', '⏸️', 'features', 'pauses', 10, 'count', false],
    ['marathon', 'Марафонец', 'Провести в Nebula Torrent 24 часа суммарно.', '🏃', 'time', 'app_seconds', 86400, 'seconds', false],
    ['nightowl', 'Полуночник', 'Качать или раздавать с 02:00 до 05:00.', '🦉', 'time', 'night_active', 1, 'bool', false],
    ['speedster', 'Сверхзвук', 'Разогнать скорость выше 10 МБ/с.', '⚡', 'time', 'peak_speed', 10 * MB, 'bytes_per_sec', false]
  ];

  function demoAchievements() {
    var up = 0, down = 0, maxUp = 0, active = 0, peak = 3.2 * MB;
    for (var i = 0; i < torrents.length; i++) {
      var tr = torrents[i];
      up += tr.uploaded; down += tr.saved;
      if (tr.uploaded > maxUp) maxUp = tr.uploaded;
      if (tr.state !== 'paused') active++;
      peak = Math.max(peak, tr.down, tr.up);
    }
    var ratio = down > 0 ? up / down : 0;
    var facts = {
      total_upload: up, total_download: down, max_torrent_upload: maxUp,
      ratio_1g: down >= GB ? ratio : 0, ratio_10g: down >= 10 * GB ? ratio : 0,
      completed_any: true, completed_big: false,
      mode_upload_seconds: 420, mode_download_seconds: 180, mode_normal_seconds: 3600,
      mode_switches: 4, sneaky: false, boosts: 1, rechecks: 0, excluded_files: 0,
      active_peak: Math.max(5, active), turtle: false, burst_adds: 2, pauses: 2,
      app_seconds: (Date.now() - startedAt) + 5400, night_active: false, peak_speed: peak
    };
    var unlocked = 0, cats = [];
    for (var c = 0; c < ACH_CATS.length; c++) {
      var items = [];
      for (var k = 0; k < ACH.length; k++) {
        var a = ACH[k];
        if (a[4] !== ACH_CATS[c].id) continue;
        var value = facts[a[5]] || 0;
        var done = a[7] === 'bool' ? !!value : value >= a[6];
        var hidden = a[8] && !done;
        var item = {
          id: a[0], category: a[4], icon: hidden ? '❓' : a[3], title: hidden ? '???' : a[1],
          desc: hidden ? 'Секретное достижение' : a[2], secret: !!a[8], unit: a[7], target: a[6],
          unlocked: done, unlocked_at: done ? (startedAt + 120) : null, progress: null, percent: 0
        };
        if (done) {
          unlocked++; item.percent = 100;
          item.progress = a[7] === 'bool' ? 1 : Math.max(value, a[6]);
        } else if (!hidden && a[7] !== 'bool') {
          item.progress = value;
          item.percent = Math.max(0, Math.min(99, Math.round(100 * value / a[6])));
        }
        items.push(item);
      }
      cats.push({ id: ACH_CATS[c].id, title: ACH_CATS[c].title, items: items });
    }
    var total = ACH.length;
    return { unlocked: unlocked, total: total, percent: Math.round(100 * unlocked / total), categories: cats };
  }

  function emit(kind, title, text) {
    eventSeq++;
    events.push({ id: eventSeq, kind: kind, title: title, text: text || '', ts: Date.now() / 1000 });
    if (events.length > 30) events.shift();
  }

  function smooth(t, phase) {
    return 0.72 + 0.28 * Math.sin(t * 0.9 + phase) + 0.12 * Math.sin(t * 2.3 + phase * 1.7);
  }

  function tick() {
    var now = Date.now() / 1000;
    var dt = lastSample ? Math.min(1.5, now - lastSample) : 0.5;
    lastSample = now;
    var t = now - startedAt;

    for (var i = 0; i < torrents.length; i++) {
      var tr = torrents[i];
      if (tr.state === 'downloading') {
        var wobble = smooth(t, tr.phase);
        tr.down = Math.max(0, tr.baseDown * wobble * (0.85 + Math.random() * 0.3));
        tr.up = Math.max(0, tr.baseUp * (0.7 + Math.random() * 0.6));
        tr.peers = Math.max(1, Math.round(tr.peers + (Math.random() - 0.5) * 2));
        var inc = tr.down * dt;
        if (tr.saved + inc >= tr.size) {
          inc = tr.size - tr.saved;
          tr.saved = tr.size; tr.progress = 1; tr.state = 'seeding'; tr.seeds = 0;
          tr.baseUp = 320 * 1024; tr.down = 0; tr.peers = Math.max(3, Math.round(tr.peers * 0.6));
          emit('success', 'Загрузка завершена', tr.name);
        } else {
          tr.saved += inc;
          tr.progress = tr.saved / tr.size;
        }
      } else if (tr.state === 'seeding') {
        tr.down = 0;
        tr.up = tr.baseUp * (0.75 + 0.35 * Math.abs(Math.sin(t * 0.6 + tr.phase)));
        tr.uploaded += tr.up * dt;
      } else {
        tr.down = 0; tr.up = 0; tr.peers = 0;
      }
    }
  }

  function totalDown() { var s = 0; for (var i = 0; i < torrents.length; i++) s += torrents[i].down; return s; }
  function totalUp() { var s = 0; for (var i = 0; i < torrents.length; i++) s += torrents[i].up; return s; }

  function find(id) { for (var i = 0; i < torrents.length; i++) if (torrents[i].id === id) return torrents[i]; return null; }

  function pub(tr) {
    var t = Date.now() / 1000;
    var ratio = tr.saved > 0 ? tr.uploaded / Math.max(1, tr.saved - (tr.state === 'seeding' || tr.state === 'completed' ? 0 : 0)) : 0;
    if (tr.state === 'seeding') ratio = tr.uploaded / tr.size;
    var eta = -1;
    if (tr.state === 'downloading' && tr.down > 0) eta = Math.round((tr.size - tr.saved) / tr.down);
    return {
      id: tr.id, name: tr.name, state: tr.state, progress: tr.state === 'completed' || tr.state === 'seeding' ? 1 : tr.progress,
      down: tr.down, up: tr.up, peers: tr.peers, seeds: tr.seeds, connections: tr.peers,
      total: tr.size, wanted: tr.size, done: tr.size, eta: eta, ratio: Math.round(ratio * 1000) / 1000,
      added: tr.added, save_path: tr.savePath || (config.download_dir + '\\' + tr.name.split(' ')[0]),
      sequential: tr.sequential, mode: tr.mode || 'normal',
      error: tr.error, has_metadata: true,
      num_pieces: 1024, verified_pieces: Math.round(1024 * (tr.state === 'seeding' || tr.state === 'completed' ? 1 : tr.progress)),
      down_limit: 0, up_limit: 0, tracker_seeds: tr.trackerSeeds, tracker_leechers: tr.trackerLeechers,
      uploaded: tr.uploaded, downloaded: tr.saved, active_time: Math.round(t - startedAt), magnet: ''
    };
  }

  var demo = {
    bootstrap: function () {
      tick();
      return {
        app: { name: 'Nebula Torrent', version: '1.0.0', data_dir: 'C:\\Users\\Demo\\AppData\\Roaming\\NebulaTorrent', platform: 'win32' },
        config: config,
        snapshot: demo._rawSnap(),
        public_trackers: TRACKERS
      };
    },
    snapshot: function () {
      tick();
      var now = Date.now() / 1000;
      if (now - (history._last || 0) > 0.8) {
        history._last = now;
        history.push([Math.round(now * 100) / 100, totalDown(), totalUp()]);
        if (history.length > 180) history.shift();
      }
      var list = [];
      for (var i = 0; i < torrents.length; i++) list.push(pub(torrents[i]));
      var list2 = list.slice();
      if (firstLoad) { list2 = list.slice(); }
      return {
        ts: now,
        session: {
          down: totalDown(), up: totalUp(), peers: 34 + Math.round(4 * Math.sin(now * 0.3)),
          dht_nodes: 243 + Math.round(14 * Math.sin(now * 0.13)),
          dht_running: config.dht, listening: true, port: config.port,
          port_mapped: config.upnp, mapped_port: config.upnp ? config.port : 0,
          port_message: '', has_incoming: config.upnp,
          external_ip: '203.0.113.42', download_dir: config.download_dir,
          disk_free: 128.4 * GB, disk_total: 476 * GB,
          max_download_kb: config.max_download_kb, max_upload_kb: config.max_upload_kb,
          libtorrent: '2.1.3.0 (демо)'
        },
        torrents: list2,
        history: history.slice(),
        events: events.slice(),
        last_event_id: eventSeq,
        achievements: demoAchievements()
      };
    },
    details: function (id) {
      var tr = find(id);
      if (!tr) return { error: 'not found', files: [], peers: [], trackers: [], pieces: [] };
      var files = [];
      for (var i = 0; i < tr.files.length; i++) {
        var f = tr.files[i];
        var p = tr.state === 'seeding' || tr.state === 'completed' ? 1 : Math.max(0, Math.min(1, tr.progress * 1.25 - i * 0.06));
        files.push({ index: i, name: f.name, size: f.size, done: f.size * p, progress: p, priority: 4 });
      }
      var peers = [];
      if (tr.state === 'downloading' || tr.state === 'seeding') {
        var count = Math.min(tr.peers, 12);
        for (var j = 0; j < count; j++) {
          var tags = [];
          if (j < Math.min(tr.seeds, 3)) tags.push('seed');
          if (j % 3 !== 0) tags.push('encrypted');
          if (j % 2 === 0) tags.push('uTP');
          peers.push({
            ip: (45 + j) + '.' + (12 + j * 7) + '.' + (100 + j * 3) + '.' + (21 + j * 9),
            client: CLIENTS[(j + 2) % CLIENTS.length],
            down: j === 0 ? Math.round(tr.down * 0.4) : Math.round(tr.down * 0.12 * (1 + (j % 3))),
            up: Math.round(tr.up * 0.1 * (j % 4)),
            progress: Math.min(1, Math.max(0.05, tr.progress + (j % 5 - 2) * 0.11)),
            tags: tags
          });
        }
      }
      var trackers = [];
      for (var k = 0; k < TRACKERS.length; k++) {
        var ok = k % 4 !== 3;
        trackers.push({
          url: TRACKERS[k], tier: k, message: ok ? 'ok' : (k === 3 ? 'timed out' : 'connection refused'),
          verified: ok, fails: ok ? 0 : 2, udp: TRACKERS[k].indexOf('udp://') === 0,
          status: ok ? 'ok' : 'error'
        });
      }
      var pieces = [];
      var n = 420;
      var prog = tr.state === 'seeding' || tr.state === 'completed' ? 1 : tr.progress;
      for (var q = 0; q < n; q++) {
        var pos = q / n;
        if (pos < prog - 0.02) pieces.push(100);
        else if (pos < prog + 0.03) pieces.push(Math.round(prog * 100 * ((q * 37) % 100) / 100) % 100);
        else pieces.push(0);
      }
      return { id: id, files: files, peers: peers, trackers: trackers, pieces: pieces, piece_count: 420, availability: 3.4 };
    },
    add_magnet: function (uri) {
      var m = /dn=([^&]+)/.exec(uri || '');
      var name = m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ('magnet-' + rid(8));
      var hash = (/btih:([0-9a-fA-F]{40})/i.exec(uri || '') || [null, rid(40)])[1].toLowerCase();
      if (find(hash)) return Promise.resolve({ ok: true, id: hash, duplicate: true });
      var size = Math.round((200 + Math.random() * 900) * MB);
      torrents.unshift(makeTorrent({ id: hash, name: name, size: size, state: 'downloading', progress: 0.01, peers: 3, seeds: 1, age: 0, files: [{ name: name, size: size }] }));
      return Promise.resolve({ ok: true, id: hash, duplicate: false });
    },
    add_torrent_bytes: function (data, filename, savePath) {
      var name = String(filename || 'file.torrent').replace(/\.torrent$/i, '');
      var size = Math.round((100 + Math.random() * 700) * MB);
      var id = rid(40);
      torrents.unshift(makeTorrent({ id: id, name: name, size: size, state: 'downloading', progress: 0.02, peers: 2, seeds: 1, age: 0, files: [{ name: name, size: size }] }));
      return Promise.resolve({ ok: true, id: id, duplicate: false, name: name, filename: filename });
    },
    add_torrent_file: function (path, savePath) {
      return this.add_torrent_bytes('', String(path).split(/[\\/]/).pop(), savePath);
    },
    pick_torrent_files: function () {
      var name = 'debian-13.1.0-amd64-netinst.iso';
      var id = rid(40);
      torrents.unshift(makeTorrent({ id: id, name: name, size: 640 * MB, state: 'downloading', progress: 0.05, peers: 4, seeds: 2, age: 0, files: [{ name: name, size: 640 * MB }, { name: 'SHA256SUMS', size: 1500 }] }));
      return Promise.resolve({ ok: true, added: [{ path: 'C:\\Users\\Demo\\Downloads\\' + name + '.torrent', id: id, duplicate: false, name: name }], errors: [] });
    },
    pause: function (id) { var t = find(id); if (t) { t.state = 'paused'; t.down = 0; t.up = 0; t.peers = 0; } return Promise.resolve({ ok: true }); },
    resume: function (id) {
      var t = find(id); if (!t) return Promise.resolve({ ok: true });
      if (t.progress >= 1) { t.state = 'seeding'; } else { t.state = 'downloading'; t.peers = 12; }
      return Promise.resolve({ ok: true });
    },
    remove: function (id) {
      for (var i = 0; i < torrents.length; i++) if (torrents[i].id === id) { torrents.splice(i, 1); break; }
      return Promise.resolve({ ok: true });
    },
    recheck: function (id) { var t = find(id); if (t && t.state !== 'paused') { t.state = 'checking'; setTimeout(function () { t.state = t.progress >= 1 ? 'seeding' : 'downloading'; }, 2200); } return Promise.resolve({ ok: true }); },
    set_sequential: function (id, on) { var t = find(id); if (t) t.sequential = !!on; return Promise.resolve({ ok: true }); },
    set_torrent_mode: function (id, mode) { var t = find(id); if (t) t.mode = (mode === 'download' || mode === 'upload') ? mode : 'normal'; return Promise.resolve({ ok: true }); },
    set_torrent_limits: function () { return Promise.resolve({ ok: true }); },
    set_file_priority: function (id, index, prio) { var d = demo.details(id); if (d.files && d.files[index]) d.files[index].priority = prio; return Promise.resolve({ ok: true }); },
    set_all_file_priorities: function () { return Promise.resolve({ ok: true }); },
    boost_trackers: function () { return Promise.resolve({ ok: true, added: 0 }); },
    force_reannounce: function () { return Promise.resolve({ ok: true }); },
    set_save_path: function (id, path) { var t = find(id); if (t) t.savePath = path; return Promise.resolve({ ok: true }); },
    save_settings: function (values) {
      for (var k in values) if (Object.prototype.hasOwnProperty.call(values, k) && Object.prototype.hasOwnProperty.call(config, k)) config[k] = values[k];
      return Promise.resolve({ ok: true, config: config });
    },
    reopen_ports: function () { return Promise.resolve({ ok: true }); },
    pick_folder: function () { return Promise.resolve({ ok: true, path: config.download_dir, cancelled: true }); },
    reveal_path: function () { return Promise.resolve({ ok: true }); },
    open_url: function () { return Promise.resolve({ ok: true }); },
    log_js: function () { return Promise.resolve(true); },
    win_minimize: function () { return Promise.resolve(); },
    win_toggle_max: function () { return Promise.resolve({ maximized: false }); },
    win_resize: function () { return Promise.resolve(); },
    win_get_size: function () { return Promise.resolve({ width: window.innerWidth, height: window.innerHeight }); },
    win_close: function () { return Promise.resolve(); },
    win_toggle_fullscreen: function () { return Promise.resolve(); }
  };

  demo._rawSnap = demo.snapshot;
  ['bootstrap', 'snapshot', 'details'].forEach(function (k) {
    var f = demo[k];
    demo[k] = function () { try { return Promise.resolve(f.apply(demo, arguments)); } catch (e) { return Promise.reject(e); } };
  });
  window.NB_DEMO = {
    createApi: function () { return demo; }
  };
})();
