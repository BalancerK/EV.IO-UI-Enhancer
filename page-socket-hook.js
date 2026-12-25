// page-socket-hook.js — runs in the PAGE's MAIN world (see manifest.json's "world":"MAIN"),
// injected by content.js via a <script src="..."> tag. This is the only file in this extension
// that actually touches window.WebSocket, because overriding it from content.js's own isolated
// world would have no effect on the real page/game code at all — they're separate `window`
// objects. See content.js's own comment block for the full three-hop relay this is one end of.
//
// This file has NO access to chrome.runtime.* (main-world scripts don't get extension APIs), so
// it only ever talks to content.js via window.postMessage — never directly to background.js.
(function () {
    'use strict';

    if (window.__EVIO_EXT_PAGE_HOOK__) return;
    window.__EVIO_EXT_PAGE_HOOK__ = true;

    const HOOK_MSG_SOURCE = 'evio-ext-page-hook';
    const RELAY_MSG_SOURCE = 'evio-ext-isolated-relay';

    // Read synchronously, right now, at this file's own startup — same pattern the userscript
    // already uses (?evioCustom=... in readCustomConfig), and for the same reason: a URL param
    // is already part of the page's own address before a single byte of this script (or the
    // real game bundle) has loaded, so there is no "did the message arrive in time" race to
    // have in the first place, unlike the postMessage-based flag this replaced.
    //
    // Only the PRESENCE of the param matters for now, not matching its value against a specific
    // lobby code — this slice only ever routes to the host's OWN local simulation (via the
    // chrome.runtime Port relay below), regardless of which lobby code is in the URL. Joining a
    // DIFFERENT player's lobby (real netlib peer connection, not this same-browser relay) is a
    // separate, not-yet-built feature; the lobby code is already threaded through here so that
    // feature has it available when it exists, without another round of URL-scheme plumbing.
    const hostingActive = new URLSearchParams(window.location.search).has('evioCustom');
    const targetLobbyCode = new URLSearchParams(window.location.search).get('evioCustom');
    let activeSocket = null; // the one LocalSimSocket currently relayed, if any

    // ── Compatibility guard ───────────────────────────────────────────────────────────────────
    // Everything this file does to the game (the bundle patches, custom-lobby socket routing, the
    // game file cache, early account requests, test maps) was written against one ev.io build.
    // When ev.io ships another, a patch can land in changed code or the protocol can change, and
    // the game must not crash because of us. So every hook stays switched off ('pending') until
    // the game bundle has been checked (see checkBundle below), and switches on only for a build
    // listed here whose patch anchors all match exactly once. Anything else is SAFE MODE: the
    // original bundle loads untouched from ev.io, every hook passes straight through, and the
    // extension's page shows why (content.js). Updating the extension for a new build = re-match
    // the patches, then add the build here.
    const SUPPORTED_BUILDS = ['1-7-1'];
    // For trying a new build before release: localStorage evioExtAllowBuilds = '1-7-2' (comma list).
    // The patch anchors are still checked.
    const extraAllowedBuilds = () => {
        try { return String(window.localStorage.getItem('evioExtAllowBuilds') || '').split(',').map((b) => b.trim()).filter(Boolean); }
        catch (e) { return []; }
    };
    // Set when content.js injected this file; empty when it runs as a MAIN-world content script
    // (the patch-set hash in the fingerprint covers updated patches either way).
    const EXT_VERSION = (document.currentScript && document.currentScript.dataset && document.currentScript.dataset.extVersion) || '';
    let compatState = 'pending';   // 'pending' -> 'ok' (patched) or 'safe' (stock game)
    const hooksActive = () => compatState === 'ok';
    window.__EVIO_EXT_COMPAT__ = { state: compatState };
    function setCompat(state, info) {
        compatState = state;
        window.__EVIO_EXT_COMPAT__ = { state, build: info && info.build, reasons: (info && info.reasons) || [] };
        if (state === 'safe') {
            console.warn('%c[evio-ext] SAFE MODE: the game runs unmodified; custom lobbies are off. Why: ' + ((info && info.reasons) || []).join(' | '),
                'background:#ff9800;color:#000;font-weight:bold;padding:2px 6px;border-radius:3px');
        }
        try {
            window.postMessage({ source: HOOK_MSG_SOURCE, type: 'compat', state, build: (info && info.build) || null, reasons: (info && info.reasons) || [] }, window.location.origin);
        } catch (e) { /* ignore */ }
    }

    function isEvioSocialSocket(url) {
        return typeof url === 'string' && url.indexOf('social.ev.io') !== -1;
    }
    function isEvioGameSocket(url) {
        if (typeof url !== 'string') return false;
        if (isEvioSocialSocket(url)) return false;
        // ev.io's game-socket host has moved at least once: the old rivet.game-hosted "evio-*"
        // subdomains, and the current (1-7-1) production host, sslip.io-based "ev-game-*"
        // subdomains (confirmed live region hosts: ev-game-na/-eu/-asia.<ip>.sslip.io — see
        // zd.SHARED_CONFIG.matchmakerRegions in the live bundle). Matching only the old pattern
        // here silently broke custom-lobby routing entirely once the real client moved off
        // rivet.game, since RoutedWebSocket below never recognized the new URL as a game socket.
        return /wss?:\/\/evio-[^/]+\.rivet\.game\/?/i.test(url)
            || /wss?:\/\/ev-game-[^/]+\.sslip\.io\/?/i.test(url)
            || /wss?:\/\/evio-[^/]+/i.test(url);
    }

    // ── Identity/loadout/skin bridge ──────────────────────────────────────────────────────────
    // Ported from "ev.io - Custom Server Socket.user.js"'s own identity-capture block: the bare
    // join payload the client itself sends only carries uid/token/mmLobbyId/buildIdentifier (see
    // evidence/client/PHASE1_CONNECTION_FLOW.md) — no NAME, no loadout, no skin. The real client
    // fetches those from its own account/skins endpoints for its OWN UI; we just read the same
    // responses as they fly by (via a fetch() override, since this is a GET the page already
    // makes for itself) and bridge them into the join payload the fake socket sends, the same way
    // the userscript does. Namespaced as __EVIO_EXT_* throughout so it can never collide with an
    // actual userscript doing the same thing on the same page.
    window.__EVIO_EXT_SKINS__ = null; // nid (string) -> skin catalogue entry, from /all-skins
    window.__EVIO_EXT_PROFILE__ = null;

    // Pushes a loadout/skin/clan CHANGE to the already-joined session via '#EVL#' — needed
    // because the clan insignia specifically only ever resolves AFTER the join already went out
    // (fetchClanData is a network round-trip; the join can't wait on it), so without this the
    // clan logo would never show up at all except by luck. _lastLoadoutKey's "skip the first
    // capture" rule exists because that snapshot is already covered by the join payload itself —
    // only a CHANGE after that point needs pushing live. Ported from the userscript's identical
    // maybePushLoadoutUpdate/_lastLoadoutKey.
    let _lastLoadoutKey = null;
    function maybePushLoadoutUpdate(prof) {
        try {
            const key = JSON.stringify([prof.abilityLoadoutId, prof.abilitySeed, prof.skinUrl,
                prof.weaponSkins, prof.thumbUrl, prof.skinRarity, prof.clanImgUrl, prof.clanLink]);
            if (key === _lastLoadoutKey) return;
            const firstCapture = _lastLoadoutKey === null;
            _lastLoadoutKey = key;
            if (firstCapture) return;
            if (!activeSocket || activeSocket.readyState !== 1) return;
            activeSocket.send('#EVL#' + JSON.stringify({
                abilityLoadoutId: prof.abilityLoadoutId,
                abilitySeed: prof.abilitySeed,
                skinUrl: prof.skinUrl,
                weaponSkins: prof.weaponSkins,
                thumbUrl: prof.thumbUrl,
                skinRarity: prof.skinRarity,
                clanImgUrl: prof.clanImgUrl,
                clanLink: prof.clanLink,
            }));
            console.log(`%c[evio-ext] pushed LIVE loadout update -> server (weapon=${prof.abilityLoadoutId})`, 'color:#00bcd4;font-weight:bold');
        } catch (e) { /* ignore */ }
    }

    // Clan insignia bridging — ported from the userscript's scanForClan/fetchClanData/
    // extractClanForUid. Two sources, cheapest first: (1) scan the account JSON we already have
    // in hand for an embedded clan hint (no extra fetch), (2) fall back to a /clans-all3 fetch and
    // a generic object walk for an entry whose membership list contains our uid/name. Manual
    // override keys (evioClanImg/evioClanLink) are the SAME localStorage keys the userscript
    // reads — intentionally shared, not namespaced, since this is a user-facing manual override
    // either tool should honor if the player already set one.
    const _clan = { img: null, link: null };
    function clanOverrideLoaded() {
        try {
            const i = localStorage.getItem('evioClanImg'), l = localStorage.getItem('evioClanLink');
            if (i) _clan.img = i;
            if (l) _clan.link = l;
        } catch (e) { /* ignore */ }
        return !!(_clan.img && _clan.link);
    }
    function scanForClan(node, depth) {
        if (!node || depth > 6 || (_clan.img && _clan.link)) return;
        if (typeof node === 'string') {
            if (!_clan.img && node.indexOf('/insignias/') !== -1) {
                _clan.img = /^https?:/i.test(node) ? node : ('https://ev.io/' + node.replace(/^\/*/, '/'));
            } else if (!_clan.link) {
                const m = /^\/?group\/(\d+)$/.exec(node);
                if (m) _clan.link = '/group/' + m[1];
            }
            return;
        }
        if (typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach((v) => scanForClan(v, depth + 1)); return; }
        for (const k in node) {
            if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
            if (!_clan.link && /^(gid|group_?id|clan_?id)$/i.test(k)) {
                const v = node[k];
                if (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) _clan.link = '/group/' + v;
            }
            scanForClan(node[k], depth + 1);
        }
    }
    function extractClanForUid(data, uid, username) {
        const uidStr = String(uid), nameStr = String(username || '').toLowerCase();
        let best = null;
        (function walk(n, depth) {
            if (!n || depth > 8 || typeof n !== 'object' || best) return;
            if (Array.isArray(n)) { for (const v of n) { if (best) break; walk(v, depth + 1); } return; }
            let insignia = null, link = null, cid = null;
            const ids = {}, names = [];
            for (const k in n) {
                if (!Object.prototype.hasOwnProperty.call(n, k)) continue;
                const v = n[k];
                if (typeof v === 'string' && v.indexOf('/insignias/') !== -1) insignia = v;
                else if (typeof v === 'string' && /homepage|clan_?url|link|path/i.test(k)) link = v;
                if (/^(cid|gid|id|group_?id|clan_?id|nid)$/i.test(k)) cid = String(v);
                if (!/^(deployed|members?|players?|uids?|users?|roster)$/i.test(k)) continue;
                const flat = (typeof v === 'string') ? v : (typeof v === 'number' ? String(v) : (Array.isArray(v) ? v.join(',') : null));
                if (!flat) continue;
                const t = flat.match(/[0-9]+/g);
                if (t) t.forEach((n2) => { ids[n2] = 1; });
                flat.toLowerCase().split(/\s*,\s*/).forEach((nm) => { if (nm) names.push(nm); });
            }
            if (insignia && (ids[uidStr] || (nameStr && names.indexOf(nameStr) !== -1))) {
                best = { insignia, link, gid: cid, node: n };
                return;
            }
            for (const k2 in n) { if (Object.prototype.hasOwnProperty.call(n, k2)) walk(n[k2], depth + 1); }
        })(data, 0);
        return best;
    }
    function fetchClanData(prof) {
        if (!prof || prof.isGuest) return;
        if (_clan.img && _clan.link) return;
        try {
            _nativeFetch('https://ev.io/clans-all3', { credentials: 'include' })
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => {
                    if (!data) return;
                    window.__EVIO_EXT_CLANS_RAW__ = data;
                    const hit = extractClanForUid(data, prof.uid, prof.name);
                    if (!hit) return;
                    if (!_clan.img) {
                        _clan.img = /^https?:/i.test(hit.insignia) ? hit.insignia : ('https://ev.io/' + String(hit.insignia).replace(/^\/*/, '/'));
                    }
                    if (!_clan.link) {
                        if (hit.link) _clan.link = (hit.link.charAt(0) === '/' || /^https?:/i.test(hit.link)) ? hit.link : ('/' + hit.link);
                        else if (hit.gid) _clan.link = '/group/' + hit.gid;
                    }
                    prof.clanImgUrl = _clan.img;
                    prof.clanLink = _clan.link;
                    console.log(`%c[evio-ext] clan resolved from clans-all3: img=${_clan.img} link=${_clan.link}`, 'color:#00bcd4;font-weight:bold');
                    maybePushLoadoutUpdate(prof);
                })
                .catch((e) => console.log('[evio-ext] clans-all3 fetch failed:', e && e.message));
        } catch (e) { /* ignore */ }
    }

    function resolveSkinUrl(skinNid) {
        const skins = window.__EVIO_EXT_SKINS__;
        if (skinNid == null || !skins) return null;
        const e = skins[String(skinNid)];
        return (e && e.field_skin) ? ('https://ev.io' + e.field_skin) : null;
    }
    function resolveThumbUrl(skinNid) {
        const skins = window.__EVIO_EXT_SKINS__;
        if (skinNid == null || !skins) return null;
        const e = skins[String(skinNid)];
        return (e && e.field_profile_thumb) ? ('https://ev.io/' + e.field_profile_thumb) : null;
    }
    function resolveSkinRarity(skinNid) {
        const skins = window.__EVIO_EXT_SKINS__;
        if (skinNid == null || !skins) return null;
        const e = skins[String(skinNid)];
        return (e && (e.field_tier || e.field_rarity)) || null;
    }
    function resolveWeaponSkinUrl(skinNid) {
        const skins = window.__EVIO_EXT_SKINS__;
        if (skinNid == null || !skins) return null;
        const e = skins[String(skinNid)];
        return (e && e.field_model) ? ('https://ev.io/' + e.field_model) : null;
    }
    // These `prop` values are sent all the way through to the real client as the AdditionalUserInfo
    // field name for that weapon's skin (see local_ws_server.js's buildPropRoster, which forwards
    // this object's keys verbatim as the wire `field`) — they're NOT just an internal convention
    // between this file and our server, so they have to track the client's own current field
    // names. Re-matched against ev.io 1-7-1's now-readable getNewAdditionalUserInfo() defaults,
    // which list exactly these 6 weapon-skin fields in this same order (the old Q-identifiers
    // below no longer exist in the 1-7-1 bundle at all — this whole mechanism was renamed from
    // the old obfuscated getPlayerProps/PlayerPropKey system to this one).
    const WEAPON_SKIN_MAP = [
        { acct: 'field_auto_rifle_skin',  prop: 'autoRifleSkinUrl' },  // was Qcdgi7s
        { acct: 'field_hand_cannon_skin', prop: 'handCannonSkinUrl' }, // was Qy8jpjd
        { acct: 'field_laser_rifle_skin', prop: 'laserRifleSkinUrl' }, // was Qclpb4q
        { acct: 'field_burst_rifle_skin', prop: 'burstRifleSkinUrl' }, // was Qb9vw3f
        { acct: 'field_sweeper_skin',     prop: 'sweeperSkinUrl' },    // was Ql3d4qw
        { acct: 'field_sword_skin',       prop: 'swordSkinUrl' },      // was Q53m0bo
    ];
    function resolveWeaponSkins(acc) {
        const out = {};
        WEAPON_SKIN_MAP.forEach((m) => {
            const fld = acc[m.acct];
            let nid = fld && fld[0] && fld[0].target_id;
            nid = (nid === undefined || nid === null) ? null : parseInt(nid, 10);
            if (!nid) return;
            const url = resolveWeaponSkinUrl(nid);
            if (url) out[m.prop] = url;
        });
        return out;
    }

    function looksLikeAccount(o) {
        return !!(o && o.uid && o.uid[0] && o.uid[0].value !== undefined && o.uid[0].value !== null);
    }
    function extractAccount(data) {
        if (looksLikeAccount(data)) return data;
        if (data && looksLikeAccount(data.account)) return data.account;
        if (Array.isArray(data)) {
            let guest = null;
            for (const d of data) {
                const a = looksLikeAccount(d) ? d : (d && d.account);
                if (!looksLikeAccount(a)) continue;
                if (a.uid[0].value === 17) guest = a; else return a;
            }
            return guest;
        }
        return null;
    }
    // Local loadout override — mirrors the userscript's own fallback for when the account API
    // hasn't caught up with a just-changed loadout yet (ev.io's own settings cache key).
    function readLocalLoadout() {
        try {
            const raw = localStorage.getItem('ev_settings_k');
            if (!raw) return null;
            const s = JSON.parse(raw);
            if (!s || typeof s !== 'object') return null;
            let build = s.abilityBuild;
            if (typeof build === 'string') { try { build = JSON.parse(build); } catch (e) { build = null; } }
            const pw = parseInt(s.primaryWeaponId, 10);
            return {
                primaryWeaponId: Number.isFinite(pw) ? pw : NaN,
                abilityBuild: Array.isArray(build) ? build : null,
            };
        } catch (e) { return null; }
    }

    function captureAccount(data) {
        const acc = extractAccount(data);
        if (!acc) return;
        const loadoutRaw = (acc.field_abilities_loadout && acc.field_abilities_loadout[0] && acc.field_abilities_loadout[0].value) || null;
        let abilitySeed = null;
        if (loadoutRaw) { try { abilitySeed = JSON.parse(loadoutRaw); } catch (e) { /* ignore */ } }
        let primaryWeapon = acc.field_primary_weapon && acc.field_primary_weapon[0] && acc.field_primary_weapon[0].value;
        primaryWeapon = (primaryWeapon === undefined || primaryWeapon === null) ? NaN : parseInt(primaryWeapon, 10);

        const localCfg = readLocalLoadout();
        if (!Number.isFinite(primaryWeapon) && localCfg && Number.isFinite(localCfg.primaryWeaponId)) {
            primaryWeapon = localCfg.primaryWeaponId;
        }
        if ((!Array.isArray(abilitySeed) || !abilitySeed.length) && localCfg && Array.isArray(localCfg.abilityBuild)) {
            abilitySeed = localCfg.abilityBuild;
        }
        const prof = {
            uid: acc.uid[0].value,
            name: (acc.name && acc.name[0] && acc.name[0].value) || 'Guest',
            isGuest: acc.uid[0].value === 17,
            abilityLoadoutId: Number.isFinite(primaryWeapon) ? primaryWeapon : null,
            skinTargetId: (acc.field_eq_skin && acc.field_eq_skin[0] && acc.field_eq_skin[0].target_id) || null,
            abilitySeed: Array.isArray(abilitySeed) ? abilitySeed : null,
        };
        prof.skinUrl = resolveSkinUrl(prof.skinTargetId);
        prof.thumbUrl = resolveThumbUrl(prof.skinTargetId);
        prof.skinRarity = resolveSkinRarity(prof.skinTargetId);
        clanOverrideLoaded();
        scanForClan(acc, 0);
        prof.clanImgUrl = _clan.img;
        prof.clanLink = _clan.link;
        fetchClanData(prof); // async — fills in prof.clanImgUrl/clanLink later if scanForClan found nothing
        prof.weaponSkins = resolveWeaponSkins(acc);
        window.__EVIO_EXT_AUTH__ = acc;
        window.__EVIO_EXT_PROFILE__ = prof;
        console.log(`%c[evio-ext] identity captured: uid=${prof.uid} name=${JSON.stringify(prof.name)}`
            + `${prof.isGuest ? ' (guest)' : ' (registered)'} primaryWeapon=${prof.abilityLoadoutId}`
            + ` skin=${prof.skinTargetId} skinUrl=${prof.skinUrl} weaponSkins=${Object.keys(prof.weaponSkins).length}`,
            'color:#00bcd4;font-weight:bold');
        maybePushLoadoutUpdate(prof);
    }

    function captureSkins(list) {
        if (!Array.isArray(list)) return;
        const map = {};
        for (const s of list) {
            if (s && s.nid !== undefined) map[String(s.nid)] = s;
        }
        window.__EVIO_EXT_SKINS__ = map;
        console.log(`%c[evio-ext] skins catalogue captured: ${list.length} entries`, 'color:#00bcd4');
        const prof = window.__EVIO_EXT_PROFILE__;
        if (prof) {
            if (!prof.skinUrl && prof.skinTargetId != null) prof.skinUrl = resolveSkinUrl(prof.skinTargetId);
            if (!prof.thumbUrl && prof.skinTargetId != null) prof.thumbUrl = resolveThumbUrl(prof.skinTargetId);
            if (!prof.skinRarity && prof.skinTargetId != null) prof.skinRarity = resolveSkinRarity(prof.skinTargetId);
            if (window.__EVIO_EXT_AUTH__ && (!prof.weaponSkins || !Object.keys(prof.weaponSkins).length)) {
                prof.weaponSkins = resolveWeaponSkins(window.__EVIO_EXT_AUTH__);
            }
        }
    }

    const _nativeFetch = window.fetch.bind(window);

    // ── Start the two account requests at once ────────────────────────────────────────────────
    // The game asks ev.io for /session/token and then, only once that has answered, for
    // /me?_format=json, about 2 s into the page load. They do not depend on each other (/me sends no
    // token; the token is only used later, to join the game server), and ev.io's account server
    // often takes several seconds for each. So both are requested here, the moment the page starts,
    // side by side, and the game's own request is answered from them. Each is used ONCE, within the
    // first minute; any later request goes to ev.io as usual, and a failure falls back to a real one.
    const EARLY_STARTUP_TTL_MS = 60000;
    const earlyStartup = new Map();   // absolute URL -> Promise<Response>
    if (window.top === window && window.location.origin === 'https://ev.io'
        && !new URLSearchParams(window.location.search).has('auth')) {
        const startedAt = Date.now();
        const begin = (url, init) => {
            const pr = _nativeFetch(url, init);
            pr.catch(() => {});
            earlyStartup.set(url, { pr, startedAt });
        };
        try {
            begin('https://ev.io/session/token', { method: 'GET' });
            begin('https://ev.io/me?_format=json', { method: 'GET', headers: { Accept: 'application/json' } });
        } catch (e) { /* ignore */ }
    }
    function takeEarlyStartup(url) {
        if (!earlyStartup.size) return null;
        let abs;
        try { abs = new URL(String(url), window.location.href).href; } catch (e) { return null; }
        const entry = earlyStartup.get(abs);
        if (!entry) return null;
        earlyStartup.delete(abs);
        if (Date.now() - entry.startedAt > EARLY_STARTUP_TTL_MS) return null;
        return entry.pr;
    }
    window.fetch = function (input, init) {
        let url = '';
        try { url = typeof input === 'string' ? input : (input && input.url) || ''; } catch (e) { /* ignore */ }
        let method = 'GET';
        try { method = String((init && init.method) || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase(); } catch (e) { /* ignore */ }
        const on = hooksActive();
        const assetKey = on && method === 'GET' ? assetCacheKey(url) : null;
        const args = arguments, self = this;
        const early = on && method === 'GET' ? takeEarlyStartup(url) : null;
        const p = early
            ? early.catch(() => _nativeFetch.apply(self, args))
            : assetKey
            ? cachedFetch(assetKey, url).catch(() => _nativeFetch.apply(self, args))
            : _nativeFetch.apply(this, arguments);
        try {
            if (/\/(me|user\/\d+)\?_format=json/.test(url)) {
                p.then((res) => { try { res.clone().json().then(captureAccount).catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {});
            } else if (/\/all-skins(\?|$)/.test(url)) {
                p.then((res) => { try { res.clone().json().then(captureSkins).catch(() => {}); } catch (e) { /* ignore */ } }).catch(() => {});
            }
        } catch (e) { /* ignore */ }
        return p;
    };

    // ── Game file cache ───────────────────────────────────────────────────────────────────────
    // ev.io serves its static game files (maps, billboard pictures, animations, sounds, textures,
    // the skin list) with `Cache-Control: max-age=14400`: four hours, although most have not changed
    // since 2023. After that the browser has to ask ev.io again before it can use its copy, and when
    // Cloudflare's copy has expired too, that question reaches ev.io's own server, which is often
    // overloaded: one 165 KB billboard took 41 s, and the game will not finish "Loading map..." until
    // every billboard has arrived.
    //
    // So those files are kept here, in Cache Storage for ev.io, and served straight from it. Anything
    // older than ASSET_REVALIDATE_MS is re-checked with ev.io in the background (a conditional
    // request, well after the page has loaded), so an update is picked up on the next visit and a
    // slow ev.io never holds up a join. Accounts, logins, the matchmaker and everything else are
    // never cached. Turn it off with localStorage evioAssetCache = '0' (the Lobbies panel's toggle).
    // v2: v1 could hold a file cut off mid-download (ev.io's server dropping the connection still
    // ends the request as a 200), which the game then failed on every visit — "sfx load error null
    // Decoding audio data failed." v1 is deleted below, and assetBodyOk() now checks every file.
    const ASSET_CACHE_NAME = 'evio-ext-assets-v2';
    const OLD_ASSET_CACHES = ['evio-ext-assets-v1'];
    const ASSET_CACHE_MAX_BYTES = 800 * 1024 * 1024;
    const ASSET_REVALIDATE_MS = 6 * 3600 * 1000;
    const ASSET_REVALIDATE_JSON_MS = 30 * 60 * 1000;   // all-skins grows when skins are added
    let assetCacheEnabled = true;
    try { assetCacheEnabled = window.localStorage.getItem('evioAssetCache') !== '0'; } catch (e) { /* ignore */ }
    const openAssetCache = () => ((typeof caches !== 'undefined' && window.isSecureContext)
        ? caches.open(ASSET_CACHE_NAME).catch(() => null) : Promise.resolve(null));
    let assetCacheP = openAssetCache();
    try { if (typeof caches !== 'undefined' && window.isSecureContext) for (const n of OLD_ASSET_CACHES) caches.delete(n).catch(() => {}); } catch (e) { /* ignore */ }
    // Is this download fit to keep? It must be the whole file (Content-Length, when the body was not
    // compressed in transit), not an error page (no game file is HTML), and a sound must be a sound.
    function assetBodyOk(key, size, getHeader) {
        if (!size) return false;
        const type = String(getHeader('content-type') || '').toLowerCase();
        if (type.indexOf('text/html') !== -1) return false;
        const enc = String(getHeader('content-encoding') || '').toLowerCase();
        const len = Number(getHeader('content-length'));
        if ((!enc || enc === 'identity') && Number.isFinite(len) && len > 0 && len !== size) return false;
        if (/\.(mp3|ogg|wav|m4a)$/i.test(key.split('?')[0])
            && !(type.indexOf('audio/') === 0 || type.indexOf('application/octet-stream') === 0 || type.indexOf('video/ogg') === 0)) return false;
        return true;
    }
    const assetStats = { hits: 0, misses: 0 };

    // The cache key for a URL the game is about to load, or null if it must not be cached.
    function assetCacheKey(url) {
        if (!assetCacheEnabled || !url) return null;
        let u;
        try { u = new URL(String(url), window.location.href); } catch (e) { return null; }
        if (u.origin !== 'https://ev.io') return null;
        const path = u.pathname.replace(/\/{2,}/g, '/');   // the game asks for both //sites and /sites
        if (path.indexOf('/maps/test/') !== -1) return null;
        if (!(path.indexOf('/sites/default/files/') === 0 || /^\/dist\/[^/]+\/public\//.test(path)
              || path === '/all-skins')) return null;
        return 'https://ev.io' + path + u.search;
    }
    async function assetMatch(key) {
        const cache = await assetCacheP;
        if (!cache) return null;
        try { return (await cache.match(key)) || null; } catch (e) { return null; }
    }
    async function assetPut(key, body, srcHeaders) {
        const cache = await assetCacheP;
        if (!cache || !body) return;
        const h = new Headers();
        for (const n of ['content-type', 'etag', 'last-modified']) {
            const v = srcHeaders && srcHeaders.get(n);
            if (v) h.set(n, v);
        }
        h.set('x-evio-cached-at', String(Date.now()));
        h.set('x-evio-size', String(body.size || 0));
        try { await cache.put(key, new Response(body, { status: 200, headers: h })); } catch (e) { return; }
        scheduleAssetPrune();
    }
    // Download over the network and keep a copy. Only complete, plain 200 responses are stored.
    async function assetFetchAndStore(key, url) {
        const r = await _nativeFetch(url, { credentials: 'same-origin' });
        if (r.status === 200 && r.type === 'basic') {
            const c = r.clone();
            c.blob().then((b) => { if (assetBodyOk(key, b.size, (n) => c.headers.get(n))) return assetPut(key, b, c.headers); }).catch(() => {});
        }
        return r;
    }
    // Re-check a cached file with ev.io in the background once it is old enough. At most once per key
    // per page load, and 15-30 s later so it never competes with the join's own downloads.
    const assetRevalidated = new Set();
    function maybeRevalidate(key, cached) {
        if (assetRevalidated.has(key)) return;
        const at = Number(cached.headers.get('x-evio-cached-at')) || 0;
        const maxAge = key.endsWith('/all-skins') ? ASSET_REVALIDATE_JSON_MS : ASSET_REVALIDATE_MS;
        if (Date.now() - at < maxAge) return;
        assetRevalidated.add(key);
        const headers = {};
        const etag = cached.headers.get('etag'), lm = cached.headers.get('last-modified');
        if (etag) headers['If-None-Match'] = etag;
        if (lm) headers['If-Modified-Since'] = lm;
        setTimeout(() => {
            _nativeFetch(key, { headers, cache: 'no-store', credentials: 'same-origin' }).then(async (r) => {
                if (r.status === 304) await assetPut(key, await cached.blob(), cached.headers);
                else if (r.status === 200 && r.type === 'basic') {
                    const b = await r.blob();
                    if (assetBodyOk(key, b.size, (n) => r.headers.get(n))) await assetPut(key, b, r.headers);
                }
            }).catch(() => {});
        }, 15000 + Math.random() * 15000);
    }
    async function cachedFetch(key, url) {
        const hit = await assetMatch(key);
        if (hit) { assetStats.hits++; maybeRevalidate(key, hit.clone()); return hit; }
        assetStats.misses++;
        return assetFetchAndStore(key, url);
    }
    // A blob: URL holding the file, from the cache or freshly downloaded (and then cached).
    async function assetBlobUrl(key, url) {
        let r = await assetMatch(key);
        if (r) { assetStats.hits++; maybeRevalidate(key, r.clone()); }
        else {
            assetStats.misses++;
            r = await assetFetchAndStore(key, url);
            if (!r.ok) throw new Error('HTTP ' + r.status);
        }
        const blob = await r.blob();
        return URL.createObjectURL(blob);
    }
    // Keep the cache under ASSET_CACHE_MAX_BYTES, dropping the least recently refreshed files first.
    let assetPruneTimer = null;
    function scheduleAssetPrune() {
        if (assetPruneTimer) return;
        assetPruneTimer = setTimeout(async () => {
            assetPruneTimer = null;
            const info = await assetCacheInfo();
            if (!info || info.bytes <= ASSET_CACHE_MAX_BYTES) return;
            const cache = await assetCacheP;
            let total = info.bytes;
            for (const it of info.items.sort((a, b) => a.at - b.at)) {
                if (total <= ASSET_CACHE_MAX_BYTES * 0.8) break;
                try { await cache.delete(it.req); total -= it.size; } catch (e) { /* ignore */ }
            }
        }, 60000);
    }
    async function assetCacheInfo() {
        const cache = await assetCacheP;
        if (!cache) return null;
        const items = [];
        let bytes = 0;
        for (const req of await cache.keys()) {
            const m = await cache.match(req);
            if (!m) continue;
            const size = Number(m.headers.get('x-evio-size')) || 0;
            items.push({ req, size, at: Number(m.headers.get('x-evio-cached-at')) || 0 });
            bytes += size;
        }
        return { items, bytes, count: items.length };
    }
    const BILLBOARD_WAIT_MS = 3000;
    const BLANK_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    // Pictures (billboards, textures, icons) are loaded by setting img.src (three.js ImageLoader),
    // so serve those from a blob: URL. Until it is ready, reading .src gives back what was set.
    (function hookImageSrc() {
        const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
        if (!desc || !desc.set || !desc.get) return;
        Object.defineProperty(HTMLImageElement.prototype, 'src', {
            configurable: true,
            enumerable: desc.enumerable,
            get() { return this.__evioImgPending != null ? this.__evioImgPending : desc.get.call(this); },
            set(value) {
                const s = String(value);
                const key = assetCacheKey(s);
                this.__evioImgTok = (this.__evioImgTok || 0) + 1;
                if (!key) { this.__evioImgPending = null; desc.set.call(this, value); return; }
                const tok = this.__evioImgTok;
                this.__evioImgPending = s;
                // Billboards are decoration, but the game will not finish "Loading map..." until
                // every one has loaded, and a single one has taken minutes from ev.io. One that is
                // not cached yet and not here within BILLBOARD_WAIT_MS is shown blank for this match;
                // its download carries on into the cache, so the next join has the real picture.
                let settled = false;
                const fallback = /\/sites\/default\/files\/billboards\//.test(key) ? setTimeout(() => {
                    if (settled || this.__evioImgTok !== tok) return;
                    settled = true;
                    this.__evioImgPending = null;
                    console.log('[evio-ext] billboard still downloading, shown blank for now: ' + s);
                    desc.set.call(this, BLANK_IMAGE);
                }, BILLBOARD_WAIT_MS) : null;
                assetBlobUrl(key, s).then((blobUrl) => {
                    if (fallback) clearTimeout(fallback);
                    if (settled || this.__evioImgTok !== tok) { URL.revokeObjectURL(blobUrl); return; }
                    settled = true;
                    this.__evioImgPending = null;
                    const release = () => {
                        this.removeEventListener('load', release);
                        this.removeEventListener('error', release);
                        URL.revokeObjectURL(blobUrl);
                    };
                    this.addEventListener('load', release);
                    this.addEventListener('error', release);
                    desc.set.call(this, blobUrl);
                }, () => {
                    if (fallback) clearTimeout(fallback);
                    if (settled || this.__evioImgTok !== tok) return;
                    settled = true;
                    this.__evioImgPending = null;
                    desc.set.call(this, s);   // let the browser load it the normal way
                });
            },
        });
    })();
    // Stats / clear / on-off for the Lobbies panel (content.js).
    window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const msg = event.data;
        if (!msg || msg.source !== RELAY_MSG_SOURCE) return;
        const reply = async () => {
            const info = await assetCacheInfo();
            window.postMessage({
                source: HOOK_MSG_SOURCE, type: 'asset-cache-info', id: msg.id, enabled: assetCacheEnabled,
                available: !!info, count: info ? info.count : 0, bytes: info ? info.bytes : 0,
                hits: assetStats.hits, misses: assetStats.misses,
            }, window.location.origin);
        };
        if (msg.type === 'asset-cache-stats') reply();
        else if (msg.type === 'asset-cache-clear') {
            (async () => {
                try { await caches.delete(ASSET_CACHE_NAME); } catch (e) { /* ignore */ }
                assetCacheP = openAssetCache();   // the old handle points at the deleted cache
                reply();
            })();
        } else if (msg.type === 'asset-cache-enable') {
            assetCacheEnabled = !!msg.enabled;
            try { window.localStorage.setItem('evioAssetCache', assetCacheEnabled ? '1' : '0'); } catch (e) { /* ignore */ }
            reply();
        }
    });

    try {
        const skinsKey = assetCacheKey('https://ev.io/all-skins');
        (skinsKey ? cachedFetch(skinsKey, 'https://ev.io/all-skins')
                  : _nativeFetch('https://ev.io/all-skins', { headers: { Accept: 'application/json' } }))
            .then((r) => r.json()).then(captureSkins)
            .catch((e) => console.warn('[evio-ext] all-skins fetch failed', e));
    } catch (e) { /* ignore */ }

    // ── Test maps ─────────────────────────────────────────────────────────────────────────────
    // A lobby's host can load an uploaded .evmap as a test map that exists only in the host's
    // memory. The server announces it as .../maps/test/<key>.evmap, and the game downloads maps with
    // a plain XMLHttpRequest (three.js FileLoader). In a custom lobby, that request is held here
    // until background.js has the bytes (from our own sim when we host, otherwise from the lobby's
    // host over the WebRTC connection — see background.js's TM_REQ note), then pointed at an
    // in-page blob: URL, so the game's own load/progress/error handlers run exactly as usual.
    const TEST_MAP_URL_RE = /\/maps\/test\/([0-9a-f]{32})\.evmap(?:[?#]|$)/;
    const testMapWaiters = new Map(); // request id -> callback
    const testMapBlobUrls = new Map(); // key -> blob: URL (one per test map, reused on reloads)
    let testMapSeq = 0;
    window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const msg = event.data;
        if (!msg || msg.source !== RELAY_MSG_SOURCE || msg.type !== 'test-map-response') return;
        const cb = testMapWaiters.get(msg.id);
        if (cb) { testMapWaiters.delete(msg.id); cb(msg); }
    });
    function testMapBlobUrl(key) {
        if (testMapBlobUrls.has(key)) return Promise.resolve(testMapBlobUrls.get(key));
        return new Promise((resolve, reject) => {
            const id = ++testMapSeq;
            testMapWaiters.set(id, (msg) => {
                if (!msg.ok) { reject(new Error(msg.error || 'test map unavailable')); return; }
                for (const old of testMapBlobUrls.values()) URL.revokeObjectURL(old);
                testMapBlobUrls.clear();
                const url = URL.createObjectURL(new Blob([msg.data], { type: 'application/octet-stream' }));
                testMapBlobUrls.set(key, url);
                resolve(url);
            });
            window.postMessage({ source: HOOK_MSG_SOURCE, type: 'test-map-request', id, key }, window.location.origin);
        });
    }
    // XHR: test maps (custom lobbies only) and the game file cache (everywhere). Maps, animations,
    // sounds and the skin list all come through three.js FileLoader / Howler as a plain async XHR.
    {
        const xhrOpen = XMLHttpRequest.prototype.open;
        const xhrSend = XMLHttpRequest.prototype.send;
        const xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
        XMLHttpRequest.prototype.open = function (method, url, async) {
            this.__evioTestMap = null;
            this.__evioAsset = null;
            const u = typeof url === 'string' ? url : (url && url.href) || '';
            if (!hooksActive()) return xhrOpen.apply(this, arguments);
            const m = hostingActive ? TEST_MAP_URL_RE.exec(u) : null;
            // Not opened yet: send() opens it once the bytes are here. Headers set meanwhile are kept.
            if (m) { this.__evioTestMap = { key: m[1], method, url: u, headers: [] }; return; }
            const assetKey = (String(method).toUpperCase() === 'GET' && async !== false) ? assetCacheKey(u) : null;
            if (assetKey) { this.__evioAsset = { key: assetKey, method, url: u, headers: [] }; return; }
            return xhrOpen.apply(this, arguments);
        };
        XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
            const held = this.__evioTestMap || this.__evioAsset;
            if (held) { held.headers.push([name, value]); return; }
            return xhrSetHeader.apply(this, arguments);
        };
        XMLHttpRequest.prototype.send = function () {
            const asset = this.__evioAsset;
            if (asset) {
                this.__evioAsset = null;
                const args = arguments;
                // Cache miss: the real request, and keep what it downloaded.
                const network = () => {
                    xhrOpen.call(this, asset.method, asset.url, true);
                    for (const [n, v] of asset.headers) { try { xhrSetHeader.call(this, n, v); } catch (e) { /* ignore */ } }
                    const onload = () => {
                        this.removeEventListener('load', onload);
                        try {
                            if (this.status !== 200) return;
                            const rt = this.responseType;
                            const body = rt === 'arraybuffer' ? new Blob([this.response])
                                : rt === 'blob' ? this.response
                                : (rt === '' || rt === 'text') ? new Blob([this.responseText]) : null;
                            if (!body) return;
                            if (!assetBodyOk(asset.key, body.size, (n) => { try { return this.getResponseHeader(n); } catch (e) { return null; } })) return;
                            const h = new Headers();
                            for (const n of ['content-type', 'etag', 'last-modified']) {
                                const v = this.getResponseHeader(n);
                                if (v) h.set(n, v);
                            }
                            assetPut(asset.key, body, h).catch(() => {});
                        } catch (e) { /* ignore */ }
                    };
                    this.addEventListener('load', onload);
                    xhrSend.apply(this, args);
                };
                assetMatch(asset.key).then(async (hit) => {
                    if (!hit) { assetStats.misses++; network(); return; }
                    assetStats.hits++;
                    maybeRevalidate(asset.key, hit.clone());
                    const blobUrl = URL.createObjectURL(await hit.blob());
                    const release = () => { this.removeEventListener('loadend', release); URL.revokeObjectURL(blobUrl); };
                    this.addEventListener('loadend', release);
                    xhrOpen.call(this, asset.method, blobUrl, true);
                    xhrSend.call(this);
                }).catch(() => network());
                return;
            }
            const tm = this.__evioTestMap;
            if (!tm) return xhrSend.apply(this, arguments);
            this.__evioTestMap = null;
            console.log('[evio-ext] downloading test map ' + tm.key + ' from the lobby host');
            const go = (url) => {
                xhrOpen.call(this, tm.method, url, true);
                for (const [n, v] of tm.headers) { try { xhrSetHeader.call(this, n, v); } catch (e) { /* not for blob: */ } }
                xhrSend.call(this);
            };
            testMapBlobUrl(tm.key).then(go, (err) => {
                // Let the real request fail the normal way, so the game shows its usual load error.
                console.error('[evio-ext] test map download failed:', err && err.message);
                go(tm.url);
            });
        };
    }

    // ── What a custom lobby sends us ──
    //
    // ev.io's client writes names, chat, pictures and links into its page as raw HTML. Its own servers can
    // be trusted with that; a custom lobby is another player's computer. So every string a lobby sends is
    // made harmless here, before ev.io's client or the accelerator reads it. Honest hosts already do this
    // for what other players send them (sim/game_server.js: _safeName, _boundedUrl, escapeChatHtml).
    const SCRIPT_LINK = /^[\s\u0000-\u001f]*(?:javascript|data|vbscript):/i;
    function safeText(s) {
        if (SCRIPT_LINK.test(s.replace(/[\t\r\n]/g, ''))) return ''; // (a browser skips these inside a link)
        return s.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    // field_weapon_data (the weapon table in the join answer) is JSON in a string, which ev.io only parses:
    // cleaned inside, its own quotes kept. No other string may keep them.
    function safeJson(v, key) {
        if (typeof v === 'string') {
            if (key !== 'field_weapon_data') return safeText(v);
            try { return JSON.stringify(safeJson(JSON.parse(v))); } catch (e) { return '{}'; }
        }
        if (Array.isArray(v)) return v.map((x) => safeJson(x));
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [safeText(k), safeJson(x, k)]));
        return v;
    }
    // Text frames: "~<n>`<json>" (chat, notices, looks) and "`<json>" (answers). Unreadable: dropped.
    function safeTextFrame(text) {
        const at = text.indexOf('`');
        if (at < 0) return SCRIPT_LINK.test(text) || /[<>]/.test(text) ? null : text;
        if (!/^~?\d*$/.test(text.slice(0, at))) return null;
        const json = text.slice(at + 1);
        if (!json) return text;
        try { return text.slice(0, at + 1) + JSON.stringify(safeJson(JSON.parse(json))); } catch (e) { return null; }
    }
    // State packets are msgpack. Walked without decoding; in its strings < > " become ( ) ', control characters
    // spaces, and a script link loses its scheme, byte for byte, so that nothing else in the packet moves. Unreadable: false.
    function makePacketSafe(b) {
        const view = new DataView(b.buffer, b.byteOffset, b.byteLength), end = b.length;
        let i = 0, left = 1;
        const text = (n) => {
            if (i + n > end) throw new RangeError('string past the end');
            const to = i + n;
            for (let j = i; j < to; j++) { const c = b[j]; if (c === 0x3c) b[j] = 0x28; else if (c === 0x3e) b[j] = 0x29; else if (c === 0x22) b[j] = 0x27; else if (c < 0x20) b[j] = 0x20; }
            // (a scheme is short: look at the start only)
            if (n > 4) { const start = String.fromCharCode(...b.subarray(i, Math.min(to, i + 64))); if (SCRIPT_LINK.test(start)) b[i + start.indexOf(':')] = 0x5f; }
            i = to;
        };
        const skip = (n) => { i += n; if (i > end) throw new RangeError('value past the end'); };
        try {
            while (left > 0) {
                if (i >= end) return false;
                left--;
                const t = b[i++];
                if (t < 0x80 || t >= 0xe0) continue;                    // small numbers
                if (t < 0x90) { left += (t & 15) * 2; continue; }         // small map
                if (t < 0xa0) { left += t & 15; continue; }              // small array
                if (t < 0xc0) { text(t & 31); continue; }                // short string
                switch (t) {
                    case 0xc0: case 0xc2: case 0xc3: break;              // nil, false, true
                    case 0xc4: skip(1 + b[i]); break;                    // bytes
                    case 0xc5: skip(2 + view.getUint16(i)); break;
                    case 0xc6: skip(4 + view.getUint32(i)); break;
                    case 0xc7: skip(2 + b[i]); break;                    // extension
                    case 0xc8: skip(3 + view.getUint16(i)); break;
                    case 0xc9: skip(5 + view.getUint32(i)); break;
                    case 0xcc: case 0xd0: skip(1); break;                // numbers
                    case 0xcd: case 0xd1: skip(2); break;
                    case 0xca: case 0xce: case 0xd2: skip(4); break;
                    case 0xcb: case 0xcf: case 0xd3: skip(8); break;
                    case 0xd4: case 0xd5: case 0xd6: case 0xd7: case 0xd8: skip(1 + (1 << (t - 0xd4))); break;
                    case 0xd9: { const n = b[i]; skip(1); text(n); break; }
                    case 0xda: { const n = view.getUint16(i); skip(2); text(n); break; }
                    case 0xdb: { const n = view.getUint32(i); skip(4); text(n); break; }
                    case 0xdc: left += view.getUint16(i); skip(2); break;
                    case 0xdd: left += view.getUint32(i); skip(4); break;
                    case 0xde: left += view.getUint16(i) * 2; skip(2); break;
                    case 0xdf: left += view.getUint32(i) * 2; skip(4); break;
                    default: return false;
                }
            }
            return i === end;
        } catch (e) { return false; }
    }

    function LocalSimSocket() {
        this.readyState = 0; // CONNECTING
        this.binaryType = 'blob';
        this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null;
        this._listeners = { open: [], message: [], close: [], error: [] };
        if (activeSocket) console.warn('[evio-ext] a SECOND LocalSimSocket was constructed while one was already active — the first is being abandoned');
        activeSocket = this;
        window.__EVIO_EXT_GAME_SOCKET__ = this; // for manual inspection from devtools if needed
        console.log('[evio-ext] LocalSimSocket constructed, requesting open');
        window.postMessage({ source: HOOK_MSG_SOURCE, type: 'socket-open-request', lobbyCode: targetLobbyCode }, window.location.origin);
    }
    LocalSimSocket.prototype.CONNECTING = 0;
    LocalSimSocket.prototype.OPEN = 1;
    LocalSimSocket.prototype.CLOSING = 2;
    LocalSimSocket.prototype.CLOSED = 3;
    LocalSimSocket.prototype.addEventListener = function (type, fn) {
        if (!this._listeners[type]) this._listeners[type] = [];
        this._listeners[type].push(fn);
    };
    LocalSimSocket.prototype.removeEventListener = function (type, fn) {
        const list = this._listeners[type];
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
    };
    LocalSimSocket.prototype._dispatch = function (type, evt) {
        evt = evt || {}; evt.type = type; evt.target = this;
        const direct = this['on' + type];
        if (typeof direct === 'function') {
            try { direct.call(this, evt); } catch (e) { console.error('[evio-ext] on' + type + ' handler threw', e); }
        }
        (this._listeners[type] || []).slice().forEach((fn) => {
            try { fn.call(this, evt); } catch (e) { console.error('[evio-ext] ' + type + ' listener threw', e); }
        });
    };
    LocalSimSocket.prototype.send = function (data) {
        if (this.readyState !== 1) {
            console.warn('[evio-ext] LocalSimSocket.send() dropped — readyState is', this.readyState, 'not OPEN', data);
            return;
        }
        // Join-payload augmentation — ported from the userscript's own sock.send() wrapper. The
        // bare client's join only carries uid/token/mmLobbyId/buildIdentifier; this bridges in
        // whatever we've captured from the account/skins fetches above, same fields, same
        // "only fill in what's missing" rule (never overwrite something the client already set).
        if (typeof data === 'string' && data.charAt(0) === ';' && data.length > 1) {
            const prof = window.__EVIO_EXT_PROFILE__;
            if (prof) {
                try {
                    const obj = JSON.parse(data.slice(1));
                    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
                        if (obj.name === undefined && prof.name) obj.name = prof.name;
                        if (obj.uid === undefined && prof.uid !== undefined) obj.uid = prof.uid;
                        if (obj.abilityLoadoutId === undefined && prof.abilityLoadoutId != null) obj.abilityLoadoutId = prof.abilityLoadoutId;
                        if (obj.abilitySeed === undefined && prof.abilitySeed) obj.abilitySeed = prof.abilitySeed;
                        if (obj.skinUrl === undefined && prof.skinUrl) obj.skinUrl = prof.skinUrl;
                        if (obj.thumbUrl === undefined && prof.thumbUrl) obj.thumbUrl = prof.thumbUrl;
                        if (obj.skinRarity === undefined && prof.skinRarity) obj.skinRarity = prof.skinRarity;
                        if (obj.clanImgUrl === undefined && prof.clanImgUrl) obj.clanImgUrl = prof.clanImgUrl;
                        if (obj.clanLink === undefined && prof.clanLink) obj.clanLink = prof.clanLink;
                        if (obj.weaponSkins === undefined && prof.weaponSkins && Object.keys(prof.weaponSkins).length) obj.weaponSkins = prof.weaponSkins;
                        data = ';' + JSON.stringify(obj);
                        console.log(`%c[evio-ext] join augmented: name=${JSON.stringify(prof.name)} uid=${obj.uid} skinUrl=${prof.skinUrl || '(default)'}`, 'color:#00bcd4;font-weight:bold');
                    }
                } catch (e) { /* not JSON — leave it alone */ }
            }
        }
        window.postMessage({ source: HOOK_MSG_SOURCE, type: 'socket-send', data }, window.location.origin);
    };
    LocalSimSocket.prototype.close = function (code, reason) {
        if (this.readyState === 3) return;
        console.warn('[evio-ext] LocalSimSocket.close() called by the game client', { code, reason });
        console.trace('[evio-ext] close call stack');
        this.readyState = 2;
        window.postMessage({ source: HOOK_MSG_SOURCE, type: 'socket-close' }, window.location.origin);
        this.readyState = 3;
        if (activeSocket === this) activeSocket = null;
        this._dispatch('close', { code: code || 1000, reason: reason || '', wasClean: true });
    };

    window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== window.location.origin) return;
        const msg = event.data;
        if (!msg || msg.source !== RELAY_MSG_SOURCE) return;

        if (msg.type !== 'socket-event') return;
        if (!activeSocket) {
            console.warn('[evio-ext] socket-event arrived with no activeSocket — dropped:', msg.event && msg.event.type);
            return;
        }

        const evt = msg.event;
        if (evt.type === 'open') {
            console.log('[evio-ext] LocalSimSocket received open confirmation');
            activeSocket.readyState = 1;
            activeSocket._dispatch('open', {});
        } else if (evt.type === 'message') {
            // Binary packets cross the chrome.runtime.Port hop (background.js -> content.js) as a
            // plain array of byte values (see content.js's own comment on the reverse direction) —
            // rebuild a real ArrayBuffer here so the game's own msgpack decode sees what it expects.
            let data = evt.data;
            if (Array.isArray(data)) data = new Uint8Array(data).buffer;
            if (typeof data === 'string') data = safeTextFrame(data);
            else if (!(data instanceof ArrayBuffer) || !makePacketSafe(new Uint8Array(data))) data = null;
            if (data === null) { console.warn('[evio-ext] a message from the lobby could not be read safely: dropped'); return; }
            activeSocket._dispatch('message', { data });
        } else if (evt.type === 'close') {
            activeSocket.readyState = 3;
            activeSocket._dispatch('close', { code: evt.code || 1000, reason: evt.reason || '', wasClean: true });
            activeSocket = null;
        }
    });

    const NativeWebSocket = window.WebSocket;

    function RoutedWebSocket(url, protocols) {
        const urlStr = String(url || '');
        if (hostingActive && isEvioGameSocket(urlStr) && !hooksActive()) {
            console.warn('[evio-ext] custom lobby link opened in safe mode: connecting to ev.io as usual');
        }
        if (hostingActive && hooksActive() && isEvioGameSocket(urlStr)) {
            console.log('%c[evio-ext] game socket routed to our own hosted simulation', 'color:#9c27b0;font-weight:bold', urlStr);
            window.__EVIO_EXT_CUSTOM__.enabled = true;
            return new LocalSimSocket();
        }
        // The WebGPU accelerator, when it plays, runs a network server's connection in its own worker, where a
        // busy page does not delay it (webgpu/client.js sets this; absent, or for any other socket: the browser's).
        const Network = isEvioGameSocket(urlStr) && typeof window.__EVIO_NETWORK_SOCKET__ === 'function' ? window.__EVIO_NETWORK_SOCKET__ : NativeWebSocket;
        return protocols !== undefined ? new Network(url, protocols) : new Network(url);
    }
    RoutedWebSocket.prototype = NativeWebSocket.prototype;
    RoutedWebSocket.CONNECTING = NativeWebSocket.CONNECTING;
    RoutedWebSocket.OPEN = NativeWebSocket.OPEN;
    RoutedWebSocket.CLOSING = NativeWebSocket.CLOSING;
    RoutedWebSocket.CLOSED = NativeWebSocket.CLOSED;
    window.WebSocket = RoutedWebSocket;

    // ── Bundle interception, ported from the userscript's patchAndInject/startBundleObserver ──
    //
    // The override above alone isn't reliable enough: this script is injected by content.js,
    // which runs asynchronously relative to the page's own bootstrap, so there's a real race
    // where ev.io's bundle.js could start executing (and capture its own reference to the
    // original WebSocket, or open its socket) before this file has even finished loading. The
    // userscript solves this proven way: don't just override WebSocket early and hope — actively
    // intercept the bundle's own <script> tag however it gets inserted (via the `.src` property,
    // via setAttribute, or caught after the fact by a MutationObserver as a last resort), stop
    // the browser from loading it directly, fetch its source ourselves, and inject it as a new
    // script under OUR control. That guarantees this file's own code (already run by the time any
    // of these interception paths fire) is fully installed before the bundle's code ever runs —
    // a guarantee "install the override early" alone can't make.
    //
    // Ported verbatim from "ev.io - Custom Server Socket.user.js"'s own `patches` array (same
    // from/to text, same find-and-replace mechanism) — this extension's hosting feature needs the
    // same client-side relief from treating a custom simulation's output as if it were an official
    // server's: the production comparator otherwise logs/acts on cosmetic server/client
    // disagreements (pitch, pitchOffset, recoil state wiped on every reconcile) that are expected
    // and harmless against our own sim, exactly as they are against the Node custom server.
    //
    // Gated on window.__EVIO_EXT_CUSTOM__.enabled — this extension's OWN namespaced flag, not the
    // userscript's window.__EVIO_CUSTOM__, so the two never collide if both happen to be
    // installed. Set true only while a hosted/joined session is actually routed to our sim (see
    // the RoutedWebSocket check below), same as the userscript only enables its own flag when
    // cfg.enabled is true.
    window.__EVIO_EXT_CUSTOM__ = { enabled: false };

    // 6b8's reconcile-preserve glue: keeps recoil/pitch/weaponSlots state across a reconcile reset
    // instead of letting the server's (intentionally minimal) per-tick body wipe them — see the
    // userscript's own identical comment on 6b8 for why this is needed at all (no opcode carries
    // these fields, so a wholesale state swap zeros them with nothing to restore them from).
    // Re-matched against ev.io 1-7-1's own now-readable property names. pitch/pitchOffset and
    // weapons (ex-Qwf7j5k — confirmed by tracing its own resolveEquippedWeapon-equivalent call
    // chain, "t.Q2cwf0f.Qwxfmx5(e.Qwf7j5k)" in 1-7-0, to the identical shape "t.weapons[t.
    // equippedWeaponId]" in 1-7-1) are HIGH confidence — found by exact structural tracing, not
    // guessed. The three recoil accumulators (ex-Qq1azjr/Qq1azd5/Qm2pxgr) are MODERATE confidence:
    // they have no opcode and no equivalent call-chain to trace, so these are the client's own
    // unopcode'd, camera-recoil-shaped fields found nearest pitch/pitchOffset in the same default
    // player-state object (camKnockbackMin/camKnockbackMax/yOffsetStack) — real properties,
    // plausible by name and position, but not confirmed field-for-field like the two above.
    //
    // Pitch and pitchOffset are NO LONGER preserved, and the 6b7/6b9 patches that hid them from the
    // comparator are gone: they DO have opcodes (140/141), and the server now reproduces the client's
    // recoil tick for tick (hip fire and ADS: pitch, pitchOffset, the accumulators, zoom, reload).
    // Keeping the client's own pitch through every correction froze any server/client difference in
    // place for good — a respawn or a skipped tick left the two apart by a few degrees for the rest of
    // the life, which a server-built shot then missed by. Now the client takes the server's pitch like
    // its yaw, as official does. Only fields with no opcode are still carried across.
    //
    // The player fields live on the state's localPlayer, not on the state itself — this copied the
    // top-level (undefined) fields from the 1-7-1 rematch on, so every correction silently reset the
    // client's recoil accumulators: its recoil restarted from a first-shot kick, the next check failed
    // on pitchOffset, and the corrections chained for the rest of the spray (a 56-tick run measured
    // mid-spray after one unrelated position correction).
    window.__EVIO_EXT_PRESERVE_RECON__ = function (oldState, newState) {
        try {
            if (window.__EVIO_EXT_CUSTOM__.enabled && oldState && newState) {
                const o = oldState.localPlayer, n = newState.localPlayer;
                if (o && n) {
                    n.camKnockbackMin = o.camKnockbackMin;
                    n.camKnockbackMax = o.camKnockbackMax;
                    n.yOffsetStack = o.yOffsetStack;
                }
                if (oldState.weapons) newState.weapons = oldState.weapons;
            }
        } catch (e) { /* ignore */ }
        return newState;
    };

    // SR1's forwarding glue: sends the client's own exact shot ray (not a server-reconstructed
    // approximation from player state) to game_server.js's enqueueClientRay/"#SHOT#" handler —
    // same format the Node server's own protocol already expects.
    window.__EVIO_EXT_SHOTRAY__ = function (origin, dir, sid) {
        try {
            if (!window.__EVIO_EXT_CUSTOM__.enabled || !origin || !dir) return;
            if (!activeSocket || activeSocket.readyState !== 1) return;
            const r = (n) => Math.round(n * 1000) / 1000;
            let msg = `#SHOT#${r(origin.x)},${r(origin.y)},${r(origin.z)},${r(dir.x)},${r(dir.y)},${r(dir.z)}`;
            if (sid != null && sid !== '') msg += ',' + sid;
            activeSocket.send(msg);
        } catch (e) { /* ignore */ }
    };

    // Re-matched against ev.io 1-7-1 (the client bundle was fully re-obfuscated — every one of
    // these anchors previously used the 1-7-0 build's Q-identifiers, which no longer exist at
    // all in 1-7-1; confirmed 0/5 matching before this update). Found by locating each patch's
    // SAME logic by its still-literal strings (e.g. the "pitch  =>  Server:" debug text) or
    // structural shape in the live 1-7-1 bundle, then reading off its now much more readable
    // real property/variable names. If a future ev.io build breaks these again, the same
    // approach — grep the new bundle for a patch's own literal strings first — is the fastest
    // way back in.
    const patches = [
        {
            name: '6b8 custom-mode: keep the no-opcode recoil accumulators + weapons through reconcile reset',
            from: 'this.tickHistory[t].clientState.inner=this.sessionHandler.takeServerState(e.body)',
            to:   'this.tickHistory[t].clientState.inner=(window.__EVIO_EXT_PRESERVE_RECON__?window.__EVIO_EXT_PRESERVE_RECON__(this.tickHistory[t].clientState.inner,this.sessionHandler.takeServerState(e.body)):this.sessionHandler.takeServerState(e.body))',
        },
        {
            name: 'CH1 custom-mode: send all chat over the game socket (social is dead)',
            from: "i.includes('/examine')||i.includes('/dance'))ub.ConnectionActions.instance.sendChatMessage({msg:i})",
            // `!Q`: Q is the client's "team channel" flag (set by typing /t or /team). In the team
            // channel the message must take the client's own team path below —
            // sendChatMessage({msg, team}) — so the server can send it to the team only and show it
            // as [team]. Without this every custom-game message went out as plain chat.
            to:   "(window.__EVIO_EXT_CUSTOM__&&window.__EVIO_EXT_CUSTOM__.enabled&&!Q)||i.includes('/examine')||i.includes('/dance'))ub.ConnectionActions.instance.sendChatMessage({msg:i})",
        },
        {
            name: 'SR1 forward exact shot ray + sessionId to custom server',
            from: "u.push({id:f+':'+h+':'+i,eventAge:0,ownerId:h,origin:l.clone(),direction:y,",
            to:   "(window.__EVIO_EXT_SHOTRAY__&&window.__EVIO_EXT_SHOTRAY__(l,y,f+':'+h+':'+i)),u.push({id:f+':'+h+':'+i,eventAge:0,ownerId:h,origin:l.clone(),direction:y,",
        },
        {
            // The Public Game menu (addGameModesInterface) lists only modes that are neither
            // `disabled` nor `dontAllowPublicGames` — 6 of the 19. Choosing an entry just calls
            // findAndConnectToPublicGame for that mode id, the same request ?game_mode=<id> makes,
            // and the matchmaker does run at least some of the unlisted ones (a public `swords`
            // room was seen live). So add the unlisted modes under an "Additional gamemodes"
            // divider — except the five that are just a variant of a mode already in the menu
            // (same display name): deathmatch, deathmatch_fractal_earn, team_deathmatch_earn,
            // survival and last_team_standing (last_team_standing_earn is kept as the one Last
            // Team Standing entry). That leaves 8, all with distinct names. The menu itself is
            // desktop-only, so the dropped mobile filter never applied here anyway.
            name: 'GM1 add the unlisted game modes to the Public Game menu',
            from: "var o=Id.gameModes[t];o.disabled||o.dontAllowPublicGames||(Vx.Mobile.DETECTED&&o.allowMobile||!Vx.Mobile.DETECTED)&&(e+='<li data-mode-id=\"'+t+'\" class=\"game-modes-select-option\"><a href=\"#\">'+(0,kd.translateText)(o.name)+'</a></li>')}e+='</ul></span></div>'",
            to:   "var o=Id.gameModes[t];(o.disabled||o.dontAllowPublicGames)?(/^(deathmatch|deathmatch_fractal_earn|team_deathmatch_earn|survival|last_team_standing)$/.test(t)||(window.__EVIO_EXT_MORE_MODES__=(window.__EVIO_EXT_MORE_MODES__||'')+'<li data-mode-id=\"'+t+'\" class=\"game-modes-select-option evio-more-mode\"><a href=\"#\">'+(0,kd.translateText)(o.name)+'</a></li>')):(Vx.Mobile.DETECTED&&o.allowMobile||!Vx.Mobile.DETECTED)&&(e+='<li data-mode-id=\"'+t+'\" class=\"game-modes-select-option\"><a href=\"#\">'+(0,kd.translateText)(o.name)+'</a></li>')}window.__EVIO_EXT_MORE_MODES__&&(e+='<li role=\"separator\" class=\"divider\"></li><li class=\"dropdown-header evio-more-header\">Additional gamemodes</li>'+window.__EVIO_EXT_MORE_MODES__),window.__EVIO_EXT_MORE_MODES__='',e+='</ul></span></div>'",
        },
        {
            // The loading screen stays up until the match has run 150 ticks (50 in lobby rooms):
            // 7.5 s at 20 Hz on EVERY join, counted only after the map is built and the match is
            // already running behind it. Close it after __EVIO_EXT_LOADSCREEN_TICKS__ (default 20,
            // one second; localStorage evioLoadScreenTicks overrides, 150 restores the original).
            name: 'LS1 close the loading screen after 1 s of play instead of 7.5 s',
            from: '!i&&(k>150||e.curServerView.fullGameState.roomParams.lobby&&k>50)&&(cb.LoadingUI.removeLoadScreen(),i=!0)',
            to:   '!i&&(k>(window.__EVIO_EXT_LOADSCREEN_TICKS__||150)||e.curServerView.fullGameState.roomParams.lobby&&k>Math.min(50,window.__EVIO_EXT_LOADSCREEN_TICKS__||50))&&(cb.LoadingUI.removeLoadScreen(),i=!0)',
        },
    ];
    // WebGPU accelerator: our client draws and plays from the start, and ev.io's own is only a helper: login,
    // menus, matchmaking, the connection, chat, scoreboard. These switch off what our client does itself. They
    // act only while window.__EVIO_LITE__ is set, and are applied only when all of them fit: otherwise ev.io's
    // whole client loads, as without the setting's helper. ev.io's integrity check (_cc) keeps running.
    const HELPER = 'window.__EVIO_LITE__';
    const helperPatches = [
        {
            // the drawing and the per-frame work of its models, effects, bullets and first-person view; the
            // end of the loading screen and the integrity check stay
            name: 'WG1 helper: no frame work of the renderers',
            from: 'e.prototype.renderFrame=function(e,a){var r=qx.PlayerSettings.get();if(this.battleRoyaleChecks(e,a),',
            to:   'e.prototype.renderFrame=function(e,a){if(' + HELPER + '){var hk=this._clientGameSession.getLocalTick();!i&&(hk>(window.__EVIO_EXT_LOADSCREEN_TICKS__||150)||e.curServerView.fullGameState.roomParams.lobby&&hk>Math.min(50,window.__EVIO_EXT_LOADSCREEN_TICKS__||50))&&(cb.LoadingUI.removeLoadScreen(),i=!0),e.isNewTick&&e.localTick%501==27&&this._cc(e);return}var r=qx.PlayerSettings.get();if(this.battleRoyaleChecks(e,a),',
        },
        {
            name: 'WG2 helper: no map textures',
            from: 'o=a.textures.map((function(e,a){return i.indexOf(a)>=0?null:(r++,',
            to:   'o=' + HELPER + '?[]:a.textures.map((function(e,a){return i.indexOf(a)>=0?null:(r++,',
        },
        {
            name: 'WG3 helper: no sky textures',
            from: 'n.length>0&&(this._skyboxPromise=new Promise',
            to:   'n.length>0&&!' + HELPER + '&&(this._skyboxPromise=new Promise',
        },
        {
            name: 'WG4 helper: no map materials',
            from: 'd=64&a.features?(0,Ib.buildMaterialInstanceSetEx)',
            to:   'd=' + HELPER + '?[]:64&a.features?(0,Ib.buildMaterialInstanceSetEx)',
        },
        {
            // an empty scene instead (its battle royale code looks the ship up by name); the collision world,
            // built from the file, is not touched
            name: 'WG5 helper: no map meshes',
            from: 'this._model=(0,Ib.buildThreeModel)(this._evScene.rootObject,this._evScene.meshes,d,e)',
            to:   "this._model=" + HELPER + "?function(){var o=new wd.Object3D,b=new wd.Object3D;return b.name='BIND_HexCarrier',o.add(b),o}():(0,Ib.buildThreeModel)(this._evScene.rootObject,this._evScene.meshes,d,e)",
        },
        {
            // every state of the match, kept for its "save replay"
            name: 'WG6 helper: received states are not kept',
            from: 'this.incomingPacketHistory.push(e);',
            to:   HELPER + '||this.incomingPacketHistory.push(e);',
        },
        {
            name: 'WG7 helper: no texture copies ahead',
            from: 'sb.TextureLoader.preloadTextures(),',
            to:   HELPER + '||sb.TextureLoader.preloadTextures(),',
        },
        {
            // the way back to ev.io's whole client is a refresh: into the same match
            name: 'WG8 helper: the match\'s id',
            from: 'void 0!==h&&(h.dispose(),h=void 0),r=e,',
            to:   'void 0!==h&&(h.dispose(),h=void 0),r=e,window.__EVIO_HELPER_LOBBY__=e&&e.id,',
        },
    ];
    window.__EVIO_EXT_LOADSCREEN_TICKS__ = 20;
    try {
        const t = parseInt(window.localStorage.getItem('evioLoadScreenTicks'), 10);
        if (Number.isFinite(t) && t >= 1 && t <= 150) window.__EVIO_EXT_LOADSCREEN_TICKS__ = t;
    } catch (e) { /* ignore */ }

    function isBundle(v) { return typeof v === 'string' && v.indexOf('bundle.js') !== -1; }

    // The build is the folder in the bundle's address (/dist/1-7-1/public/bundle.js); the bundle's
    // own buildIdentifier string is stale (it still says 1.6.4).
    function bundleBuild(url) {
        const m = /\/dist\/([^/]+)\/public\/bundle\.js/i.exec(String(url || ''));
        return m ? m[1] : null;
    }
    function countOf(text, needle) {
        let n = 0;
        for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) n++;
        return n;
    }
    function fnv1a(text) {
        let h = 0x811c9dc5;
        for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
        return (h >>> 0).toString(16);
    }
    // A bundle that crashed with our patches is remembered (per extension version and patch set, so
    // re-matched patches try again) and from then on always loads unmodified.
    const BAD_BUNDLE_KEY = 'evioExtBadBundle';
    const PATCHES_ID = fnv1a(patches.map((p) => p.from + '\u0000' + p.to).join('\u0001'));
    const SAFE_RELOAD_KEY = 'evioExtSafeReload';
    function readStore(store, key) { try { return window[store].getItem(key); } catch (e) { return null; } }
    function writeStore(store, key, v) { try { window[store].setItem(key, v); } catch (e) { /* ignore */ } }

    function checkBundle(text, url) {
        const reasons = [];
        const build = bundleBuild(url);
        if (!build) reasons.push('the game bundle has an unexpected address (' + String(url).split('?')[0] + ')');
        else if (SUPPORTED_BUILDS.concat(extraAllowedBuilds()).indexOf(build) === -1) {
            reasons.push('ev.io build ' + build + ' (this extension supports ' + SUPPORTED_BUILDS.join(', ') + ')');
        }
        // Each anchor must be found exactly once: missing = the code changed; twice = the patch
        // could land in the wrong place.
        for (const p of patches) {
            const n = countOf(text, p.from);
            if (n !== 1) reasons.push(p.name + ': anchor found ' + n + ' times');
        }
        const fingerprint = [EXT_VERSION, PATCHES_ID, build, text.length, fnv1a(text)].join('|');
        if (readStore('localStorage', BAD_BUNDLE_KEY) === fingerprint) {
            reasons.push('this game bundle crashed with the extension\'s changes on an earlier load');
        }
        return { ok: reasons.length === 0, build, fingerprint, reasons };
    }

    function patchBundle(src) {
        for (const p of patches) src = src.replace(p.from, () => p.to);
        if (window.__EVIO_LITE__) for (const p of helperPatches) src = src.replace(p.from, () => p.to);
        console.log(`%c[evio-ext] ${patches.length}/${patches.length} patches applied — ALL OK`,
            'background:#4caf50;color:#000;font-weight:bold;padding:2px 6px;border-radius:3px');
        return src;
    }

    function loadOriginalBundle(src) {
        const s = _origCE.call(document, 'script');
        s.src = src;
        document.head.appendChild(s);
    }

    // Runs the patched bundle. An exception while it first runs (a patch broke the code) marks the
    // bundle bad and reloads the page once, which then loads it unmodified.
    function injectPatched(text, info) {
        const blobUrl = URL.createObjectURL(new Blob([patchBundle(text)], { type: 'text/javascript' }));
        let settled = false;
        const fail = (why) => {
            if (settled) return;
            settled = true;
            window.removeEventListener('error', onError, true);
            if (window.__EVIO_LITE__) {
                // the helper did not start: ev.io's whole client for this visit (webgpu/client.js reads it)
                console.error('[evio-ext] ev.io\'s client did not start as a helper (' + why + '); reloading with the whole client');
                writeStore('sessionStorage', 'evioWebGPUFull', 'its helper did not start');
                window.location.reload();
                return;
            }
            console.error('[evio-ext] the patched game bundle failed to start (' + why + '); reloading without the extension\'s changes');
            writeStore('localStorage', BAD_BUNDLE_KEY, info.fingerprint);
            // One automatic reload per bundle and tab, so this can never loop.
            if (readStore('sessionStorage', SAFE_RELOAD_KEY) !== info.fingerprint) {
                writeStore('sessionStorage', SAFE_RELOAD_KEY, info.fingerprint);
                window.location.reload();
            }
        };
        const onError = (e) => { if (e && e.filename === blobUrl) fail(e.message || 'error'); };
        window.addEventListener('error', onError, true);
        const s = _origCE.call(document, 'script');
        s.onload = () => {
            if (settled) return;
            settled = true;
            window.removeEventListener('error', onError, true);
            console.log('%c[evio-ext] bundle re-injected (post-hook-install)', 'background:#4caf50;color:#000;font-weight:bold;padding:2px 6px;border-radius:3px');
        };
        s.onerror = () => fail('could not load');
        s.src = blobUrl;
        document.head.appendChild(s);
    }

    let _intercepted = false;

    function patchAndInject(src) {
        if (_intercepted) return;
        _intercepted = true;
        console.log('%c[evio-ext] intercepted ' + src.split('?')[0], 'color:#2196f3;font-weight:bold');

        fetch(src, { cache: 'no-cache' })
            .then((res) => {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.text();
            })
            .then((text) => {
                const info = checkBundle(text, src);
                if (!info.ok) {
                    setCompat('safe', info);
                    loadOriginalBundle(src);
                    return;
                }
                setCompat('ok', info);
                // (webgpu/client.js, if the setting is on: whether this browser can draw with WebGPU)
                const missing = helperPatches.filter((p) => countOf(text, p.from) !== 1).map((p) => p.name);
                const able = window.__EVIO_HELPER__;
                if (!able) { injectPatched(text, info); return; }
                if (missing.length) console.warn('[evio-ext] ev.io\'s whole client stays loaded: ' + missing.join(', '));
                return Promise.race([able, new Promise((done) => setTimeout(done, 9000, false))]).then((yes) => {
                    if (yes && !missing.length) window.__EVIO_LITE__ = true;
                    injectPatched(text, info);
                });
            })
            .catch((err) => {
                console.error('[evio-ext] bundle fetch/check failed, loading original', err);
                setCompat('safe', { build: bundleBuild(src), reasons: ['the game bundle could not be checked (' + ((err && err.message) || err) + ')'] });
                loadOriginalBundle(src);
            });
    }

    // A page that runs the game but whose bundle was never intercepted (ev.io changed how it loads
    // the game) has every hook off; say so. Pages without the game (rankings, profiles, ...) have
    // no bundle at all: the hooks just stay off there, without a notice.
    window.addEventListener('load', () => {
        setTimeout(() => {
            if (_intercepted || compatState !== 'pending') return;
            const gameScript = [...document.scripts].find((sc) => /\/bundle\.js(\?|$)/i.test(sc.src || '') && sc.type !== 'javascript/blocked');
            if (!gameScript) return;
            setCompat('safe', { build: bundleBuild(gameScript.src), reasons: ['the game started before the extension could check it (reload the page; if this keeps happening, ev.io changed how the game loads)'] });
        }, 15000);
    });

    const _bundleObserver = new MutationObserver((muts) => {
        for (const mut of muts) {
            for (const nd of mut.addedNodes) {
                if (nd.tagName === 'SCRIPT' && isBundle(nd.src || nd.getAttribute('src'))) {
                    if (_intercepted) return;
                    const url = nd.src || nd.getAttribute('src');
                    nd.type = 'javascript/blocked';
                    nd.removeAttribute('src');
                    try { nd.parentNode && nd.parentNode.removeChild(nd); } catch (e) { /* ignore */ }
                    patchAndInject(url);
                    return;
                }
            }
        }
    });

    (function startBundleObserver() {
        const root = document.documentElement || document.head || document;
        if (!root || !root.nodeType) { setTimeout(startBundleObserver, 0); return; }
        try {
            _bundleObserver.observe(root, { childList: true, subtree: true });
        } catch (e) {
            setTimeout(startBundleObserver, 0);
        }
    })();

    const _origCE = Document.prototype.createElement;
    Document.prototype.createElement = function (tag) {
        const el = _origCE.apply(this, arguments);
        if (typeof tag === 'string' && tag.toLowerCase() === 'script') {
            const srcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
            let _v = '';
            Object.defineProperty(el, 'src', {
                get() { return _v; },
                set(val) {
                    _v = val;
                    if (isBundle(val)) { patchAndInject(val); return; }
                    if (srcDesc && srcDesc.set) srcDesc.set.call(el, val);
                },
                configurable: true,
            });
        }
        return el;
    };

    const _origSA = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
        if (this.tagName === 'SCRIPT' && String(name).toLowerCase() === 'src' && isBundle(value)) {
            patchAndInject(value);
            return;
        }
        return _origSA.apply(this, arguments);
    };

    console.log('%c[evio-ext] page-world game-socket hook installed', 'color:#4caf50');
})();
