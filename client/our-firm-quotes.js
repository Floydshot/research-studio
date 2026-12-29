import { showForestScene } from './forest-renderer.js?v=forest-scroll-feed';
import { connectFirmScrollInput } from './firm-scroll-input.js?v=forest-scroll-feed';

const home = document.querySelector('.forest-home');
const firmLink = document.querySelector('#forest-firm-link');
const feed = document.querySelector('#firm-quotes');
const chapters = Array.from(feed.querySelectorAll('[data-firm-chapter]'));
const members = document.querySelector('[data-members-trigger]');
const homeNav = members.parentElement;
const finalNav = document.querySelector('#firm-members');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const firmRoute = () => /^\/our-firm(?:\/quotes)?\/?$/.test(location.pathname);
const homeURL = firmRoute() ? '/' : location.pathname + location.search;
const positionOf = element => element.getBoundingClientRect().top + window.scrollY;
const ease = t => t * t * (3 - 2 * t);
history.scrollRestoration = 'manual';
let chapter = -1;
let animation = 0;
let returning = false;

function showChapter(next, animate = true) {
  cancelAnimationFrame(animation);
  animation = 0;
  const from = chapter;
  const destination = chapters[next] ?? home;
  const scene = destination.dataset.firmChapter ?? null;
  const duration = animate && !motion.matches ? (next === -1 || from === -1 ? 1800 : 1500) : 0;
  const originY = window.scrollY;
  chapter = next;
  document.title = scene ? 'Our Firm · Treehouse Capital' : 'Treehouse Capital';
  feed.hidden = false;
  home.inert = true;
  for (const section of chapters) {
    section.toggleAttribute('data-firm-leaving', section.hasAttribute('data-firm-current'));
    section.removeAttribute('data-firm-current');
    section.inert = true;
  }
  if (scene) feed.dataset.firmScene = scene;
  feed.dataset.firmPhase = duration ? 'scrolling' : 'settled';
  showForestScene(scene, { travel: Math.sign(next - from), duration });

  function settle() {
    animation = 0;
    for (const section of chapters) section.removeAttribute('data-firm-leaving');
    feed.dataset.firmPhase = 'settled';
    if (scene) {
      destination.inert = false;
      destination.setAttribute('data-firm-current', '');
      if (next === chapters.length - 1) finalNav.append(members);
      if (animate) destination.focus({ preventScroll: true });
    } else {
      homeNav.append(members);
      home.inert = false;
      feed.hidden = true;
      delete feed.dataset.firmScene;
      if (animate) firmLink.focus({ preventScroll: true });
    }
  }

  if (!duration) {
    window.scrollTo({ top: positionOf(destination), behavior: 'instant' });
    settle();
    return;
  }

  const started = performance.now();
  function scroll(now) {
    const progress = Math.min(1, (now - started) / duration);
    window.scrollTo({ top: originY + (positionOf(destination) - originY) * ease(progress), behavior: 'instant' });
    if (progress === 1) settle();
    else animation = requestAnimationFrame(scroll);
  }
  animation = requestAnimationFrame(scroll);
}

function leaveFirm() {
  if (history.state?.forestFeed) {
    returning = true;
    history.back();
  } else {
    history.replaceState(null, '', homeURL);
    showChapter(-1);
  }
}

function step(direction) {
  if (animation || returning) return;
  const next = chapter + direction;
  if (next === -1) leaveFirm();
  else if (chapters[next]) showChapter(next);
}

firmLink.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (chapter !== -1 || animation) return;
  history.pushState({ forestFeed: true }, '', firmLink.href);
  showChapter(0);
});

window.addEventListener('popstate', () => {
  returning = false;
  if (!firmRoute() && chapter !== -1) showChapter(-1);
  if (firmRoute() && chapter === -1) showChapter(0);
});

connectFirmScrollInput({
  enabled: () => (chapter !== -1 || Boolean(animation)) && !document.querySelector('.landing-login[open]'),
  step
});

window.addEventListener('resize', () => {
  if (chapter !== -1 && !animation) window.scrollTo({ top: positionOf(chapters[chapter]), behavior: 'instant' });
}, { passive: true });
motion.addEventListener('change', () => { if (animation) showChapter(chapter, false); });

if (firmRoute()) showChapter(0, false);
