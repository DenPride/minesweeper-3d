// ============================================================
// Minesweeper 3D — shared leaderboard proxy (Cloudflare Worker)
// ------------------------------------------------------------
// Required secret (Settings → Variables and Secrets):
//   GH_TOKEN = fine-grained GitHub PAT with
//              Contents: Read and write on DenPride/miner_br
// Endpoints:
//   GET  /            → current leaderboard.json (public read)
//   POST /submit      → { size: "6", entry: { n, t, d } }
// ============================================================

const REPO = 'DenPride/miner_br';
const FILE = 'leaderboard.json';
const BRANCH = 'main';
const API = 'https://api.github.com/repos/' + REPO + '/contents/' + FILE;
const RAW = 'https://raw.githubusercontent.com/' + REPO + '/' + BRANCH + '/' + FILE;
const MAX_PER_SIZE = 25;
const SIZES = new Set(['4', '5', '6', '7', '8', '9', '10']);

function cors(res) {
    const h = new Headers(res.headers);
    h.set('Access-Control-Allow-Origin', '*');
    h.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    h.set('Access-Control-Allow-Headers', 'Content-Type');
    return new Response(res.body, { status: res.status, headers: h });
}

function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
}

export default {
    async fetch(request, env) {
        if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
        const url = new URL(request.url);

        // Public read of the leaderboard
        if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/leaderboard')) {
            try {
                const r = await fetch(RAW + '?cb=' + Date.now());
                return cors(new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } }));
            } catch (e) {
                return cors(Response.json({ error: 'read failed' }, { status: 502 }));
            }
        }

        // Record submission (validated, merged, written via GitHub API)
        if (request.method === 'POST' && url.pathname === '/submit') {
            let rec;
            try { rec = await request.json(); } catch (e) { return cors(Response.json({ ok: false, error: 'bad json' }, { status: 400 })); }

            const size = String(rec.size || '');
            const entry = rec.entry || {};
            const n = String(entry.n || '').trim().slice(0, 24);
            const t = Number(entry.t);
            const d = Number(entry.d) || Date.now();

            if (!SIZES.has(size)) return cors(Response.json({ ok: false, error: 'bad size' }, { status: 400 }));
            if (!n) return cors(Response.json({ ok: false, error: 'bad nick' }, { status: 400 }));
            if (!Number.isFinite(t) || t < 1 || t > 1e9) return cors(Response.json({ ok: false, error: 'bad time' }, { status: 400 }));

            const headers = {
                'Authorization': 'Bearer ' + env.GH_TOKEN,
                'User-Agent': 'minesweeper3d-leaderboard',
                'Accept': 'application/vnd.github+json',
                'Content-Type': 'application/json'
            };

            let sha = null, data = {};
            const g = await fetch(API + '?ref=' + BRANCH, { headers });
            if (g.ok) {
                const j = await g.json();
                sha = j.sha;
                try { data = JSON.parse(atob((j.content || '').replace(/\s+/g, ''))) || {}; } catch (e) { data = {}; }
            } else if (g.status !== 404) {
                return cors(Response.json({ ok: false, error: 'github get ' + g.status }, { status: 502 }));
            }

            const list = Array.isArray(data[size]) ? data[size] : [];
            if (!list.some(r => r && r.n === n && r.t === t && r.d === d)) {
                list.push({ n, t, d });
                data[size] = list.sort((a, b) => a.t - b.t).slice(0, MAX_PER_SIZE);
            }

            const body = { message: 'leaderboard: record via worker', branch: BRANCH, content: b64encode(JSON.stringify(data)) };
            if (sha) body.sha = sha;
            const p = await fetch(API, { method: 'PUT', headers, body: JSON.stringify(body) });
            if (!p.ok) return cors(Response.json({ ok: false, error: 'github put ' + p.status }, { status: 502 }));
            return cors(Response.json({ ok: true }));
        }

        return cors(new Response('not found', { status: 404 }));
    }
};
