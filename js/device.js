// What kind of screen is this? Decided once, at start-up.
const q = new URLSearchParams(location.search), has = (m) => { try { return matchMedia(m).matches; } catch (e) { return false; } };
const coarse = has('(pointer:coarse)') || (navigator.maxTouchPoints > 0 && !has('(hover:hover) and (pointer:fine)'));
/** Phones and tablets: touch buttons on screen, lighter graphics. ?touch=1 or ?touch=0 forces it either way. */
export const TOUCH = q.get('touch') === '1' || (q.get('touch') !== '0' && coarse);
export const MOBILE = TOUCH;
export const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const STANDALONE = has('(display-mode:fullscreen)') || has('(display-mode:standalone)') || navigator.standalone === true;
/** Weak phones: few cores or little memory. */
export const LOWEND = MOBILE && ((navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 4) <= 3);
/** Online rooms work everywhere: through Claude's own room when inside Claude, otherwise through a public relay. */
export const online = () => true;
