/* ==========================================================================
   NEBULA TORRENT — canvases: global speed graph, card sparklines, starfield
   ========================================================================== */
(function () {
  'use strict';
  var NB = window.NB;
  var clamp = NB.clamp;

  // ------------------------------------------------------------------------
  // Global speed graph (hero)
  // ------------------------------------------------------------------------
  function SpeedGraph(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.data = [];       // displayed values [{d,u}]
    this.from = [];       // previous displayed values
    this.target = [];     // newest history [{d,u}]
    this.max = 2048;
    this.targetMax = 2048;
    this.raf = 0;
    this.animStart = 0;
    this.animDur = 480;
    var self = this;
    if (window.ResizeObserver) {
      new ResizeObserver(function () { self.resize(); }).observe(canvas);
    }
    window.addEventListener('resize', NB.debounce(function () { self.resize(); }, 120));
    this.resize();
  }

  SpeedGraph.prototype.resize = function () {
    var r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.draw();
  };

  SpeedGraph.prototype.push = function (history) {
    var pts = [];
    for (var i = 0; i < (history || []).length; i++) {
      var p = history[i];
      pts.push({ d: Number(p[1]) || 0, u: Number(p[2]) || 0 });
    }
    if (!pts.length) pts.push({ d: 0, u: 0 });
    this.from = this.data.length ? this.data : [];
    this.target = pts;
    var m = 0;
    for (var j = 0; j < pts.length; j++) if (pts[j].d > m) m = pts[j].d;
    this.targetMax = Math.max(2048, m * 1.3);
    this.animStart = performance.now();
    this.animDur = NB.REDUCED ? 1 : 520;
    this.kick();
  };

  SpeedGraph.prototype.kick = function () {
    if (this.raf) return;
    var self = this;
    var step = function (now) {
      self.raf = 0;
      var t = clamp((now - self.animStart) / self.animDur, 0, 1);
      var e = 1 - Math.pow(1 - t, 3);
      var n = self.target.length;
      var from = self.from;
      var next = new Array(n);
      var maxV = 0;
      for (var i = 0; i < n; i++) {
        var to = self.target[i];
        // scroll illusion: slot i was previously occupied by slot i-1
        var prev = from[i + (from.length - n) - 1];
        if (!prev) prev = from[0] || to;
        var v = {
          d: prev.d + (to.d - prev.d) * e,
          u: prev.u + (to.u - prev.u) * e
        };
        next[i] = v;
        if (v.d > maxV) maxV = v.d;
      }
      self.data = next;
      self.max += (self.targetMax - self.max) * (0.18 + 0.82 * e);
      self.draw();
      if (t < 1) self.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  };

  SpeedGraph.prototype.draw = function () {
    var ctx = this.ctx, w = this.w, h = this.h, dpr = this.dpr;
    if (!w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var data = this.data, n = data.length;
    if (n < 2) return;
    var padT = 8, padB = 5;
    var max = Math.max(1, this.max);
    var X = function (i) { return (i / (n - 1)) * w; };
    var Y = function (v) { return h - padB - clamp(v / max, 0, 1) * (h - padT - padB); };

    // grid
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.055)';
    for (var g = 1; g <= 2; g++) {
      var gy = Math.round(padT + (h - padT - padB) * g / 3) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
    }

    var curve = function (key) {
      ctx.beginPath();
      ctx.moveTo(X(0), Y(data[0][key]));
      for (var i = 1; i < n; i++) {
        var x0 = X(i - 1), y0 = Y(data[i - 1][key]);
        var x1 = X(i), y1 = Y(data[i][key]);
        var mx = (x0 + x1) / 2;
        ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1);
      }
    };

    // idle when there is no traffic at all: keep the chart calm instead of a
    // glowing line glued to the bottom
    var live = 0;
    for (var q = 0; q < n; q++) {
      if (data[q].d > live) live = data[q].d;
      if (data[q].u > live) live = data[q].u;
    }
    var idle = live < 1;

    // download area
    curve('d');
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath();
    var gd = ctx.createLinearGradient(0, 0, 0, h);
    gd.addColorStop(0, idle ? 'rgba(34,211,238,0.10)' : 'rgba(34,211,238,0.36)');
    gd.addColorStop(0.65, idle ? 'rgba(99,102,241,0.03)' : 'rgba(99,102,241,0.12)');
    gd.addColorStop(1, 'rgba(34,211,238,0)');
    ctx.fillStyle = gd;
    ctx.fill();

    // download line
    curve('d');
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = idle ? 'rgba(103,232,249,0.32)' : '#67e8f9';
    ctx.lineWidth = 1.8;
    ctx.shadowColor = 'rgba(34,211,238,0.75)'; ctx.shadowBlur = idle ? 0 : 9;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // upload line
    curve('u');
    ctx.strokeStyle = idle ? 'rgba(196,181,253,0.2)' : 'rgba(196,181,253,0.92)'; ctx.lineWidth = 1.5;
    ctx.stroke();

    if (idle) return;

    // live dots
    var lx = X(n - 1), dy = Y(data[n - 1].d), uy = Y(data[n - 1].u);
    ctx.fillStyle = '#a5f3fc';
    ctx.beginPath(); ctx.arc(lx - 1.5, dy, 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(165,243,252,0.25)';
    ctx.beginPath(); ctx.arc(lx - 1.5, dy, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ddd6fe';
    ctx.beginPath(); ctx.arc(lx - 1.5, uy, 2, 0, Math.PI * 2); ctx.fill();
  };

  NB.SpeedGraph = SpeedGraph;

  // ------------------------------------------------------------------------
  // Per-card mini sparkline (44 slots of download speed)
  // ------------------------------------------------------------------------
  var SPARK_SLOTS = 44;

  NB.drawSpark = function (canvas, values, state) {
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    var n = values.length;
    var bw = W / SPARK_SLOTS;
    var gap = Math.max(1, bw * 0.3);

    // baseline
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, H - 2, W, 2);

    if (!n) return;
    var max = 1024;
    for (var i = 0; i < n; i++) if (values[i] > max) max = values[i];

    var colors;
    if (state === 'downloading' || state === 'metadata' || state === 'checking') colors = ['#22d3ee', '#6366f1'];
    else if (state === 'seeding' || state === 'completed') colors = ['#34d399', '#0ea5e9'];
    else if (state === 'error') colors = ['#fb7185', '#e11d48'];
    else colors = ['#7c7fa6', '#4b4e73'];

    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(1, colors[1]);
    ctx.fillStyle = grad;

    var start = SPARK_SLOTS - n;
    for (var k = 0; k < n; k++) {
      var v = values[k];
      var hh = Math.max(2, (v / max) * (H - 6));
      var x = (start + k) * bw + gap / 2;
      var wBar = bw - gap;
      var y = H - hh;
      var r = Math.min(wBar / 2, 1.6);
      ctx.beginPath();
      ctx.moveTo(x, H);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.lineTo(x + wBar - r, y);
      ctx.quadraticCurveTo(x + wBar, y, x + wBar, y + r);
      ctx.lineTo(x + wBar, H);
      ctx.closePath();
      ctx.fill();
    }
  };

  NB.SPARK_SLOTS = SPARK_SLOTS;

  // ------------------------------------------------------------------------
  // Starfield background
  // ------------------------------------------------------------------------
  NB.initStars = function () {
    var canvas = NB.$('#stars');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var W = 0, H = 0, dpr = 1, stars = [];
    var tints = ['220,225,255', '220,225,255', '165,243,252', '196,181,253', '249,168,212'];

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      var count = Math.round((W * H) / 22000);
      stars = [];
      for (var i = 0; i < count; i++) {
        stars.push({
          x: Math.random() * W,
          y: Math.random() * H,
          r: Math.random() * 1.25 + 0.35,
          a: Math.random() * 0.45 + 0.12,
          p: Math.random() * Math.PI * 2,
          s: Math.random() * 0.014 + 0.004,
          vx: (Math.random() - 0.5) * 0.05,
          vy: -(Math.random() * 0.06 + 0.012),
          tint: tints[Math.floor(Math.random() * tints.length)]
        });
      }
    }

    // Static starfield: drawn once (and on resize).  A constantly repainting
    // full-window canvas under glass panels was the main source of jank in
    // WebView2, especially on modest GPUs.
    function draw() {
      if (NB.REDUCED) { ctx.clearRect(0, 0, W, H); return; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < stars.length; i++) {
        var st = stars[i];
        var tw = 0.55 + 0.45 * Math.sin(st.p);
        ctx.beginPath();
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(' + st.tint + ',' + (st.a * tw).toFixed(3) + ')';
        ctx.fill();
      }
    }
    function redraw() { resize(); draw(); }
    redraw();
    window.addEventListener('resize', NB.debounce(redraw, 150));
  };
})();
