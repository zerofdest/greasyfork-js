// ==UserScript==
// @name         YouTube Auto Quality
// @namespace    https://github.com/YouTube-Enhancer/extension
// @homepageURL  https://github.com/zerofdest/greasyfork-js
// @supportURL   https://github.com/zerofdest/greasyfork-js/issues
// @version      1.0.1
// @description  Automatically sets YouTube playback quality according to your preferred resolution, quality fallback strategy, and frame rate preference.
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-start
// @inject-into  page
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_addValueChangeListener
// @noframes
// @license      MIT
// ==/UserScript==

(() => {
    'use strict';
    const youtubePlayerQualityLevels = [
        'tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440',
        'hd2160', 'hd2880', 'highres', 'auto'
    ];
    const qualityLabels = ['144p','240p','360p','480p','720p','1080p','1440p','2160p','2880p','4320p','Auto'];
    const DEFAULTS = { quality: 'hd1080', fallbackStrategy: 'lower', fpsPreference: 'default' };
    const config = { ...DEFAULTS };
    const menuIds = [];
    const menuGroups = [
        ['quality', 'Player quality', youtubePlayerQualityLevels.slice(0,-1).map((value,i) => [value,qualityLabels[i]]).reverse()],
        ['fallbackStrategy', 'Quality fallback', [['higher','Higher'],['lower','Lower']]],
        ['fpsPreference', 'Frame rate', [['default','Default'],['higher','Higher FPS'],['lower','Lower FPS']]]
    ];
    function readConfig() {
        for (const [key,,options] of menuGroups) {
            const value = GM_getValue(key, DEFAULTS[key]);
            config[key] = options.some(([v]) => v === value) ? value : DEFAULTS[key];
        }
    }
    function refreshMenus() {
        for (const id of menuIds.splice(0)) GM_unregisterMenuCommand(id);
        for (const [key,label,options] of menuGroups) {
            for (const [value,title] of options) {
                menuIds.push(GM_registerMenuCommand(`${config[key] === value ? '✓' : '○'} ${label}: ${title}`, () => {
                    if (config[key] === value) return;
                    config[key] = value;
                    GM_setValue(key,value);
                    refreshMenus();
                    onConfigChange();
                }));
            }
        }
    }
    const browserColorLog = (message) => console.debug('[YouTube Auto Quality]', message);

    // Original itag metadata: only FPS and codec are consumed by this feature.
    // All entries (including premium formats) are retained; no premium sorting.
    const ITAG_DB = Object.create(null);
    function addItags(codec, fps, ids) {
        for (const id of ids) ITAG_DB[id] = { codec, fps };
    }
    addItags('H.264',30,[18,133,134,135,136,137,160]);
    addItags('H.264',1,[214,216]);
    addItags('H.264',60,[298,299]);
    addItags('VP9',30,[278,242,243,244,247,248,271,313,356,616]);
    addItags('VP9',60,[302,303,308,315]);
    addItags('VP9',12,[598]);
    addItags('VP9.2',60,[330,331,332,333,334,335,336,337]);
    addItags('AV1',30,[394,395,396,397,398,399,400,401,402,721]);
    addItags('AV1',60,[571,694,695,696,697,698,699,700,701,702,712]);
    addItags('VP9',24,[779,780]);
    addItags('AV1',24,[788]);
    addItags('HE-AAC',undefined,[139,256]);
    addItags('AAC',undefined,[140,141,258]);
    addItags('Opus',undefined,[249,250,251,599,600,774]);
    addItags('EC-3',undefined,[328]);
    addItags('AC-3',undefined,[380]);
    function lookupItag(itag) { return ITAG_DB[itag] ?? null; }

    function chooseClosestQuality(selectedQuality, availableQualities, fallbackStrategy) {
        if (availableQualities.length === 0) return null;
        availableQualities = availableQualities.filter(q => q !== 'auto');
        if (availableQualities.includes(selectedQuality)) return selectedQuality;
        const selectedIndex = youtubePlayerQualityLevels.indexOf(selectedQuality);
        const mapped = availableQualities.map(quality => ({ index: youtubePlayerQualityLevels.indexOf(quality), quality }));
        if (mapped.length === 0) return null;
        const higher = mapped.filter(q => q.index > selectedIndex).sort((a,b) => a.index-b.index);
        const lower = mapped.filter(q => q.index < selectedIndex).sort((a,b) => b.index-a.index);
        if (fallbackStrategy === 'higher') return higher[0]?.quality ?? lower[0]?.quality ?? null;
        else return lower[0]?.quality ?? higher[0]?.quality ?? null;
    }

    // Standalone page classification (no extension-wide cached page type).
    const firstSection = () => location.pathname.split('/').filter(Boolean)[0];
    const isWatchPage = () => firstSection() === 'watch';
    const isLivePage = () => firstSection() === 'live';
    const isShortsPage = () => firstSection() === 'shorts';
    const isAllowedPage = () => isWatchPage() || isLivePage() || isShortsPage();
    function getPlayer() {
        return isWatchPage() || isLivePage() ? document.querySelector('div#movie_player')
            : isShortsPage() ? document.querySelector('div#shorts-player') : null;
    }
    function chooseBestFormat(closestQuality, fpsPreference) {
        const player = getPlayer();
        if (!player?.getAvailableQualityData) return null;
        const qualityData = player.getAvailableQualityData();
        const matching = qualityData.filter(q => q.quality === closestQuality && typeof q.formatId === 'number');
        if (!matching.length) return null;
        if (matching.length === 1) {
            const entry = lookupItag(matching[0].formatId);
            browserColorLog(`Selected format ${matching[0].formatId} (${entry?.codec ?? 'unknown'}, ${entry?.fps ?? '?'}fps${matching[0].paygatedQualityDetails ? ' premium' : ''}) for ${closestQuality}`);
            return matching[0].formatId;
        }
        const sorted = [...matching].sort((a,b) => {
            if (fpsPreference !== 'default') {
                const aEntry = lookupItag(a.formatId);
                const bEntry = lookupItag(b.formatId);
                const aFps = aEntry?.fps ?? 30;
                const bFps = bEntry?.fps ?? 30;
                if (aFps !== bFps) return fpsPreference === 'higher' ? bFps-aFps : aFps-bFps;
            }
            return 0;
        });
        const [best] = sorted;
        const entry = lookupItag(best.formatId);
        browserColorLog(`Selected format ${best.formatId} (${entry?.codec ?? 'unknown'}, ${entry?.fps ?? '?'}fps${best.paygatedQualityDetails ? ' premium' : ''}) for ${closestQuality}`);
        return best.formatId;
    }

    const OWN_SWITCH_SETTLE_MS = 2000;
    const QUALITY_CHANGE_EVENT = 'onPlaybackQualityChange';
    const POSITION_HOLD_MS = 5000;
    const POSITION_MIN_RESTORE_SECONDS = 1;
    const MAX_AUTOMATIC_REAPPLIES = 5;
    let qualityChangeTarget = null;
    const enforcement = {
        appliedFormatId: null, appliedQuality: null, overrideDetected: false,
        pendingOwnApply: false, requestedQuality: null, settleUntil: 0, verifiedOnce: false
    };
    let enforcementTasks = null;
    let automaticReapplies = 0;
    let positionHold = null;

    async function armPositionHold(player) {
        if (isLivePage()) { positionHold = null; return; }
        if (!(await playerHoldsCurrentVideo(player))) { positionHold = null; return; }
        const data = await player.getVideoData?.call(player);
        if (data?.isLive) { positionHold = null; return; }
        let time = 0;
        try {
            const current = await player.getCurrentTime();
            if (Number.isFinite(current)) time = current;
        } catch { time = 0; }
        positionHold = {
            target: Math.max(positionHold?.target ?? 0,time),
            until: Math.max(positionHold?.until ?? 0,Date.now()+POSITION_HOLD_MS)
        };
    }
    function attachQualityChangeListener(player) {
        if (qualityChangeTarget === player) return;
        detachQualityChangeListener();
        player.addEventListener(QUALITY_CHANGE_EVENT,handleQualityChange);
        qualityChangeTarget = player;
    }
    function detachQualityChangeListener() {
        if (!qualityChangeTarget) return;
        qualityChangeTarget.removeEventListener(QUALITY_CHANGE_EVENT,handleQualityChange);
        qualityChangeTarget = null;
    }
    function canDetectForeignQuality() {
        return enforcement.verifiedOnce && !enforcement.overrideDetected && !enforcement.pendingOwnApply && !isAdShowing();
    }
    function handleQualityChange() {
        const player = getPlayer();
        if (!player) return;
        if (hasForeignQualityRequest(player)) { markManualOverride(); return; }
        if (hasDroppedPin(player)) reapplyDroppedPin();
    }
    function hasDroppedPin(player) {
        if (enforcement.overrideDetected || enforcement.pendingOwnApply) return false;
        if (!enforcement.appliedQuality || !enforcement.requestedQuality) return false;
        if (isAdShowing()) return false;
        if (Date.now() < enforcement.settleUntil) return false;
        if (typeof player.getPreferredQuality !== 'function') return false;
        const requestedQuality = readRequestedQuality(player);
        return !requestedQuality || requestedQuality === 'auto';
    }
    async function hasForeignQuality(player) {
        if (hasForeignQualityRequest(player)) return true;
        if (!enforcement.appliedQuality || !canDetectForeignQuality() || Date.now() < enforcement.settleUntil) return false;
        const playbackQuality = await player.getPlaybackQuality();
        return !!playbackQuality && playbackQuality !== 'unknown' && playbackQuality !== 'auto' && playbackQuality !== enforcement.appliedQuality;
    }
    function hasForeignQualityRequest(player) {
        if (!enforcement.requestedQuality || !canDetectForeignQuality()) return false;
        const requestedQuality = readRequestedQuality(player);
        if (!requestedQuality || requestedQuality === 'auto') return false;
        return requestedQuality !== enforcement.requestedQuality;
    }
    async function holdPlaybackPosition(player) {
        if (!positionHold) return true;
        if (Date.now() > positionHold.until) { positionHold = null; return true; }
        if (!(await playerHoldsCurrentVideo(player))) { positionHold = null; return true; }
        const {getCurrentTime,seekTo} = player;
        if (typeof getCurrentTime !== 'function' || typeof seekTo !== 'function') { positionHold = null; return true; }
        let time = 0;
        try {
            const current = await getCurrentTime.call(player);
            if (Number.isFinite(current)) time = current;
        } catch { return true; }
        if (time > positionHold.target) positionHold.target = time;
        if (time >= POSITION_MIN_RESTORE_SECONDS || positionHold.target < POSITION_MIN_RESTORE_SECONDS) return false;
        const {target: restoreTo} = positionHold;
        positionHold = null;
        browserColorLog(`Playback restarted at ${time.toFixed(1)}s by the quality switch - restoring ${restoreTo.toFixed(1)}s`);
        try { await seekTo.call(player,restoreTo,true); } catch { return false; }
        return true;
    }
    function isAdShowing() { return !!document.querySelector('.ad-showing, .ytp-ad-player-overlay'); }
    function isUnpinnedQuality(quality) { return !quality || quality === 'auto'; }
    function makeApplyQualityTasks(fallbackStrategy, quality, fpsPreference) {
        const applyTask = async () => {
            if (enforcement.overrideDetected) return true;
            if (isUnpinnedQuality(quality)) return true;
            if (isAdShowing()) return false;
            const player = getPlayer();
            if (!player || !player.setPlaybackQuality || !player.getAvailableQualityLevels) return false;
            attachQualityChangeListener(player);
            if (!(await playerHoldsCurrentVideo(player))) return false;
            const availableLevels = await player.getAvailableQualityLevels();
            if (!availableLevels.length) return false;
            const closestQuality = chooseClosestQuality(quality,availableLevels,fallbackStrategy);
            if (!closestQuality) return false;
            if (await hasForeignQuality(player)) { markManualOverride(); return true; }
            const qualityFormatId = chooseBestFormat(closestQuality,fpsPreference);
            if (hasForeignQualityRequest(player)) { markManualOverride(); return true; }
            await armPositionHold(player);
            try {
                enforcement.pendingOwnApply = true;
                if (qualityFormatId) await player.setPlaybackQualityRange(closestQuality,closestQuality,qualityFormatId);
                else await player.setPlaybackQualityRange(closestQuality,closestQuality);
                if (player.setPlaybackQuality) await player.setPlaybackQuality(closestQuality);
                const requestedQuality = readRequestedQuality(player);
                enforcement.requestedQuality = requestedQuality && requestedQuality !== 'auto' ? requestedQuality : null;
            } finally {
                enforcement.pendingOwnApply = false;
                enforcement.settleUntil = Date.now()+OWN_SWITCH_SETTLE_MS;
            }
            player.dataset.defaultQuality = closestQuality;
            enforcement.appliedQuality = closestQuality;
            enforcement.appliedFormatId = qualityFormatId;
            browserColorLog(`Requested ${closestQuality}${qualityFormatId ? ` (format ${qualityFormatId})` : ''}`);
            return true;
        };
        const verifyTask = async () => {
            if (enforcement.overrideDetected || isAdShowing()) return true;
            if (isUnpinnedQuality(quality)) return true;
            if (!enforcement.appliedQuality) return false;
            const player = getPlayer();
            if (!player) return false;
            const recordRequestedBaseline = () => {
                enforcement.verifiedOnce = true;
                if (enforcement.requestedQuality) return;
                const requestedQuality = readRequestedQuality(player);
                enforcement.requestedQuality = requestedQuality && requestedQuality !== 'auto' ? requestedQuality : enforcement.appliedQuality;
            };
            let verified = false;
            if (enforcement.appliedFormatId != null) {
                const stats = player.getVideoStats();
                verified = typeof stats?.fmt === 'number' && stats.fmt === enforcement.appliedFormatId;
            }
            if (!verified) {
                const playbackQuality = await player.getPlaybackQuality();
                const preferredQuality = readRequestedQuality(player);
                verified = playbackQuality === enforcement.appliedQuality || preferredQuality === enforcement.appliedQuality;
            }
            if (verified) recordRequestedBaseline();
            const positionHeld = await holdPlaybackPosition(player);
            return verified && positionHeld;
        };
        return [applyTask,verifyTask];
    }
    function markManualOverride() {
        if (enforcement.overrideDetected) return;
        enforcement.overrideDetected = true;
        browserColorLog('Manual quality change detected - suspending enforcement until navigation or config change');
        cleanupPlayerRetry();
    }
    async function playerHoldsCurrentVideo(player) {
        const {getVideoData} = player;
        if (typeof getVideoData !== 'function') return false;
        const data = await getVideoData.call(player);
        const videoId = data?.video_id;
        if (!videoId) return false;
        const {pathname,searchParams} = new URL(window.location.href);
        return searchParams.get('v') === videoId || pathname.endsWith(`/${videoId}`);
    }
    function readRequestedQuality(player) {
        const {getPreferredQuality} = player;
        if (typeof getPreferredQuality !== 'function') return null;
        try {
            const requestedQuality = getPreferredQuality.call(player);
            return typeof requestedQuality === 'string' && requestedQuality !== '' && requestedQuality !== 'unknown' ? requestedQuality : null;
        } catch { return null; }
    }
    function reapplyDroppedPin() {
        if (!enforcementTasks || automaticReapplies >= MAX_AUTOMATIC_REAPPLIES) return;
        automaticReapplies++;
        browserColorLog('Quality pin dropped by the player - re-applying it');
        runEnforcement(enforcementTasks);
    }
    function resetEnforcementState() {
        detachQualityChangeListener();
        automaticReapplies = 0;
        positionHold = null;
        enforcement.appliedFormatId = null;
        enforcement.appliedQuality = null;
        enforcement.overrideDetected = false;
        enforcement.pendingOwnApply = false;
        enforcement.requestedQuality = null;
        enforcement.settleUntil = 0;
        enforcement.verifiedOnce = false;
    }
    function runEnforcement(tasks) {
        enforcementTasks = tasks;
        void playerRetry(tasks);
    }

    // Single-feature adaptation of FeaturePlayerManager and pagePlayer readiness.
    const RETRY_INTERVAL = 500;
    const MAX_ATTEMPTS = 30;
    const OVERALL_TIMEOUT = 15000;
    let generation = 0;
    let activeRetry = null;
    let stateHook = null;
    let lifecycleToken = new AbortController();
    let readinessMemo = { pagePlayer: null, pagePlayerReady: null };

    function waitForPlayerElement(timeout) {
        const selector = isShortsPage() ? 'div#shorts-player' : 'div#movie_player';
        const existing = document.querySelector(selector);
        if (existing) return Promise.resolve(existing);
        return new Promise(resolve => {
            let timer;
            const finish = player => { observer.disconnect(); clearTimeout(timer); resolve(player); };
            const observer = new MutationObserver(() => {
                const player = document.querySelector(selector);
                if (player) finish(player);
            });
            observer.observe(document,{childList:true,subtree:true});
            timer = setTimeout(() => finish(null),timeout);
        });
    }
    function waitForPlayerLoaded(player,timeout) {
        const start = performance.now();
        return new Promise(resolve => {
            const check = () => {
                let loaded = false;
                try {
                    const state = player.getPlayerStateObject();
                    if (!state.isUnstarted || (!state.isBuffering && state.isUnstarted)) loaded = true;
                } catch {}
                if (!loaded) {
                    const video = player.querySelector('video');
                    if (video && video.readyState >= 2) loaded = true;
                }
                if (loaded) { resolve(player); return; }
                if (performance.now()-start >= timeout) { resolve(null); return; }
                requestAnimationFrame(check);
            };
            check();
        });
    }
    async function whenReady(target,timeout,isCancelled) {
        const memo = readinessMemo;
        if (!memo[target]) {
            memo[target] = (async () => {
                const player = await waitForPlayerElement(timeout);
                if (!player || target === 'pagePlayer') return player;
                return waitForPlayerLoaded(player,timeout);
            })();
        }
        const cached = memo[target];
        const player = await cached;
        if (!player && memo[target] === cached) memo[target] = null;
        return isCancelled?.() ? null : player;
    }
    function abortRetry() {
        generation++;
        if (!activeRetry) return;
        activeRetry.aborted = true;
        clearTimeout(activeRetry.intervalId);
        activeRetry = null;
    }
    function removeStateHook() {
        if (!stateHook) return;
        stateHook.observer?.disconnect();
        stateHook.player?.removeEventListener('onStateChange',stateHook.handler);
        stateHook = null;
    }
    function cleanupPlayerRetry() {
        lifecycleToken.abort();
        lifecycleToken = new AbortController();
        abortRetry();
        removeStateHook();
    }
    function setupStateHook(token,trigger) {
        removeStateHook();
        const entry = { observer:null, player:null, pendingChange:false, lastRun:0, token, trigger, handler:null };
        const handler = () => {
            if (token.aborted) return;
            const now = Date.now();
            if (now-entry.lastRun < 5000) return;
            entry.lastRun = now;
            trigger();
        };
        entry.handler = handler;
        stateHook = entry;
        const attach = player => {
            entry.player = player;
            player.addEventListener('onStateChange',handler);
            let adWasShowing = player.classList.contains('ad-showing');
            entry.observer = new MutationObserver(() => {
                if (token.aborted) { entry.observer?.disconnect(); return; }
                const adShowing = player.classList.contains('ad-showing');
                if (adWasShowing && !adShowing) { entry.lastRun = Date.now(); trigger(); }
                adWasShowing = adShowing;
            });
            entry.observer.observe(player,{attributes:true,attributeFilter:['class']});
        };
        const player = getPlayer();
        if (player) { attach(player); return; }
        void (async () => {
            const latePlayer = await whenReady('pagePlayer',OVERALL_TIMEOUT,() => token.aborted || stateHook !== entry);
            if (!latePlayer || token.aborted || stateHook !== entry) return;
            attach(getPlayer() ?? latePlayer);
        })();
    }
    async function playerRetry(tasks) {
        abortRetry();
        const runGeneration = generation;
        const token = lifecycleToken.signal;
        const isCancelled = () => generation !== runGeneration || token.aborted;
        if (token.aborted || !isAllowedPage()) return;
        await whenReady('pagePlayerReady',OVERALL_TIMEOUT,isCancelled);
        if (isCancelled()) return;
        const state = { aborted:false, attempts:0, intervalId:null, startTime:Date.now(), taskResults:tasks.map(() => false) };
        activeRetry = state;
        setupStateHook(token,() => {
            if (token.aborted) return;
            if (activeRetry) { if (stateHook) stateHook.pendingChange = true; return; }
            void playerRetry(tasks);
        });
        const tick = async () => {
            if (state.aborted || isCancelled()) return;
            if (!isAllowedPage()) { abortRetry(); return; }
            state.attempts++;
            await Promise.all(tasks.map(async (task,i) => {
                if (state.taskResults[i]) return;
                try { if (await task()) state.taskResults[i] = true; } catch { /* retry next tick */ }
            }));
            if (state.aborted || isCancelled()) return;
            const allDone = state.taskResults.every(Boolean);
            const timedOut = Date.now()-state.startTime >= OVERALL_TIMEOUT;
            const tooManyAttempts = state.attempts >= MAX_ATTEMPTS;
            if (allDone || timedOut || tooManyAttempts) {
                abortRetry();
                if (allDone) { removeStateHook(); return; }
                if (stateHook?.pendingChange) { stateHook.pendingChange = false; void playerRetry(tasks); }
                return;
            }
            state.intervalId = setTimeout(tick,RETRY_INTERVAL);
        };
        void tick();
    }

    // Violentmonkey lifecycle replaces createFeature/registry. Script enabled = feature enabled.
    function onConfigChange() {
        cleanupPlayerRetry();
        resetEnforcementState();
        if (isAllowedPage()) runEnforcement(makeApplyQualityTasks(config.fallbackStrategy,config.quality,config.fpsPreference));
    }
    function onNavigate() {
        cleanupPlayerRetry();
        readinessMemo = {pagePlayer:null,pagePlayerReady:null};
        resetEnforcementState();
        enforcementTasks = null;
        if (isAllowedPage()) runEnforcement(makeApplyQualityTasks(config.fallbackStrategy,config.quality,config.fpsPreference));
    }
    function onNavigateStart() {
        cleanupPlayerRetry();
        readinessMemo = {pagePlayer:null,pagePlayerReady:null};
        resetEnforcementState();
        enforcementTasks = null;
    }
    readConfig();
    refreshMenus();
    for (const key of Object.keys(DEFAULTS)) {
        GM_addValueChangeListener(key,(_name,_oldValue,_newValue,remote) => {
            if (!remote) return;
            readConfig();
            refreshMenus();
            onConfigChange();
        });
    }
    document.addEventListener('yt-navigate-start',onNavigateStart);
    document.addEventListener('yt-navigate-finish',onNavigate);
    // Initial page load, including direct watch/live/Shorts URLs.
    onNavigate();
})();
