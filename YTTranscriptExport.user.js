// ==UserScript==
// @name         YouTube Transcript TXT Export
// @namespace    zerofdest/greasyfork-js
// @homepageURL    https://github.com/zerofdest/greasyfork-js
// @supportURL   https://github.com/zerofdest/greasyfork-js/issues
// @version      1.0.0
// @description  Export YouTube transcript with chapter titles and H:MM:SS timestamps.
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @noframes
// ==/UserScript==

(() => {
    'use strict';

    const ROOT = '.ytSectionListRendererContents';
    const SECTION = 'yt-item-section-renderer';
    const CHAPTER = 'h3.ytwTimelineChapterViewModelTitle';
    const SEGMENT = 'transcript-segment-view-model';
    const TIMESTAMP = '.ytwTranscriptSegmentViewModelTimestamp';
    const TEXT = 'span.ytAttributedStringHost';
    let menuId = null;
    let resetTimer = null;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    let busy = false;
    let navigation = 0;

    function isWatchPage() {
        return location.origin === 'https://www.youtube.com' &&
            location.pathname === '/watch' && /^\?v=[^&]+/.test(location.search) &&
            Boolean(new URLSearchParams(location.search).get('v'));
    }

    function videoId() {
        return new URLSearchParams(location.search).get('v');
    }

    function lineText(node) {
        return (node?.textContent ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
    }

    function formatTimestamp(value) {
        if (!/^\d+:\d{2}(?::\d{2})?$/.test(value)) return null;
        const parts = value.split(':').map(Number);
        const seconds = parts.pop();
        const minutes = parts.pop();
        const hours = parts.pop() ?? 0;
        if (seconds >= 60 || (value.split(':').length === 3 && minutes >= 60)) return null;
        const total = hours * 3600 + minutes * 60 + seconds;
        const pad = n => String(n).padStart(2, '0');
        return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
    }

    function visible(element) {
        return Boolean(element?.getClientRects().length) &&
            !element.closest('[hidden], [visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"], [visibility="ENGAGEMENT_PANEL_VISIBILITY_COLLAPSED"]') &&
            getComputedStyle(element).visibility !== 'hidden';
    }

    function findTranscript() {
        // The generic section-list class is also used elsewhere on YouTube.
        return [...document.querySelectorAll(ROOT)].find(root =>
            visible(root) && root.querySelector(SEGMENT));
    }

    function extract(root) {
        const lines = [];
        let count = 0;
        let chapters = 0;
        // DOM order preserves both chapter order and subtitle order.
        for (const section of root.querySelectorAll(SECTION)) {
            const segments = section.querySelectorAll(SEGMENT);
            if (!segments.length) continue;
            const title = lineText(section.querySelector(CHAPTER));
            if (title) {
                lines.push(title);
                chapters++;
            }
            for (const segment of segments) {
                const timestamp = formatTimestamp(lineText(segment.querySelector(TIMESTAMP)));
                const text = lineText(segment.querySelector(TEXT));
                if (timestamp === null || !text) {
                    throw new Error('An unparseable subtitle segment was found. Download canceled to avoid missing subtitles.');
                }
                lines.push(`${timestamp} ${text}`);
                count++;
            }
        }
        return { content: lines.join('\n') + '\n', count, chapters };
    }

    function transcriptButton() {
        const native = [...document.querySelectorAll(
            'ytd-video-description-transcript-section-renderer button, ' +
            'ytd-video-description-transcript-section-renderer [role="button"]'
        )].find(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true');
        if (native) return native;
        // Fallback for description variants, not an unrestricted page-wide click.
        const labels = /^(?:show transcript|顯示轉錄稿|顯示逐字稿|顯示文字記錄|顯示文字稿|显示转录稿|显示文字记录|文字起こしを表示|文字起こしを表示する)$/i;
        return [...document.querySelectorAll('#description button, #description [role="button"], #description-inline-expander button, #description-inline-expander [role="button"]')]
            .find(el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true' &&
                (labels.test(lineText(el)) || labels.test(el.getAttribute('aria-label')?.trim() ?? '')));
    }

    async function getTranscript(checkPage) {
        let root = findTranscript();
        if (!root) {
            let opener = transcriptButton();
            if (!opener) {
                const expand = document.querySelector('#description-inline-expander #expand');
                if (visible(expand)) {
                    expand.click();
                    for (let i = 0; i < 15 && !opener; i++) {
                        await sleep(200);
                        checkPage();
                        opener = transcriptButton();
                    }
                }
            }
            checkPage();
            if (opener) opener.click();
            else throw new Error('Transcript not found. Please click "Show transcript" in the video description, then try downloading again.');
        }
        // Wait for the transcript to appear and its segment count to stabilize.
        // This is not a guarantee that a virtualized/lazy-loaded list is complete.
        let previousRoot = null;
        let previousCount = 0;
        let stable = 0;
        for (let i = 0; i < 60; i++) {
            checkPage();
            root = findTranscript();
            const count = root?.querySelectorAll(SEGMENT).length ?? 0;
            stable = count && root === previousRoot && count === previousCount ? stable + 1 : 0;
            if (stable >= 3) return root;
            previousRoot = root;
            previousCount = count;
            await sleep(250);
        }
        throw new Error('The transcript has not finished loading, or no transcript is available for this video.');
    }

    function download(content, id) {
        const title = (document.querySelector('ytd-watch-metadata h1')?.textContent ||
            document.title.replace(/\s+-\s+YouTube\s*$/, '') || 'YouTube').trim();
        const safe = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 140) || 'YouTube';
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safe} [${id}].txt`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    async function onClick() {
        if (busy || !isWatchPage()) return;
        busy = true;
        clearTimeout(resetTimer);
        setMenuLabel('Loading transcript…');
        const id = videoId();
        const startNavigation = navigation;
        const checkPage = () => {
            if (!isWatchPage() || videoId() !== id || navigation !== startNavigation) {
                throw new Error('The video page has changed. Download canceled.');
            }
        };
        try {
            const root = await getTranscript(checkPage);
            checkPage();
            const { content, count, chapters } = extract(root);
            if (!count) throw new Error('No subtitles available for download.');
            download(content, id);
            setMenuLabel(`Exported ${count} segments${chapters ? ` / ${chapters} chapters` : ''}`);
        } catch (error) {
            console.warn('[YT Transcript TXT]', error);
            if (navigation === startNavigation && isWatchPage() && videoId() === id) {
                setMenuLabel('Download Transcript TXT');
                alert(error.message);
            }
        } finally {
            busy = false;
            if (navigation === startNavigation && isWatchPage() && videoId() === id) {
                resetTimer = setTimeout(() => {
                    if (!busy) setMenuLabel('Download Transcript TXT');
                }, 2500);
            }
        }
    }

    function setMenuLabel(label) {
        if (menuId === null) return;
        menuId = GM_registerMenuCommand(label, onClick, { id: menuId, autoClose: false });
    }

    function removeMenu() {
        clearTimeout(resetTimer);
        if (menuId === null) return;
        GM_unregisterMenuCommand(menuId);
        menuId = null;
    }

    function updateMenu() {
        if (!isWatchPage()) {
            removeMenu();
            return;
        }
        if (menuId !== null) return;
        menuId = GM_registerMenuCommand('Download Transcript TXT', onClick, {
            id: 'yt-transcript-txt-export', autoClose: false
        });
    }

    document.addEventListener('yt-navigate-start', () => {
        navigation++;
        removeMenu();
    });
    document.addEventListener('yt-navigate-finish', updateMenu);
    window.addEventListener('popstate', updateMenu);
    updateMenu();
})();
