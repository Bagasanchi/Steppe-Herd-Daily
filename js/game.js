/* Steppe Herd Daily - app, rendering, input, audio and Playgama Bridge wiring. */
(function () {
    'use strict';

    var P = window.SteppePuzzle;
    var I18N = window.SteppeI18n;
    var B = window.bridge || null;
    var STORE_KEY = 'shd_state_v1';
    var COATS = ['#9a5b2e', '#3b2413', '#c9a25a', '#7b7f86'];
    var GAME_VERSION = '1.1.0';
    try { if (B) B.gameVersion = GAME_VERSION; } catch (e) { /* older bridge */ }

    function $(id) { return document.getElementById(id); }

    // ---------------- analytics (one adapter for every custom event) ----------------
    function track(name, data) {
        try {
            if (B && B.analytics && typeof B.analytics.send === 'function') B.analytics.send(name, data);
        } catch (e) { /* analytics unavailable */ }
    }

    // performance_sample: ~30 s windows of visible gameplay only (game screen, no overlay, tab visible)
    var perf = { frames: [], active: 0, start: 0, last: 0 };
    function perfActive() { return !document.hidden && $('game').classList.contains('active') && !anyOverlay(); }
    function pct(sorted, p) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0; }
    function perfFlush(now) {
        var f = perf.frames;
        if (f.length >= 10) {
            var s = f.slice().sort(function (a, b) { return a - b; });
            var fps = f.map(function (ms) { return 1000 / ms; }).sort(function (a, b) { return a - b; });
            var over = function (t) { return f.filter(function (ms) { return ms > t; }).length; };
            track('performance_sample', {
                target_fps: 60, window_ms: Math.round(now - perf.start), active_ms: Math.round(perf.active),
                frame_count: f.length, fps_avg: +(f.length * 1000 / perf.active).toFixed(1), fps_p10: +pct(fps, 0.1).toFixed(1),
                frame_time_p50_ms: +pct(s, 0.5).toFixed(1), frame_time_p95_ms: +pct(s, 0.95).toFixed(1),
                frame_time_p99_ms: +pct(s, 0.99).toFixed(1), frame_time_max_ms: +s[s.length - 1].toFixed(1),
                frames_over_50ms: over(50), frames_over_100ms: over(100), frames_over_250ms: over(250),
                frames_over_500ms: over(500), frames_over_1000ms: over(1000), game_version: GAME_VERSION
            });
        }
        perf.frames = []; perf.active = 0; perf.start = now;
    }
    function perfLoop(now) {
        if (perfActive()) {
            if (perf.last) { var dt = now - perf.last; perf.frames.push(dt); perf.active += dt; }
            perf.last = now;
            if (!perf.start) perf.start = now;
        } else {
            perf.last = 0; // never count a hidden/paused gap as a frame
        }
        if (perf.start && now - perf.start >= 30000) perfFlush(now);
        requestAnimationFrame(perfLoop);
    }

    // ---------------- state ----------------
    var S = {
        sound: true,
        tutorialSeen: false,
        practiceLevel: 1,
        daily: {},          // dayNum -> {moves, par, stars, hints, path}
        streak: 0,
        best: 0,
        lastSolvedDay: 0
    };
    var L = I18N.en;

    function t(key, vars) {
        var s = (L[key] !== undefined ? L[key] : I18N.en[key]);
        if (vars) for (var k in vars) s = String(s).replace('{' + k + '}', vars[k]);
        return s;
    }

    function save() {
        var json = JSON.stringify(S);
        try {
            if (B && B.storage) B.storage.set([STORE_KEY], [json]).catch(function () {});
        } catch (e) { /* storage unavailable */ }
    }

    function load() {
        return new Promise(function (resolve) {
            if (!B || !B.storage) return resolve();
            try {
                B.storage.get([STORE_KEY]).then(function (data) {
                    var raw = data && data[0];
                    if (raw) {
                        try {
                            var obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
                            for (var k in obj) if (Object.prototype.hasOwnProperty.call(S, k)) S[k] = obj[k];
                        } catch (e) { /* corrupt save, start fresh */ }
                    }
                    resolve();
                }).catch(function () { resolve(); });
            } catch (e) { resolve(); }
        });
    }

    // ---------------- audio ----------------
    var sounds = {};
    var music = null;
    var gestureSeen = false;
    var mute = { platform: false, ad: false, paused: false, hidden: false };

    function audioAllowed() { return S.sound && !mute.platform && !mute.ad && !mute.paused && !mute.hidden; }

    function loadAudio(onProgress) {
        var names = ['move', 'corral', 'win', 'click', 'bump'];
        var done = 0, total = names.length + 1;
        return new Promise(function (resolve) {
            function tick() { done++; onProgress(done / total); if (done >= total) resolve(); }
            names.forEach(function (n) {
                var a = new Audio();
                a.preload = 'auto';
                var settled = false;
                function fin() { if (!settled) { settled = true; tick(); } }
                a.addEventListener('canplaythrough', fin, { once: true });
                a.addEventListener('error', fin, { once: true });
                setTimeout(fin, 4000);
                a.src = 'audio/' + n + '.mp3';
                sounds[n] = a;
            });
            music = new Audio();
            music.loop = true;
            music.volume = 0.45;
            music.preload = 'auto';
            var ms = false;
            function mfin() { if (!ms) { ms = true; tick(); } }
            music.addEventListener('canplaythrough', mfin, { once: true });
            music.addEventListener('error', mfin, { once: true });
            setTimeout(mfin, 5000);
            music.src = 'audio/music.mp3';
        });
    }

    function sfx(name, vol) {
        if (!audioAllowed() || !sounds[name]) return;
        try {
            var a = sounds[name].cloneNode();
            a.volume = vol || 0.8;
            var p = a.play();
            if (p && p.catch) p.catch(function () {});
        } catch (e) { /* ignore */ }
    }

    function updateMusic() {
        if (!music) return;
        if (audioAllowed() && gestureSeen) {
            var p = music.play();
            if (p && p.catch) p.catch(function () {});
        } else {
            music.pause();
        }
        var icon = S.sound ? '#i-sound-on' : '#i-sound-off';
        ['btnSound', 'btnSoundHome'].forEach(function (id) {
            $(id).querySelector('use').setAttribute('href', icon);
        });
    }

    function toggleSound() {
        S.sound = !S.sound;
        save();
        updateMusic();
        sfx('click', 0.6);
    }

    // ---------------- screens ----------------
    function show(id) {
        ['loading', 'home', 'game'].forEach(function (s) { $(s).classList.toggle('active', s === id); });
        if (id === 'game') layoutBoard();
    }
    function overlay(id, on) { $(id).classList.toggle('active', !!on); }
    function anyOverlay() { return $('result').classList.contains('active') || $('tutorial').classList.contains('active'); }

    function applyTexts() {
        var nodes = document.querySelectorAll('[data-t]');
        for (var i = 0; i < nodes.length; i++) nodes[i].textContent = t(nodes[i].getAttribute('data-t'));
        document.documentElement.lang = Object.keys(I18N).filter(function (k) { return I18N[k] === L; })[0] || 'en';
    }

    var toastTimer = 0;
    function toast(msg) {
        var el = $('toast');
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1600);
    }

    // ---------------- home ----------------
    function today() { return P.dayNumber(Date.now()); }

    function renderHome() {
        var d = today();
        $('dailyNum').textContent = '#' + d;
        var solved = S.daily[d];
        $('btnDaily').textContent = solved ? t('replay') : t('playToday');
        $('stStreak').textContent = currentStreak();
        $('stBest').textContent = S.best;
        $('stSolved').textContent = Object.keys(S.daily).length;
        $('practiceLvl').textContent = t('level', { n: S.practiceLevel });
        $('btnPractice').textContent = t('practice') + ' · ' + t('level', { n: S.practiceLevel });

        var wk = $('week');
        wk.innerHTML = '';
        var wd = P.weekdayIndex(d);
        for (var i = 0; i < 7; i++) {
            var dn = d - wd + i;
            var el = document.createElement('div');
            el.className = 'day' + (dn === d ? ' today' : '') + (S.daily[dn] ? ' done' : '');
            el.innerHTML = '<div>' + L.dayNames[i] + '</div><div class="dot">' +
                (S.daily[dn] ? '<svg viewBox="0 0 24 24"><use href="#i-check"/></svg>' : '') +
                '</div><div class="bar"><i style="width:' + Math.round((i + 1) / 7 * 100) + '%"></i></div>';
            wk.appendChild(el);
        }
        tickCountdown();
    }

    function currentStreak() {
        var d = today();
        if (S.lastSolvedDay === d || S.lastSolvedDay === d - 1) return S.streak;
        return 0;
    }

    function tickCountdown() {
        var now = Date.now();
        var next = P.EPOCH_UTC + today() * P.DAY_MS;
        var ms = Math.max(0, next - now);
        var h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000), s = Math.floor(ms % 60000 / 1000);
        var str = h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
        $('countdown').textContent = S.daily[today()] ? t('nextIn', { t: str }) : '';
        if (ms < 1000 && $('home').classList.contains('active')) setTimeout(renderHome, 1200);
    }

    // ---------------- game ----------------
    var G = null; // {mode, num, puzzle, horses:[{id,pos,home}], history, moves, hints, path, busy, won}

    function startGame(mode, num) {
        var puzzle = mode === 'daily' ? P.daily(num) : P.practice(num);
        G = {
            mode: mode, num: num, puzzle: puzzle,
            horses: puzzle.horses.map(function (p, i) { return { id: i, pos: p, home: false }; }),
            history: [], moves: 0, hints: 0, path: [], busy: false, won: false, startedAt: Date.now()
        };
        $('gTitle').textContent = mode === 'daily' ? (t('daily') + ' #' + num) : (t('practice') + ' · ' + t('level', { n: num }));
        $('gPar').textContent = puzzle.par;
        buildBoard();
        updateHud();
        show('game');
        try { if (B) B.platform.sendMessage('level_started', { world: mode, level: num }); } catch (e) { /* ignore */ }
        if (!S.tutorialSeen) openTutorial();
    }

    var cellSize = 40;
    function buildBoard() {
        var board = $('board');
        board.innerHTML = '';
        var pz = G.puzzle;
        var rng = P.mulberry32(P.hashSeed('tufts' + G.mode + G.num));
        for (var k = 0; k < 14; k++) {
            var tf = document.createElement('div');
            tf.className = 'tuft';
            tf.style.left = (rng() * 90) + '%';
            tf.style.top = (rng() * 92) + '%';
            board.appendChild(tf);
        }
        var corral = document.createElement('div');
        corral.className = 'corral';
        corral.dataset.pos = pz.board.corral;
        board.appendChild(corral);
        for (var i = 0; i < 36; i++) {
            if (!pz.board.rocks[i]) continue;
            var r = document.createElement('div');
            r.className = 'rock';
            r.dataset.pos = i;
            board.appendChild(r);
        }
        G.horses.forEach(function (h) {
            var el = document.createElement('div');
            el.className = 'horse';
            el.id = 'horse' + h.id;
            el.style.setProperty('--tc', COATS[h.id % COATS.length]);
            el.innerHTML = '<div class="token" style="--coat:' + COATS[h.id % COATS.length] + '"><svg viewBox="0 0 64 64"><use href="#horse"/></svg></div>';
            board.appendChild(el);
        });
        layoutBoard();
    }

    function layoutBoard() {
        if (!G) return;
        var wrap = $('boardWrap');
        var w = wrap.clientWidth - 30, h = wrap.clientHeight - 30;
        var size = Math.max(150, Math.floor(Math.min(w, h, 620) / 6) * 6);
        cellSize = size / 6;
        var board = $('board');
        board.style.width = size + 'px';
        board.style.height = size + 'px';
        var items = board.querySelectorAll('.rock, .corral');
        for (var i = 0; i < items.length; i++) placeStatic(items[i], +items[i].dataset.pos);
        G.horses.forEach(function (hh) { placeHorse(hh, true); });
    }

    function placeStatic(el, pos) {
        var r = (pos / 6) | 0, c = pos % 6;
        var pad = el.classList.contains('rock') ? cellSize * 0.1 : cellSize * 0.04;
        el.style.left = (c * cellSize + pad) + 'px';
        el.style.top = (r * cellSize + pad) + 'px';
        el.style.width = (cellSize - pad * 2) + 'px';
        el.style.height = (cellSize - pad * 2) + 'px';
    }

    function placeHorse(h, instant) {
        var el = $('horse' + h.id);
        if (!el) return;
        if (instant) el.style.transition = 'none';
        el.style.width = cellSize + 'px';
        el.style.height = cellSize + 'px';
        var r = (h.pos / 6) | 0, c = h.pos % 6;
        el.style.transform = 'translate(' + (c * cellSize) + 'px,' + (r * cellSize) + 'px)';
        el.classList.toggle('home', h.home);
        if (instant) { void el.offsetWidth; el.style.transition = ''; }
    }

    function updateHud() {
        var m = $('gMoves');
        m.textContent = G.moves;
        m.classList.toggle('over', G.moves > G.puzzle.par);
        $('btnUndo').disabled = G.history.length === 0 || G.won;
    }

    function snapshot() { return G.horses.map(function (h) { return { id: h.id, pos: h.pos, home: h.home }; }); }

    function move(dir) {
        if (!G || G.busy || G.won || anyOverlay() || !$('game').classList.contains('active')) return;
        var live = G.horses.filter(function (h) { return !h.home; });
        var res = P.slide(G.puzzle.board, live.map(function (h) { return h.pos; }), dir);
        var moved = res.some(function (r) { return r.steps > 0; });
        if (!moved) {
            var b = $('board');
            b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
            sfx('bump', 0.7);
            return;
        }
        G.history.push({ horses: snapshot(), moves: G.moves, path: G.path.slice() });
        G.moves++;
        G.path.push(dir);
        var anyHome = false, maxSteps = 0;
        live.forEach(function (h, i) {
            h.pos = res[i].to;
            maxSteps = Math.max(maxSteps, res[i].steps);
            var el = $('horse' + h.id);
            el.style.transitionDuration = (0.09 + res[i].steps * 0.045) + 's, .25s';
            placeHorse(h, false);
            if (res[i].home) {
                anyHome = true;
                (function (hh, delay) {
                    setTimeout(function () { hh.home = true; placeHorse(hh, false); }, delay);
                })(h, (0.09 + res[i].steps * 0.045) * 1000);
            }
        });
        sfx('move', 0.7);
        G.busy = true;
        var dur = (0.09 + maxSteps * 0.045) * 1000;
        setTimeout(function () {
            if (anyHome) sfx('corral', 0.8);
            live.forEach(function (h, i) { if (res[i].home) h.home = true; });
            G.busy = false;
            updateHud();
            if (G.horses.every(function (h) { return h.home; })) win();
        }, dur + 40);
        updateHud();
    }

    function undo() {
        if (!G || G.busy || G.won || !G.history.length) return;
        var prev = G.history.pop();
        G.horses = prev.horses;
        G.moves = prev.moves;
        G.path = prev.path;
        G.horses.forEach(function (h) { placeHorse(h, false); });
        sfx('click', 0.6);
        updateHud();
    }

    function restart() {
        if (!G || G.busy) return;
        var hints = G.hints;
        if (!G.won) track('level_restart', { mode: G.mode, level: G.num, moves: G.moves, par: G.puzzle.par });
        startGame(G.mode, G.num);
        G.hints = hints;
        sfx('click', 0.6);
    }

    // ---------------- hint (rewarded when available) ----------------
    var pendingHint = false;
    function hint() {
        if (!G || G.busy || G.won) return;
        sfx('click', 0.6);
        track('hint_requested', { mode: G.mode, level: G.num, moves: G.moves });
        if (B && B.advertisement && B.advertisement.isRewardedSupported) {
            pendingHint = true;
            try { B.advertisement.showRewarded('hint'); } catch (e) { pendingHint = false; giveHint(); }
        } else {
            giveHint();
        }
    }

    function giveHint() {
        if (!G || G.won) return;
        var live = G.horses.filter(function (h) { return !h.home; }).map(function (h) { return h.pos; });
        var sol = P.solve(G.puzzle.board, live, 30);
        if (!sol || !sol.first) { toast(t('hintNone')); return; }
        G.hints++;
        var btn = document.querySelector('.dbtn.' + sol.first);
        btn.classList.remove('hint'); void btn.offsetWidth;
        btn.style.animation = 'pulse .6s ease-in-out 3';
        btn.style.background = '#fff1b8';
        setTimeout(function () { btn.style.animation = ''; btn.style.background = ''; }, 1900);
        var arrows = { up: '↑', down: '↓', left: '←', right: '→' };
        toast(t('hint') + ': ' + arrows[sol.first]);
    }

    // ---------------- win & sharing ----------------
    function starsFor(moves, par) { return moves <= par ? 3 : (moves <= par + 2 ? 2 : 1); }

    function win() {
        G.won = true;
        updateHud();
        sfx('win', 0.9);
        var par = G.puzzle.par;
        var stars = starsFor(G.moves, par);
        try { if (B) B.platform.sendMessage('level_completed', { world: G.mode, level: G.num }); } catch (e) { /* ignore */ }
        track('level_result', { mode: G.mode, level: G.num, moves: G.moves, par: par, stars: stars, hints: G.hints,
            duration_sec: Math.round((Date.now() - G.startedAt) / 1000) });

        if (G.mode === 'daily') {
            if (!S.daily[G.num]) {
                S.daily[G.num] = { moves: G.moves, par: par, stars: stars, hints: G.hints };
                if (S.lastSolvedDay === G.num - 1) S.streak = (S.streak || 0) + 1;
                else if (S.lastSolvedDay !== G.num) S.streak = 1;
                S.lastSolvedDay = G.num;
                S.best = Math.max(S.best || 0, S.streak);
            }
        } else {
            S.practiceLevel = Math.max(S.practiceLevel, G.num + 1);
        }
        save();
        setTimeout(function () { showResult(G.moves, par, stars); }, 450);
    }

    var shareText = '';
    function buildShare(moves, par, stars, hints) {
        var head = G.mode === 'daily' ? ('Steppe Herd Daily #' + G.num) : ('Steppe Herd Daily · ' + t('practice') + ' ' + G.num);
        var starStr = '';
        for (var i = 0; i < 3; i++) starStr += i < stars ? '★' : '☆';
        var grid = '';
        for (var j = 0; j < moves; j++) {
            grid += j < par ? '🟩' : '🟨';
            if ((j + 1) % 10 === 0 && j + 1 < moves) grid += '\n';
        }
        var hintStr = hints ? ' 💡' + hints : '';
        return head + ' ' + starStr + '\n🐎 ' + moves + '/' + par + hintStr + '\n' + grid;
    }

    function renderSharePreview(r) {
        var box = $('rShare');
        box.innerHTML = '';
        var head = document.createElement('div');
        head.className = 'sp-head';
        head.textContent = (G.mode === 'daily' ? ('#' + G.num) : (t('practice') + ' ' + G.num)) + ' · ' + r.moves + '/' + r.par;
        if (r.hints) {
            head.innerHTML += ' <svg viewBox="0 0 24 24" class="sp-ic"><use href="#i-hint"/></svg>' + r.hints;
        }
        box.appendChild(head);
        var grid = document.createElement('div');
        grid.className = 'sp-grid';
        for (var j = 0; j < r.moves; j++) {
            var c = document.createElement('i');
            c.className = j < r.par ? 'ok' : 'over';
            grid.appendChild(c);
        }
        box.appendChild(grid);
    }

    function showResult(moves, par, stars) {
        var rec = G.mode === 'daily' ? S.daily[G.num] : null;
        var shown = rec || { moves: moves, par: par, stars: stars, hints: G.hints };
        var st = $('rStars');
        st.innerHTML = '';
        for (var i = 0; i < 3; i++) {
            st.innerHTML += '<svg viewBox="0 0 24 24" class="' + (i < shown.stars ? 'on' : '') + '"><use href="#i-star"/></svg>';
        }
        $('rLine').textContent = t('moves') + ': ' + moves + ' · ' + t('par') + ': ' + par +
            (rec && rec.moves !== moves ? ' · ' + t('yourResult') + ': ' + rec.moves : '');
        shareText = buildShare(shown.moves, shown.par, shown.stars, shown.hints);
        renderSharePreview(shown);
        $('btnNext').textContent = G.mode === 'daily' ? (t('practice') + ' · ' + t('level', { n: S.practiceLevel })) : t('next');
        $('btnShare').style.display = (B && B.social && B.social.isShareSupported) ? '' : 'none';
        $('btnCopy').querySelector('span').textContent = t('copy');
        overlay('result', true);
    }

    function copyResult() {
        sfx('click', 0.6);
        function ok() { $('btnCopy').querySelector('span').textContent = t('copied'); }
        try {
            if (B && B.clipboard && B.clipboard.isSupported) {
                B.clipboard.write(shareText).then(ok).catch(fallback);
                return;
            }
        } catch (e) { /* fall through */ }
        fallback();
        function fallback() {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(shareText).then(ok).catch(function () {});
            }
        }
    }

    function shareResult() {
        sfx('click', 0.6);
        try { if (B && B.social && B.social.isShareSupported) B.social.share('score'); } catch (e) { /* ignore */ }
    }

    function showInterstitial() {
        try {
            if (B && B.advertisement && B.advertisement.isInterstitialSupported) B.advertisement.showInterstitial('level_completed');
        } catch (e) { /* ignore */ }
    }

    function resultNext() {
        sfx('click', 0.6);
        overlay('result', false);
        showInterstitial();
        startGame('practice', G.mode === 'daily' ? S.practiceLevel : G.num + 1);
    }

    function resultHome() {
        sfx('click', 0.6);
        overlay('result', false);
        showInterstitial();
        goHome();
    }

    function goHome() {
        renderHome();
        show('home');
    }

    // ---------------- tutorial ----------------
    var tutPage = 0;
    function horseToken() { return '<div class="t-horse"><div class="token"><svg viewBox="0 0 64 64"><use href="#horse"/></svg></div></div>'; }
    function openTutorial() { tutPage = 0; renderTutorial(); overlay('tutorial', true); }
    function renderTutorial() {
        var art = $('tutArt');
        art.className = 'tut-art a' + (tutPage + 1);
        if (tutPage === 0) art.innerHTML = horseToken() + '<div class="t-rock" style="left:78%"></div>';
        else if (tutPage === 1) art.innerHTML = horseToken() + '<div class="t-corral" style="left:76%"></div>';
        else art.innerHTML = '<div class="t-moves"><i></i><i></i><i></i><i></i><i></i><i class="y"></i></div>';
        $('tutTitle').textContent = t('tut' + (tutPage + 1) + 't');
        $('tutText').textContent = t('tut' + (tutPage + 1));
        $('tutDots').innerHTML = [0, 1, 2].map(function (i) { return '<i class="' + (i === tutPage ? 'on' : '') + '"></i>'; }).join('');
        $('btnTut').textContent = tutPage < 2 ? t('nextTip') : t('gotIt');
    }
    function tutNext() {
        sfx('click', 0.6);
        var first = !S.tutorialSeen;
        if (first) track('tutorial_step', { step: tutPage + 1 });
        if (tutPage < 2) { tutPage++; renderTutorial(); return; }
        overlay('tutorial', false);
        if (first) { S.tutorialSeen = true; save(); track('tutorial_completed'); }
    }

    // ---------------- input ----------------
    function bindInput() {
        function gesture() {
            if (!gestureSeen) { gestureSeen = true; updateMusic(); }
        }
        document.addEventListener('pointerdown', gesture, true);
        document.addEventListener('keydown', gesture, true);

        document.addEventListener('keydown', function (e) {
            var map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right' };
            var dir = map[e.code];
            if (dir) { e.preventDefault(); move(dir); return; }
            if (e.code === 'KeyZ' || e.code === 'Backspace') { e.preventDefault(); undo(); }
            if (e.code === 'KeyR') restart();
        });

        var sx = 0, sy = 0, tracking = false;
        var gameEl = $('game');
        gameEl.addEventListener('pointerdown', function (e) {
            if (e.target.closest('button')) return;
            tracking = true; sx = e.clientX; sy = e.clientY;
        });
        gameEl.addEventListener('pointerup', function (e) {
            if (!tracking) return;
            tracking = false;
            var dx = e.clientX - sx, dy = e.clientY - sy;
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
            if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 'right' : 'left');
            else move(dy > 0 ? 'down' : 'up');
        });
        gameEl.addEventListener('pointercancel', function () { tracking = false; });

        var dbtns = document.querySelectorAll('.dbtn');
        for (var i = 0; i < dbtns.length; i++) {
            dbtns[i].addEventListener('click', function () { move(this.getAttribute('data-dir')); });
        }
        $('btnUndo').addEventListener('click', undo);
        $('btnRestart').addEventListener('click', restart);
        $('btnHint').addEventListener('click', hint);
        $('btnHelp').addEventListener('click', function () { sfx('click', 0.6); openTutorial(); });
        $('btnHelpHome').addEventListener('click', function () { sfx('click', 0.6); openTutorial(); });
        $('btnBack').addEventListener('click', function () {
            sfx('click', 0.6);
            if (G && !G.won) {
                track('level_quit', { mode: G.mode, level: G.num, moves: G.moves, par: G.puzzle.par,
                    duration_sec: Math.round((Date.now() - G.startedAt) / 1000) });
            }
            goHome();
        });
        $('btnSound').addEventListener('click', toggleSound);
        $('btnSoundHome').addEventListener('click', toggleSound);
        $('btnDaily').addEventListener('click', function () {
            sfx('click', 0.6);
            var d = today();
            startGame('daily', d);
            if (S.daily[d]) {
                var rec = S.daily[d];
                G.won = true;
                showResult(rec.moves, rec.par, rec.stars);
                $('rLine').textContent = t('alreadySolved');
            }
        });
        $('btnPractice').addEventListener('click', function () { sfx('click', 0.6); startGame('practice', S.practiceLevel); });
        $('btnCopy').addEventListener('click', copyResult);
        $('btnShare').addEventListener('click', shareResult);
        $('btnNext').addEventListener('click', resultNext);
        $('btnResultHome').addEventListener('click', resultHome);
        $('btnTut').addEventListener('click', tutNext);

        document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        document.addEventListener('visibilitychange', function () { mute.hidden = document.hidden; updateMusic(); });
        window.addEventListener('resize', layoutBoard);
        setInterval(function () { if ($('home').classList.contains('active')) tickCountdown(); }, 1000);
    }

    function bindBridgeEvents() {
        if (!B) return;
        try {
            mute.platform = B.platform.isAudioEnabled === false;
            B.platform.on(B.EVENT_NAME.AUDIO_STATE_CHANGED, function (isEnabled) { mute.platform = !isEnabled; updateMusic(); });
            B.platform.on(B.EVENT_NAME.PAUSE_STATE_CHANGED, function (isPaused) { mute.paused = !!isPaused; updateMusic(); });
        } catch (e) { /* ignore */ }
        try {
            mute.ad = B.advertisement.interstitialState === 'opened';
            B.advertisement.on(B.EVENT_NAME.INTERSTITIAL_STATE_CHANGED, function (state) {
                mute.ad = state === 'opened';
                updateMusic();
            });
            B.advertisement.on(B.EVENT_NAME.REWARDED_STATE_CHANGED, function (state) {
                if (state === 'opened') { mute.ad = true; updateMusic(); }
                if (state === 'rewarded' && pendingHint) { pendingHint = false; giveHint(); }
                if (state === 'closed' || state === 'failed') {
                    mute.ad = false; updateMusic();
                    if (state === 'failed') pendingHint = false;
                }
            });
        } catch (e) { /* ignore */ }
    }

    function pickLanguage() {
        var lang = 'en';
        try { if (B && B.platform && B.platform.language) lang = String(B.platform.language).toLowerCase().slice(0, 2); } catch (e) { /* ignore */ }
        L = I18N[lang] || I18N.en;
    }

    function progress(p) {
        $('loadFill').style.width = Math.round(p * 100) + '%';
        try { if (B) B.setGameLoadingProgress(Math.round(p * 100)); } catch (e) { /* ignore */ }
    }

    // ---------------- boot ----------------
    function boot() {
        var init = B ? B.initialize().catch(function () {}) : Promise.resolve();
        init.then(function () {
            pickLanguage();
            applyTexts();
            bindBridgeEvents();
            progress(0.1);
            return load();
        }).then(function () {
            progress(0.2);
            return loadAudio(function (p) { progress(0.2 + p * 0.7); });
        }).then(function () {
            // Warm up today's puzzle so the first tap is instant.
            P.daily(today());
            progress(1);
            bindInput();
            updateMusic();
            renderHome();
            // A brand-new player starts playing at once on the gentlest puzzle (1 horse, par 2)
            // instead of landing on the menu; returning players get the home screen as before.
            var firstVisit = !S.tutorialSeen && S.practiceLevel === 1 && Object.keys(S.daily).length === 0;
            try { if (B) B.platform.sendMessage('game_ready'); } catch (e) { /* ignore */ }
            track('first_screen', { screen: firstVisit ? 'level' : 'home' });
            if (firstVisit) startGame('practice', 1);
            else show('home');
            requestAnimationFrame(perfLoop);
        });
    }

    boot();
})();
