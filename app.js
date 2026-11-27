(function () {
  'use strict';

  var MAJOR = [0, 2, 4, 5, 7, 9, 11];
  var KOR = ['도', '도#', '레', '레#', '미', '파', '파#', '솔', '솔#', '라', '라#', '시'];
  var KOR_F = ['도', '레♭', '레', '미♭', '미', '파', '솔♭', '솔', '라♭', '라', '시♭', '시'];
  var LET = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var LET_F = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  var KEYS = [0, 2, 4, 5, 7, 9, 11];
  var RANGE = 19;          // 으뜸음에서 위로 쓰는 반음 수
  var ROLL_SPAN = 35;      // 입이 다 벌어지는 손목 회전 각도
  var DRAG_SPAN = 90;      // 입이 다 벌어지는 드래그 거리(px)
  var PAD_EDGE = 16;       // 패드와 가로 음계의 좌우 여백(px). 둘이 같아야 손가락 위에 음이름이 온다
  var DEAD = 0.3;          // 스냅: 음 주변에서 달라붙는 구간(음 간격 대비)
  var SWITCH = 0.58;       // 스냅: 다음 음으로 넘어가는 지점. 0.5보다 커서 경계에서 음이 튀지 않는다

  var $ = function (id) { return document.getElementById(id); };
  var pad = $('pad'), startBtn = $('start'), hint = $('hint'), sub = $('sub'), notice = $('notice');
  var ring = $('ring'), dot = $('dot'), marker = $('marker'), ruler = $('ruler');
  var readout = $('readout'), noteName = $('noteName'), noteCode = $('noteCode');
  var mouthEl = $('mouth'), mouthClip = $('mouthClipShape'), brows = $('brows'), creature = $('creature');
  var eyeL = $('eyeL'), eyeR = $('eyeR');
  var stage = $('stage'), viewTouch = $('viewTouch'), viewTilt = $('viewTilt');
  var water = $('water'), pillInner = $('pillInner'), vmarker = $('vmarker');
  var modeBtn = $('modeBtn'), snapBtn = $('snap'), zeroBtn = $('zero');
  var sheet = $('sheet'), octLabel = $('octLabel'), optKey = $('optKey');

  // ---------- 설정 ----------
  var cfg = { snap: true, span: 60, key: 0, chroma: false, octave: 0, names: 'kor' };
  try {
    var saved = JSON.parse(localStorage.getItem('giulton.v1') || 'null');
    if (saved && typeof saved === 'object') {
      if (typeof saved.snap === 'boolean') cfg.snap = saved.snap;
      if ([40, 60, 80].indexOf(saved.span) >= 0) cfg.span = saved.span;
      if (KEYS.indexOf(saved.key) >= 0) cfg.key = saved.key;
      if (typeof saved.chroma === 'boolean') cfg.chroma = saved.chroma;
      if (typeof saved.octave === 'number' && saved.octave >= -2 && saved.octave <= 2) cfg.octave = Math.round(saved.octave);
      if (saved.names === 'kor' || saved.names === 'abc') cfg.names = saved.names;
    }
  } catch (err) {}
  function save() { try { localStorage.setItem('giulton.v1', JSON.stringify(cfg)); } catch (err) {} }

  var state = {
    started: false, mode: 'touch',
    sensor: null,            // null: 확인 중, true: 사용 가능, false: 사용 불가
    beta: 0, gamma: 0, beta0: null, gamma0: 0, needZero: true,
    playing: false, pointer: null, sx: 0, sy: 0, cx: 0, cy: 0,
    pos: 0.5, onset: 0, hold: 0, drift: 0
  };

  // ---------- 음계 ----------
  var root = 60, targets = [], hTicks = [], vTicks = [], heldIdx = 0;

  function pc(midi) { return ((midi % 12) + 12) % 12; }
  function nameOf(midi) {
    var flat = cfg.key === 5;
    var table = cfg.names === 'kor' ? (flat ? KOR_F : KOR) : (flat ? LET_F : LET);
    return table[pc(midi)];
  }
  function nearestIdx(s) {
    var idx = 0, best = 99;
    for (var i = 0; i < targets.length; i++) {
      var d = Math.abs(targets[i] - s);
      if (d < best) { best = d; idx = i; }
    }
    return idx;
  }

  function rebuild() {
    root = 60 + cfg.key - (cfg.key > 5 ? 12 : 0) + 12 * cfg.octave;
    targets = [];
    for (var s = 0; s <= RANGE; s++) {
      if (cfg.chroma || MAJOR.indexOf(s % 12) >= 0) targets.push(s);
    }
    var old = document.querySelectorAll('.tick, .vtick');
    for (var i = 0; i < old.length; i++) old[i].parentNode.removeChild(old[i]);
    hTicks = []; vTicks = [];
    targets.forEach(function (t) {
      var major = MAJOR.indexOf(t % 12) >= 0;
      var label = major ? nameOf(root + t) : '';
      var h = document.createElement('div');
      h.className = 'tick' + (major ? '' : ' minor');
      h.style.left = (t / RANGE * 100) + '%';
      h.textContent = label;
      ruler.appendChild(h); hTicks.push(h);
      var v = document.createElement('div');
      v.className = 'vtick' + (major ? '' : ' minor');
      v.style.bottom = (t / RANGE * 100) + '%';
      v.textContent = label;
      pillInner.appendChild(v); vTicks.push(v);
    });
    heldIdx = nearestIdx(state.pos * RANGE);
  }

  // 스냅: 음 근처에서는 달라붙고, 음과 음 사이에서는 미끄러진다
  function magnet(s) {
    if (!cfg.snap) { heldIdx = nearestIdx(s); return s; }
    for (var guard = 0; guard < 24; guard++) {
      var h = targets[heldIdx];
      var hi = heldIdx < targets.length - 1 ? targets[heldIdx + 1] : h;
      var lo = heldIdx > 0 ? targets[heldIdx - 1] : h;
      if (s > h && hi > h && (s - h) / (hi - h) > SWITCH) { heldIdx++; continue; }
      if (s < h && lo < h && (h - s) / (h - lo) > SWITCH) { heldIdx--; continue; }
      var d = s - h, gap = d > 0 ? hi - h : h - lo;
      if (gap === 0) return h;
      var u = Math.abs(d) / gap;
      var bend = u <= DEAD ? 0 : (u - DEAD) / (SWITCH - DEAD) * 0.5;
      return h + (d > 0 ? 1 : -1) * bend * gap;
    }
    return targets[heldIdx];
  }

  // ---------- 소리 ----------
  var ctx, osc1, osc2, f1, f2, lp, amp, lfoGain, noiseGain;

  function buildAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    osc1 = ctx.createOscillator(); osc1.type = 'sawtooth';
    osc2 = ctx.createOscillator(); osc2.type = 'square';
    var g1 = ctx.createGain(); g1.gain.value = 0.55;
    var g2 = ctx.createGain(); g2.gain.value = 0.22;
    osc1.connect(g1); osc2.connect(g2);

    f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 5;
    f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 8;
    var f3 = ctx.createBiquadFilter(); f3.type = 'bandpass'; f3.Q.value = 6; f3.frequency.value = 2700;
    lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
    var f1g = ctx.createGain(); f1g.gain.value = 1.7;
    var f2g = ctx.createGain(); f2g.gain.value = 1.0;
    var f3g = ctx.createGain(); f3g.gain.value = 0.25;
    var lpg = ctx.createGain(); lpg.gain.value = 0.18;

    [g1, g2].forEach(function (g) { g.connect(f1); g.connect(f2); g.connect(f3); g.connect(lp); });
    amp = ctx.createGain(); amp.gain.value = 0;
    f1.connect(f1g); f1g.connect(amp);
    f2.connect(f2g); f2g.connect(amp);
    f3.connect(f3g); f3g.connect(amp);
    lp.connect(lpg); lpg.connect(amp);

    var comp = ctx.createDynamicsCompressor();
    amp.connect(comp); comp.connect(ctx.destination);

    // 숨소리
    var len = Math.floor(ctx.sampleRate * 1.5);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate), data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    var noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    var nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 2600; nf.Q.value = 0.8;
    noiseGain = ctx.createGain(); noiseGain.gain.value = 0;
    noise.connect(nf); nf.connect(noiseGain); noiseGain.connect(comp);

    var lfo = ctx.createOscillator(); lfo.frequency.value = 5.4;
    lfoGain = ctx.createGain(); lfoGain.gain.value = 0;
    lfo.connect(lfoGain); lfoGain.connect(osc1.detune); lfoGain.connect(osc2.detune);

    osc1.start(); osc2.start(); lfo.start(); noise.start();
  }

  function setAudio(freq, mouth, vib, on, onset) {
    if (!ctx) return;
    var t = ctx.currentTime;
    var m = Math.pow(mouth, 0.7) * (1 - 0.6 * onset);     // 음이 시작될 때는 입이 닫힌 데서 열린다
    osc1.frequency.setTargetAtTime(freq, t, 0.018);
    osc2.frequency.setTargetAtTime(freq, t, 0.018);
    f1.frequency.setTargetAtTime(280 + 680 * m, t, 0.02);   // 우 → 와
    f2.frequency.setTargetAtTime(700 + 950 * m, t, 0.02);
    f1.Q.setTargetAtTime(6 - 2 * m, t, 0.02);
    lp.frequency.setTargetAtTime(450 + 2600 * m, t, 0.02);
    lfoGain.gain.setTargetAtTime(vib * 42, t, 0.05);
    amp.gain.setTargetAtTime(on ? 0.3 + 0.55 * m : 0, t, on ? 0.01 : 0.05);
    noiseGain.gain.setTargetAtTime(on ? 0.012 + 0.03 * m + 0.05 * onset : 0, t, 0.02);
  }

  // ---------- 센서 ----------
  function onOrient(e) {
    if (e.beta === null || e.gamma === null || isNaN(e.beta)) return;
    if (state.sensor !== true) { state.sensor = true; refreshUi(); }
    if (state.beta0 === null || state.needZero) {
      state.beta = e.beta; state.gamma = e.gamma;
      state.beta0 = e.beta; state.gamma0 = e.gamma; state.needZero = false;
      return;
    }
    // 천천히 움직일 때는 많이, 빨리 움직일 때는 적게 걸러서 손떨림만 없앤다
    var db = e.beta - state.beta, dg = e.gamma - state.gamma;
    state.beta += db * Math.min(0.6, 0.12 + Math.abs(db) * 0.08);
    state.gamma += dg * Math.min(0.6, 0.15 + Math.abs(dg) * 0.06);
  }

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  // ---------- 매 프레임 ----------
  var last = 0, phase = 0;

  function frame(now) {
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;

    var useTilt = state.sensor === true && state.mode === 'tilt';
    var dx = state.cx - state.sx, dy = state.cy - state.sy;
    var drag = clamp01(Math.sqrt(dx * dx + dy * dy) / DRAG_SPAN);
    var mouth = 0, vibUser = 0, pos = state.pos, roll = 0;

    if (useTilt) {
      pos = clamp01(0.5 + (state.beta - state.beta0) / cfg.span);
      roll = state.gamma - state.gamma0;
      mouth = clamp01(Math.abs(roll) / ROLL_SPAN);
      vibUser = state.playing ? drag : 0;
    } else if (state.playing) {
      var r = pad.getBoundingClientRect();
      pos = clamp01((state.cx - r.left - PAD_EDGE) / (r.width - PAD_EDGE * 2));
      mouth = clamp01(Math.abs(dy) / DRAG_SPAN);
    }
    state.pos = pos;

    var out = magnet(pos * RANGE);
    var held = targets[heldIdx];

    if (state.playing) {
      state.hold += dt;
      state.onset *= Math.exp(-dt / 0.07);
    }
    var autoVib = state.playing ? clamp01((state.hold - 0.35) / 0.5) * 0.2 : 0;   // 길게 누르면 살짝 떨린다
    var vib = Math.max(vibUser, autoVib);
    state.drift = Math.max(-0.03, Math.min(0.03, state.drift * 0.98 + (Math.random() - 0.5) * dt * 0.6));

    var midi = root + out;
    var freq = 440 * Math.pow(2, (midi - state.onset * 1.2 + state.drift - 69) / 12);
    setAudio(freq, mouth, vib, state.playing, state.onset);

    phase += dt * 5.4 * 2 * Math.PI;
    var wob = state.playing ? Math.sin(phase) * vib : 0;

    // 음이름
    var near = Math.round(midi);
    noteName.textContent = nameOf(near);
    noteCode.textContent = LET[pc(near)] + (Math.floor(near / 12) - 1);
    readout.classList.toggle('on', state.playing);
    var lit = Math.abs(out - held) < 0.3;

    if (state.mode === 'tilt') {
      var H = viewTilt.clientHeight;
      water.style.top = (26 + (1 - pos) * (H - 52) + wob * 4).toFixed(1) + 'px';
      var rot = Math.max(-25, Math.min(25, roll * 0.6)) + wob * 2;
      water.style.transform = 'rotate(' + rot.toFixed(1) + 'deg)';
      vmarker.style.bottom = (out / RANGE * 100) + '%';
      for (var k = 0; k < vTicks.length; k++) vTicks[k].classList.toggle('on', k === heldIdx && lit);
    } else {
      marker.style.left = (out / RANGE * 100) + '%';
      for (var j = 0; j < hTicks.length; j++) hTicks[j].classList.toggle('on', j === heldIdx && lit);
      var open = state.playing ? 0.1 + 0.9 * Math.pow(mouth, 0.7) : 0;
      var rx = 18 + 9 * open, ry = 3 + 29 * open;
      mouthEl.setAttribute('rx', rx); mouthEl.setAttribute('ry', ry);
      mouthClip.setAttribute('rx', rx); mouthClip.setAttribute('ry', ry);
      var eye = (8 + 3.5 * pos).toFixed(1);
      eyeL.setAttribute('r', eye); eyeR.setAttribute('r', eye);
      brows.setAttribute('transform', 'translate(0,' + (5 - pos * 14).toFixed(1) + ')');
      creature.style.transform = 'translate(' + (wob * 3).toFixed(1) + 'px,0) rotate(' + (wob * 4).toFixed(1) + 'deg) scale(' + (state.playing ? 1.04 : 1) + ')';
    }

    if (state.playing) {
      var pr = pad.getBoundingClientRect();
      ring.style.left = (state.sx - pr.left) + 'px'; ring.style.top = (state.sy - pr.top) + 'px';
      dot.style.left = (state.cx - pr.left) + 'px'; dot.style.top = (state.cy - pr.top) + 'px';
    }
    requestAnimationFrame(frame);
  }

  // ---------- 화면 상태 ----------
  function press(group, value) {
    var btns = group.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].setAttribute('aria-pressed', String(btns[i].getAttribute('data-v') === String(value)));
  }

  function refreshUi() {
    var tilt = state.mode === 'tilt';
    modeBtn.textContent = '⇄ ' + (tilt ? '기울기 모드' : '터치 모드');
    modeBtn.setAttribute('aria-label', '연주 모드 바꾸기. 지금은 ' + (tilt ? '기울기 모드' : '터치 모드'));
    viewTouch.hidden = tilt;
    viewTilt.hidden = !tilt;
    stage.classList.toggle('tilt', tilt);
    zeroBtn.hidden = !tilt;
    snapBtn.setAttribute('aria-pressed', String(cfg.snap));
    snapBtn.textContent = cfg.snap ? '스냅 켜짐' : '스냅 꺼짐';

    press($('optSpan'), cfg.span);
    press(optKey, cfg.key);
    press($('optChroma'), cfg.chroma ? 1 : 0);
    press($('optNames'), cfg.names);
    var keyBtns = optKey.querySelectorAll('button');
    for (var i = 0; i < keyBtns.length; i++) keyBtns[i].textContent = (cfg.names === 'kor' ? KOR : LET)[KEYS[i]];
    octLabel.textContent = '옥타브 ' + (cfg.octave > 0 ? '+' : '') + cfg.octave;

    if (state.started) {
      if (tilt) {
        hint.textContent = '누르고 기울여 보세요';
        sub.textContent = '앞뒤 기울기는 음정, 손목을 비틀면 입, 밀면 떨림';
      } else {
        hint.textContent = '누르고 좌우로 문질러 보세요';
        sub.textContent = '좌우는 음정, 위아래로 밀면 입이 벌어져요';
      }
    }
    if (state.sensor === false) {
      notice.textContent = '이 화면에서는 기울기 센서를 쓸 수 없어서 터치 모드만 됩니다.';
      notice.className = 'warn';
    } else {
      notice.textContent = !tilt || !state.started ? '' : (state.sensor === true ? '편한 각도에서 영점 맞추기를 누르세요.' : '기울기 센서 확인 중');
      notice.className = '';
    }
  }

  function applyCfg() { save(); rebuild(); refreshUi(); }

  // ---------- 조작 ----------
  startBtn.addEventListener('click', function () {
    try {
      buildAudio();
      ctx.resume();
    } catch (err) {
      notice.textContent = '이 브라우저에서는 소리를 켤 수 없어요. 다른 브라우저로 열어 보세요.';
      notice.className = 'warn';
      return;
    }
    var ask = Promise.resolve('granted');
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      ask = DeviceOrientationEvent.requestPermission().catch(function () { return 'denied'; });
    }
    ask.then(function (res) {
      if (res === 'granted') {
        window.addEventListener('deviceorientation', onOrient);
        setTimeout(function () { if (state.sensor === null) { state.sensor = false; state.mode = 'touch'; refreshUi(); } }, 1500);
      } else {
        state.sensor = false; state.mode = 'touch';
      }
      refreshUi();
    });
    state.started = true;
    startBtn.hidden = true;
    hint.hidden = false;
    refreshUi();
  });

  pad.addEventListener('pointerdown', function (e) {
    if (!state.started || state.pointer !== null) return;
    state.pointer = e.pointerId;
    try { pad.setPointerCapture(e.pointerId); } catch (err) {}
    state.sx = state.cx = e.clientX; state.sy = state.cy = e.clientY;
    state.playing = true; state.onset = 1; state.hold = 0;
    pad.classList.add('live');
    if (ctx && ctx.state !== 'running') ctx.resume();
    e.preventDefault();
  });
  pad.addEventListener('pointermove', function (e) {
    if (e.pointerId !== state.pointer) return;
    state.cx = e.clientX; state.cy = e.clientY;
  });
  function release(e) {
    if (e.pointerId !== state.pointer) return;
    state.pointer = null; state.playing = false;
    pad.classList.remove('live');
  }
  pad.addEventListener('pointerup', release);
  pad.addEventListener('pointercancel', release);
  pad.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  modeBtn.addEventListener('click', function () {
    if (state.mode === 'touch') {
      if (state.sensor !== false) { state.mode = 'tilt'; state.needZero = true; }
    } else {
      state.mode = 'touch';
    }
    refreshUi();
  });
  snapBtn.addEventListener('click', function () { cfg.snap = !cfg.snap; save(); refreshUi(); });
  zeroBtn.addEventListener('click', function () { state.needZero = true; });

  $('gear').addEventListener('click', function () { sheet.hidden = false; });
  $('sheetClose').addEventListener('click', function () { sheet.hidden = true; });
  sheet.addEventListener('click', function (e) { if (e.target === sheet) sheet.hidden = true; });

  KEYS.forEach(function (k) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.setAttribute('data-v', String(k));
    optKey.appendChild(b);
  });
  function bindOpts(id, apply) {
    $(id).addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      apply(b.getAttribute('data-v'));
      applyCfg();
    });
  }
  bindOpts('optSpan', function (v) { cfg.span = Number(v); });
  bindOpts('optKey', function (v) { cfg.key = Number(v); });
  bindOpts('optChroma', function (v) { cfg.chroma = v === '1'; });
  bindOpts('optNames', function (v) { cfg.names = v; });
  $('octDown').addEventListener('click', function () { cfg.octave = Math.max(-2, cfg.octave - 1); applyCfg(); });
  $('octUp').addEventListener('click', function () { cfg.octave = Math.min(2, cfg.octave + 1); applyCfg(); });

  rebuild();
  refreshUi();
  requestAnimationFrame(frame);
})();
