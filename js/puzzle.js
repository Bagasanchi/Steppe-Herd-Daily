/* Steppe Herd Daily - puzzle core: seeded RNG, slide rules, solver, generator. */
(function (root) {
    'use strict';

    var N = 6;
    var CELLS = N * N;
    var DIRS = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] };
    var DIR_LIST = ['up', 'right', 'down', 'left'];

    function mulberry32(a) {
        return function () {
            a |= 0;
            a = (a + 0x6D2B79F5) | 0;
            var t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function hashSeed(str) {
        var h = 2166136261 >>> 0;
        for (var i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }

    /*
     * Tilt the field. Every horse slides in `dir` until it hits the fence (edge),
     * a rock or another horse. A horse that runs into the corral is home and leaves the field.
     * Returns one entry per horse: {from, to, home, steps}.
     */
    function slide(board, horses, dir) {
        var d = DIRS[dir];
        var dr = d[0], dc = d[1];
        var order = horses.map(function (_, i) { return i; });
        order.sort(function (a, b) {
            var pa = horses[a], pb = horses[b];
            var ka = ((pa / N) | 0) * dr + (pa % N) * dc;
            var kb = ((pb / N) | 0) * dr + (pb % N) * dc;
            return kb - ka;
        });
        var occ = new Array(CELLS);
        for (var k = 0; k < horses.length; k++) occ[horses[k]] = true;
        var result = new Array(horses.length);
        for (var o = 0; o < order.length; o++) {
            var i = order[o];
            var p = horses[i];
            occ[p] = false;
            var r = (p / N) | 0, c = p % N, steps = 0, home = false;
            for (;;) {
                var nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= N || nc < 0 || nc >= N) break;
                var np = nr * N + nc;
                if (board.rocks[np] || occ[np]) break;
                r = nr; c = nc; steps++;
                if (np === board.corral) { home = true; break; }
            }
            var to = r * N + c;
            result[i] = { from: p, to: to, home: home, steps: steps };
            if (!home) occ[to] = true;
        }
        return result;
    }

    function applyMoves(moves) {
        var next = [];
        for (var i = 0; i < moves.length; i++) if (!moves[i].home) next.push(moves[i].to);
        return next;
    }

    function keyOf(horses) {
        var s = horses.slice().sort(function (a, b) { return a - b; });
        var k = 0;
        for (var i = 0; i < s.length; i++) k = k * 37 + (s[i] + 1);
        return k;
    }

    /* Breadth-first search. Returns {par, first} (first = first move of a shortest solution) or null. */
    function solve(board, horses, maxDepth) {
        if (horses.length === 0) return { par: 0, first: null };
        maxDepth = maxDepth || 40;
        var seen = new Map();
        seen.set(keyOf(horses), true);
        var frontier = [{ h: horses, first: null }];
        for (var depth = 1; depth <= maxDepth && frontier.length; depth++) {
            var next = [];
            for (var f = 0; f < frontier.length; f++) {
                var node = frontier[f];
                for (var d = 0; d < 4; d++) {
                    var dir = DIR_LIST[d];
                    var moves = slide(board, node.h, dir);
                    var moved = false;
                    for (var m = 0; m < moves.length; m++) if (moves[m].steps > 0) { moved = true; break; }
                    if (!moved) continue;
                    var nh = applyMoves(moves);
                    var first = node.first || dir;
                    if (nh.length === 0) return { par: depth, first: first };
                    var key = keyOf(nh);
                    if (seen.has(key)) continue;
                    seen.set(key, true);
                    next.push({ h: nh, first: first });
                }
            }
            frontier = next;
        }
        return null;
    }

    function randInt(rng, n) { return Math.floor(rng() * n); }

    /*
     * Build a solvable field from a seed. opts: {horses, rocksMin, rocksMax, parMin, parMax}.
     * Always returns a puzzle: if none lands in the par window, the closest solvable one is used.
     */
    function generate(seed, opts) {
        var rng = mulberry32(seed);
        var best = null, bestScore = Infinity;
        for (var attempt = 0; attempt < 600; attempt++) {
            var rocks = new Array(CELLS);
            for (var z = 0; z < CELLS; z++) rocks[z] = false;
            var corral = randInt(rng, CELLS);
            var nRocks = opts.rocksMin + randInt(rng, opts.rocksMax - opts.rocksMin + 1);
            var placed = 0;
            while (placed < nRocks) {
                var rp = randInt(rng, CELLS);
                if (rp !== corral && !rocks[rp]) { rocks[rp] = true; placed++; }
            }
            var horses = [];
            while (horses.length < opts.horses) {
                var hp = randInt(rng, CELLS);
                if (hp !== corral && !rocks[hp] && horses.indexOf(hp) < 0) horses.push(hp);
            }
            var board = { rocks: rocks, corral: corral };
            var sol = solve(board, horses, opts.parMax);
            if (!sol) continue;
            if (sol.par >= opts.parMin && sol.par <= opts.parMax) {
                return { board: board, horses: horses, par: sol.par };
            }
            var score = opts.parMin - sol.par;
            if (score < bestScore) { bestScore = score; best = { board: board, horses: horses, par: sol.par }; }
        }
        if (best) return best;
        // Fallback that is always solvable.
        var fr = new Array(CELLS);
        for (var y = 0; y < CELLS; y++) fr[y] = false;
        fr[8] = fr[22] = fr[27] = true;
        var fb = { rocks: fr, corral: 14 };
        var fh = [0, 35, 5];
        var fs = solve(fb, fh, 40);
        return { board: fb, horses: fh, par: fs ? fs.par : 6 };
    }

    /* Day index 0 = Monday ... 6 = Sunday. Difficulty climbs through the week. */
    var DAILY_TIERS = [
        { horses: 2, rocksMin: 5, rocksMax: 8, parMin: 4, parMax: 5 },
        { horses: 3, rocksMin: 5, rocksMax: 8, parMin: 5, parMax: 6 },
        { horses: 3, rocksMin: 5, rocksMax: 9, parMin: 6, parMax: 7 },
        { horses: 3, rocksMin: 6, rocksMax: 9, parMin: 7, parMax: 8 },
        { horses: 3, rocksMin: 6, rocksMax: 10, parMin: 8, parMax: 9 },
        { horses: 4, rocksMin: 6, rocksMax: 10, parMin: 8, parMax: 10 },
        { horses: 4, rocksMin: 6, rocksMax: 10, parMin: 9, parMax: 12 }
    ];

    var EPOCH_UTC = Date.UTC(2026, 11, 1); // puzzle #1 = 1 December 2026 (UTC)
    var DAY_MS = 86400000;

    function dayNumber(nowMs) { return Math.floor((nowMs - EPOCH_UTC) / DAY_MS) + 1; }
    function weekdayIndex(dayNum) {
        var dow = new Date(EPOCH_UTC + (dayNum - 1) * DAY_MS).getUTCDay(); // 0 Sun..6 Sat
        return (dow + 6) % 7; // 0 Mon..6 Sun
    }

    function daily(dayNum) {
        var tier = DAILY_TIERS[weekdayIndex(dayNum)];
        var p = generate(hashSeed('steppe-daily-' + dayNum), tier);
        p.tier = weekdayIndex(dayNum);
        return p;
    }

    function practiceOpts(level) {
        if (level <= 1) return { horses: 1, rocksMin: 3, rocksMax: 5, parMin: 2, parMax: 2 };
        if (level <= 3) return { horses: 2, rocksMin: 3, rocksMax: 6, parMin: 2, parMax: 3 };
        if (level <= 6) return { horses: 2, rocksMin: 4, rocksMax: 7, parMin: 3, parMax: 5 };
        if (level <= 10) return { horses: 3, rocksMin: 5, rocksMax: 8, parMin: 4, parMax: 6 };
        if (level <= 16) return { horses: 3, rocksMin: 5, rocksMax: 9, parMin: 6, parMax: 8 };
        if (level <= 24) return { horses: 3, rocksMin: 6, rocksMax: 10, parMin: 7, parMax: 9 };
        if (level <= 35) return { horses: 4, rocksMin: 6, rocksMax: 10, parMin: 8, parMax: 10 };
        return { horses: 4, rocksMin: 6, rocksMax: 10, parMin: 9, parMax: 12 };
    }

    function practice(level) {
        return generate(hashSeed('steppe-practice-' + level), practiceOpts(level));
    }

    var api = {
        N: N, DIRS: DIRS, DIR_LIST: DIR_LIST, EPOCH_UTC: EPOCH_UTC, DAY_MS: DAY_MS,
        mulberry32: mulberry32, hashSeed: hashSeed, slide: slide, applyMoves: applyMoves,
        solve: solve, generate: generate, daily: daily, practice: practice,
        dayNumber: dayNumber, weekdayIndex: weekdayIndex
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.SteppePuzzle = api;
})(this);
