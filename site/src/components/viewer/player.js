// @ts-check
// The watch page's player: the creator's own YouTube video through the IFrame Player API (youtube-nocookie.com, the
// only other site this page talks to; the server's CSP allows exactly that on /w/), and a clock that follows it.
// getCurrentTime() only changes a few times a second, so between updates the time runs on from the last change at
// the playback rate; a seek shows up as a jump and re-anchors; small backward corrections while playing are absorbed
// so the chat never jitters. Until the first play a ?t= start holds the clock.

const ERRORS = /** @type {Record<number, string>} */ ({ 2: 'The video link is broken.', 5: "This video can't be played in the browser player.",
  100: 'This video was removed or made private.', 101: 'The creator turned off embedding for this video.',
  150: 'The creator turned off embedding for this video.', 153: 'YouTube refused to play the video here.' });

/** @returns {Promise<any>} window.YT once the API is in */
function loadApi() {
  const w = /** @type {any} */ (window);
  if (w.YT?.Player) return Promise.resolve(w.YT);
  return new Promise((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => { prev?.(); resolve(w.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api'; s.async = true;
    s.onerror = () => reject(new Error('YouTube player failed to load'));
    document.head.append(s);
  });
}

/**
 * @param {HTMLElement} mount  the element the iframe replaces
 * @param {{ videoId: string, start: number, title: string, onError: (msg: string) => void, onChange: () => void }} o
 */
export function createPlayer(mount, { videoId, start, title, onError, onChange }) {
  const c = { base: start, at: 0, last: -1, playing: false, started: false, rate: 1, shown: start };
  /** @type {any} */ let player = null;
  const polled = () => {
    let t = null;
    try { t = player && typeof player.getCurrentTime === 'function' ? player.getCurrentTime() : null; } catch { t = null; }
    if (typeof t !== 'number' || !Number.isFinite(t)) return null;
    return !c.started && start && t < start - 1 ? start : t;
  };
  const reanchor = () => { const p = polled(); if (p !== null) { c.base = c.last = c.shown = p; c.at = performance.now(); } onChange(); };

  loadApi().then((YT) => {
    player = new YT.Player(mount, {
      host: 'https://www.youtube-nocookie.com', videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin, enablejsapi: 1, ...(start ? { start } : {}) },
      events: {
        onReady: () => {
          try { c.rate = player.getPlaybackRate() || 1; } catch { /* the default */ }
          try { player.getIframe().title = `YouTube video player: ${title}`; } catch { /* an old API */ }
          reanchor();
        },
        onStateChange: (/** @type {{ data: number }} */ e) => { c.playing = e.data === YT.PlayerState.PLAYING; if (c.playing) c.started = true; reanchor(); },
        onPlaybackRateChange: (/** @type {{ data: number }} */ e) => { c.rate = Number(e.data) || 1; reanchor(); },
        onError: (/** @type {{ data: number }} */ e) => onError(`${ERRORS[e.data] || "The video can't be played here."} You can still watch it on YouTube.`),
      },
    });
  }, () => onError("The YouTube player couldn't load (blocked by an extension or the network?). You can still watch it on YouTube."));

  return {
    clock: c,
    /** The video's time now. */
    now() {
      const t0 = performance.now(), p = polled();
      if (p !== null && p !== c.last) { c.last = p; c.base = p; c.at = t0; }
      let t = c.base;
      if (c.playing) t += Math.min(1.5, (t0 - c.at) / 1000) * c.rate; // never runs away if the updates stall
      if (c.playing && t < c.shown && c.shown - t < 0.3) t = c.shown;
      c.shown = t;
      return t;
    },
    /** Goes to `v` seconds and plays (the viewer asked to see that moment); the clock moves at once. @param {number} v */
    seek(v) {
      try { player?.seekTo?.(v, true); player?.playVideo?.(); } catch { /* not ready: the clock still moves */ }
      c.base = c.shown = v; c.at = performance.now(); c.started = true;
      onChange();
    },
    player: () => player,
  };
}
