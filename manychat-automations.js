/* ========================================
   MANYCHAT-AUTOMATIONS.JS
   1. Gate: four floating hand-drawn pieces around a code field. The
      right code hides the field, rattles the pieces, pulls them into a
      2x2 puzzle at the centre; the puzzle fades out, then the page pops up.
   2. Page: sketches the cards, badges and install buttons.
   All pen strokes come from vendor/drawably (MIT). The pieces and the
   arrow button are custom shapes drawn with its renderer exports.

   TO CHANGE THE CODE: run this in a terminal and paste the result
   into CODE_HASH (the code is checked in capitals, spaces trimmed):
     printf 'YOURCODE' | shasum -a 256
   This is a fun door, not a vault: the page content ships in the HTML.

   TO ADD AN INSTALL LINK: paste the ManyChat share link into
   data-install on that card's button in manychat-automations.html.
   ======================================== */

import {
  drawablyInput,
  drawablyButton,
  roughRoundedRect,
  roughCircle,
  roughArrow,
  variants,
  randomSeed,
  mulberry32,
} from './vendor/drawably/index.js';
import { sampleLine, jitter } from './vendor/drawably/rough.js';

// sha-256 of the code, uppercase. Current code: JORDANSWORLD
const CODE_HASH = '23b9b68b97e441820e72186c788a36927dda797cca70873b5e4d7a2d2d9114c9';
const UNLOCK_KEY = 'mc-automations-unlocked';

const SVG_NS = 'http://www.w3.org/2000/svg';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const gate = document.getElementById('mcGate');
const main = document.getElementById('mcMain');
const form = document.getElementById('mcGateForm');
const input = document.getElementById('mcCode');
const hint = document.getElementById('mcGateHint');
const pieces = Array.from(document.querySelectorAll('.mc-piece'));

/* ------------------------------------------------------------------
   Custom sketch: same DOM drawably's own controls build (host class,
   absolutely placed svg, three boil frames per layer), so its CSS
   drives the boil. layers: [{ className, gen(w, h, opts) -> path d }]
   ------------------------------------------------------------------ */
function sketch(el, layers, { roughness = 1, boil = 0.3 } = {}) {
  el.classList.add('drawably-host');
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'drawably-svg');
  svg.setAttribute('aria-hidden', 'true');
  el.prepend(svg);
  let seed = randomSeed();

  function draw() {
    const w = el.offsetWidth || 120;
    const h = el.offsetHeight || 120;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.textContent = '';
    layers.forEach((layer, k) => {
      const frames = variants((o) => layer.gen(w, h, o), { seed: seed + k, roughness, boil }, boil ? 3 : 1);
      frames.forEach((d, i) => {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', d);
        p.setAttribute('class', (frames.length > 1 ? 'drawably-boil ' : '') + layer.className);
        p.dataset.i = String(i);
        svg.append(p);
      });
    });
  }

  draw();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(draw).observe(el);
  return {
    resketch() {
      seed = randomSeed();
      draw();
    },
  };
}

/* ------------------------------------------------------------------
   Jigsaw pieces. Each is a square cell with a tab (+1), a socket (-1)
   or a flat side (0) on [top, right, bottom, left]. The four fit as a
   pinwheel: every piece has one tab and one socket.
   Order matches the DOM: top left, top right, bottom left, bottom right.
   ------------------------------------------------------------------ */
const EDGES = [
  [0, -1, 1, 0],
  [0, 0, -1, 1],
  [-1, 1, 0, 0],
  [1, 0, 0, -1],
];

// outline of one piece as points, clockwise from the top left corner.
// Tabs reach past the s x s cell; the svg lets them overflow.
function jigsawPoints(s, edges) {
  const R = s * 0.09;        // corner radius
  const headR = s * 0.135;   // round head of the tab
  const headC = s * 0.2;     // how far the head's centre sits off the edge
  const neck = s * 0.075;    // half width of the neck where it leaves the edge
  const corners = [[0, 0], [s, 0], [s, s], [0, s]];
  const pts = [];

  for (let e = 0; e < 4; e++) {
    const [ax, ay] = corners[e];
    const [bx, by] = corners[(e + 1) % 4];
    const ux = (bx - ax) / s;
    const uy = (by - ay) / s;
    const nx = uy;           // outward normal for a clockwise walk
    const ny = -ux;
    const at = (t, d) => [ax + ux * t + nx * d, ay + uy * t + ny * d];
    const kind = edges[e];

    if (!kind) {
      pts.push(...sampleLine(...at(R, 0), ...at(s - R, 0)));
    } else {
      pts.push(...sampleLine(...at(R, 0), ...at(s / 2 - neck, 0)));
      // around the head: 280 degrees, from the left of the neck to the right
      const from = (230 * Math.PI) / 180;
      const to = (-50 * Math.PI) / 180;
      const steps = Math.max(10, Math.round(headR * 0.9));
      for (let k = 0; k <= steps; k++) {
        const a = from + ((to - from) * k) / steps;
        pts.push(at(s / 2 + Math.cos(a) * headR, kind * (headC + Math.sin(a) * headR)));
      }
      pts.push(...sampleLine(...at(s / 2 + neck, 0), ...at(s - R, 0)));
    }

    // round the corner into the next edge
    const [cx, cy] = corners[(e + 1) % 4];
    const [dx, dy] = corners[(e + 2) % 4];
    const vx = (dx - cx) / s;
    const vy = (dy - cy) / s;
    const p0 = at(s - R, 0);
    const p1 = [cx + vx * R, cy + vy * R];
    for (const t of [0.25, 0.5, 0.75]) {
      pts.push([
        (1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * cx + t * t * p1[0],
        (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * cy + t * t * p1[1],
      ]);
    }
  }
  return pts;
}

// same pen as drawably's own shapes: jittered points joined by smooth
// curves, drawn twice so it reads as a hand going over its own line
function penPath(points) {
  const f = (n) => n.toFixed(2);
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    d += `Q${f(x)} ${f(y)} ${f((x + points[i + 1][0]) / 2)} ${f((y + points[i + 1][1]) / 2)}`;
  }
  const last = points[points.length - 1];
  return `${d}L${f(last[0])} ${f(last[1])}Z`;
}

function roughJigsaw(s, edges, o) {
  const base = jigsawPoints(s, edges);
  const rand = mulberry32(o.seed);
  const amp = 1.5 * o.roughness;
  const boil = (pts) => (o.boil && o.boilSeed !== undefined ? jitter(pts, mulberry32(o.boilSeed), o.boil) : pts);
  return penPath(boil(jitter(base, rand, amp))) + penPath(boil(jitter(base, rand, amp * 1.4)));
}

/* ------------------------------------------------------------------
   Ticket: a rectangle with a bite out of each corner and a row of
   small bites down both short ends, walked clockwise.
   ------------------------------------------------------------------ */
function ticketPoints(w, h) {
  const m = 3;                       // room for the pen stroke
  const L = m, T = m, R = w - m, B = h - m;
  const c = (B - T) * 0.12;          // corner bite
  const n = 4;                       // bites down each end
  const b = (B - T - 2 * c) / (n * 2.7);
  const gap = (B - T - 2 * c - n * 2 * b) / (n + 1);
  const arc = (cx, cy, r, a0, a1) => {
    const out = [];
    const steps = Math.max(5, Math.round(r * 0.8));
    for (let k = 0; k <= steps; k++) {
      const a = ((a0 + ((a1 - a0) * k) / steps) * Math.PI) / 180;
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return out;
  };
  const pts = [];
  pts.push(...sampleLine(L + c, T, R - c, T));
  pts.push(...arc(R, T, c, 180, 90));
  let y = T + c;
  for (let i = 0; i < n; i++) {
    pts.push(...sampleLine(R, y, R, y + gap, 4));
    pts.push(...arc(R, y + gap + b, b, -90, -270));
    y += gap + 2 * b;
  }
  pts.push(...sampleLine(R, y, R, B - c, 4));
  pts.push(...arc(R, B, c, -90, -180));
  pts.push(...sampleLine(R - c, B, L + c, B));
  pts.push(...arc(L, B, c, 0, -90));
  y = B - c;
  for (let i = 0; i < n; i++) {
    pts.push(...sampleLine(L, y, L, y - gap, 4));
    pts.push(...arc(L, y - gap - b, b, 90, -90));
    y -= gap + 2 * b;
  }
  pts.push(...sampleLine(L, y, L, T + c, 4));
  pts.push(...arc(L, T, c, 90, 0));
  return pts;
}

function roughTicket(w, h, o) {
  const base = ticketPoints(w, h);
  const rand = mulberry32(o.seed);
  const amp = 0.9 * o.roughness;
  const boil = (pts) => (o.boil && o.boilSeed !== undefined ? jitter(pts, mulberry32(o.boilSeed), o.boil) : pts);
  return penPath(boil(jitter(base, rand, amp))) + penPath(boil(jitter(base, rand, amp * 1.4)));
}

/* ------------------------------------------------------------------
   Page: sketch everything behind the gate
   ------------------------------------------------------------------ */
let pageReady = false;
function sketchPage() {
  if (pageReady) return;
  pageReady = true;

  // The deck shows two cards each side of the front one, plus one parked
  // out of sight per side: 7 places. With fewer cards than that it deals
  // the set again (same trick as the campaigns deck), so both sides stay
  // full. Copies are made before anything is sketched.
  const deckEl = document.getElementById('mcDeck');
  const originals = Array.from(deckEl.querySelectorAll('.mc-card'));
  deckEl.dataset.count = String(originals.length);
  // whole sets only, so the order still loops 1, 2, 3, 4, 1, 2...
  while (originals.length && deckEl.children.length < 7) {
    originals.forEach((card) => {
      const copy = card.cloneNode(true);
      copy.removeAttribute('id');
      deckEl.append(copy);
    });
  }

  // cards: solid paper fill under the pen outline, so the
  // floating icons behind the page never show through
  const box = (w, h, o) => roughRoundedRect(3, 3, w - 6, h - 6, 12, o);
  document.querySelectorAll('.mc-card').forEach((el) =>
    sketch(el, [{ className: 'mc-fill', gen: box }, { className: 'mc-line', gen: box }], { roughness: 1.3, boil: 0.4 })
  );
  buildDeck();
  document.querySelectorAll('.mc-install').forEach((el) => {
    const url = el.dataset.install;
    if (url) {
      el.href = url;
    } else {
      // no share link pasted in yet
      el.classList.add('is-pending');
      el.setAttribute('aria-disabled', 'true');
      el.textContent = 'Install link coming soon';
    }
    drawablyButton(el, { variant: 'solid' });
  });
  // the promo ticket above the deck: paper fill, pen outline, tear line
  const ticket = document.getElementById('mcTicket');
  if (ticket) {
    const stub = ticket.querySelector('.mc-ticket__stub');
    sketch(
      ticket,
      [
        { className: 'mc-fill', gen: roughTicket },
        { className: 'mc-line', gen: roughTicket },
        { className: 'mc-perf', gen: (w, h) => `M${stub.offsetWidth} ${(h * 0.14).toFixed(1)}L${stub.offsetWidth} ${(h * 0.86).toFixed(1)}` },
      ],
      { roughness: 1.1, boil: 0.4 }
    );
    // circled arrow at the tear-off end: up and to the right, the usual
    // sign for "this opens another site"
    sketch(
      ticket.querySelector('.mc-ticket__go'),
      [
        { className: 'mc-go__ring', gen: (w, h, o) => roughCircle(w / 2, h / 2, Math.min(w, h) / 2 - 3, o) },
        { className: 'mc-go__arrow', gen: (w, h, o) => roughArrow(w * 0.3, h * 0.7, w * 0.69, h * 0.31, o) },
      ],
      { roughness: 1, boil: 0.4 }
    );
  }
}

/* ------------------------------------------------------------------
   Deck: one card at a time. The two before and the two after are
   stacked behind it as faint empty outlines, fanned out to each side. Arrows, left/right keys, a
   sideways swipe or a click on an outline turn it; it loops.
   ------------------------------------------------------------------ */
function buildDeck() {
  const deck = document.getElementById('mcDeck');
  const cards = Array.from(deck.querySelectorAll('.mc-card'));
  const count = document.getElementById('mcCount');
  const n = cards.length;                       // places in the ring, copies included
  const total = Number(deck.dataset.count) || n; // real automations
  const half = n / 2;
  const pad = (v) => String(v).padStart(2, '0');

  // wrap each card's content so it can be clipped and hidden while the
  // card is a side outline: card > body (clip) > inner (natural height)
  const inners = cards.map((card) => {
    const body = document.createElement('div');
    const inner = document.createElement('div');
    body.className = 'mc-card__body';
    inner.className = 'mc-card__inner';
    Array.from(card.children).forEach((child) => {
      if (!child.classList.contains('drawably-svg')) inner.append(child);
    });
    body.append(inner);
    card.append(body);
    return inner;
  });

  // slot of each card relative to the front one: 0 front, -1/-2 the two
  // before it, 1/2 the two after, further out hidden
  let slots = cards.map((_, k) => (k > half ? k - n : k));
  let active = 0;

  // --d is the side (-1 left, 1 right); data-pos is how far back it sits.
  // The CSS turns those into offset, scale, opacity and stacking order.
  function place(card, slot) {
    const depth = Math.min(Math.abs(slot), 3);
    card.style.setProperty('--d', Math.sign(slot));
    card.dataset.pos = ['active', 'side1', 'side2', 'off'][depth];
  }

  // every card takes the front card's height, so the outlines match it
  function measure() {
    const cs = getComputedStyle(cards[active]);
    const h = inners[active].offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    deck.style.setProperty('--h', `${Math.ceil(h)}px`);
  }

  function render() {
    active = slots.indexOf(0);
    cards.forEach((card, k) => {
      const front = slots[k] === 0;
      place(card, slots[k]);
      card.toggleAttribute('inert', !front);
      card.setAttribute('aria-hidden', String(!front));
    });
    count.textContent = `${pad((active % total) + 1)} / ${pad(total)}`;
    measure();
  }

  // step: 1 = next, -1 = previous. A card that falls off one end comes
  // back in from the other: it is parked just outside that end with no
  // transition first, so it never flies across the visible cards.
  function move(step) {
    slots = slots.map((slot, k) => {
      let v = slot - step;
      const wrapped = v > half || v < -half;
      if (wrapped) {
        v += v < 0 ? n : -n;
        const card = cards[k];
        card.style.transition = 'none';
        place(card, v + step);
        void card.offsetWidth;
        card.style.transition = '';
      }
      return v;
    });
    render();
  }
  // after a long card you can be scrolled well past the arrows: bring
  // them back into view so the new card starts from its top
  function keepInView() {
    const nav = document.querySelector('.mc-nav');
    const top = nav.getBoundingClientRect().top;
    // 72px: clear of the fixed back link
    if (top < 72) {
      window.scrollTo({ top: window.scrollY + top - 72, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    }
  }
  const next = () => { move(1); keepInView(); };
  const prev = () => { move(-1); keepInView(); };

  // a click on a card behind the front one brings it forward
  cards.forEach((card, k) => {
    card.addEventListener('click', () => {
      if (slots[k] > 0 && slots[k] <= 2) next();
      if (slots[k] < 0 && slots[k] >= -2) prev();
    });
  });

  window.addEventListener('resize', measure);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);

  // same circled arrow as the gate button
  const arrow = (el, flip) => {
    const s = sketch(
      el,
      [
        // paper fill so the floating icons don't show through the button
        { className: 'mc-fill', gen: (w, h, o) => roughCircle(w / 2, h / 2, Math.min(w, h) / 2 - 4, o) },
        { className: 'mc-go__ring', gen: (w, h, o) => roughCircle(w / 2, h / 2, Math.min(w, h) / 2 - 4, o) },
        { className: 'mc-go__arrow', gen: (w, h, o) => roughArrow(w * (flip ? 0.7 : 0.3), h / 2, w * (flip ? 0.3 : 0.7), h / 2, o) },
      ],
      { roughness: 0.85, boil: 0.7 }
    );
    if (!reduceMotion.matches) el.addEventListener('pointerenter', () => s.resketch());
  };
  arrow(document.getElementById('mcPrev'), true);
  arrow(document.getElementById('mcNext'), false);
  document.getElementById('mcPrev').addEventListener('click', prev);
  document.getElementById('mcNext').addEventListener('click', next);

  document.addEventListener('keydown', (e) => {
    if (main.hidden || e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowRight') next();
    if (e.key === 'ArrowLeft') prev();
  });

  // swipe: mostly sideways and at least 48px
  let startX = 0;
  let startY = 0;
  deck.addEventListener('touchstart', (e) => {
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }, { passive: true });
  deck.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) next();
    else prev();
  }, { passive: true });

  render();
  // transitions switch on after the first layout, so nothing slides at load
  requestAnimationFrame(() => requestAnimationFrame(() => deck.classList.add('is-ready')));
}

function showPage(animate) {
  main.hidden = false;
  document.body.classList.remove('is-locked');
  if (animate) main.classList.add('is-revealing');
  sketchPage();
}

/* ------------------------------------------------------------------
   Posterize time: cut an easing curve into held frames (12 a second),
   returned as a CSS linear() staircase. Used for the pieces' travel so
   it reads as hand animation.
   ------------------------------------------------------------------ */
function cubicBezier(x1, y1, x2, y2) {
  const at = (a, b, t) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
  return (x) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

function posterize(ease, ms, fps = 12) {
  const n = Math.max(2, Math.round((ms / 1000) * fps));
  const stops = [];
  for (let k = 0; k < n; k++) {
    const v = ease(k / (n - 1)).toFixed(4);
    stops.push(`${v} ${((k / n) * 100).toFixed(2)}%`, `${v} ${(((k + 1) / n) * 100).toFixed(2)}%`);
  }
  return `linear(${stops.join(', ')})`;
}

/* ------------------------------------------------------------------
   Gate
   ------------------------------------------------------------------ */
function buildGate() {
  // older browsers without linear() keep the smooth curve from the CSS
  const stepped = posterize(cubicBezier(0.7, 0, 0.2, 1), 1050);
  if (window.CSS && CSS.supports('transition-timing-function', stepped)) {
    gate.style.setProperty('--mc-ease', stepped);
  }

  // pieces: paper fill + heavy brush outline
  const pieceSketches = pieces.map((piece, i) =>
    sketch(
      piece.querySelector('.mc-piece__body'),
      [
        { className: 'mc-piece__fill', gen: (w, h, o) => roughJigsaw(w, EDGES[i], o) },
        { className: 'mc-piece__line', gen: (w, h, o) => roughJigsaw(w, EDGES[i], o) },
      ],
      { roughness: 0.85, boil: 0.7 }
    )
  );

  drawablyInput(document.getElementById('mcCodeWrap'), { roughness: 0.85, boil: 0.7 });

  // the circled arrow from the mockup
  const go = document.getElementById('mcGo');
  const goSketch = sketch(
    go,
    [
      { className: 'mc-go__ring', gen: (w, h, o) => roughCircle(w / 2, h / 2, Math.min(w, h) / 2 - 4, o) },
      { className: 'mc-go__arrow', gen: (w, h, o) => roughArrow(w * 0.3, h / 2, w * 0.7, h / 2, o) },
    ],
    { roughness: 0.85, boil: 0.7 }
  );
  if (!reduceMotion.matches) go.addEventListener('pointerenter', () => goSketch.resketch());

  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const ok = await checkCode(input.value);
    if (ok) {
      try {
        sessionStorage.setItem(UNLOCK_KEY, '1');
      } catch (_) { /* private mode: just don't remember */ }
      await solve(pieceSketches);
    } else {
      wrong();
      busy = false;
    }
  });

  input.addEventListener('input', () => {
    gate.classList.remove('is-wrong');
    hint.textContent = "it's in the DM I sent you";
  });

  // keyboard focus on desktop only: on phones it would pop the keyboard
  // over the pieces before anyone has seen them
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) input.focus();
}

async function checkCode(value) {
  const code = value.trim().toUpperCase();
  if (!code || !window.crypto || !crypto.subtle) return false;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  return hex === CODE_HASH;
}

function wrong() {
  gate.classList.remove('is-wrong');
  void gate.offsetWidth; // restart the shake
  gate.classList.add('is-wrong');
  hint.textContent = 'not quite. check the DM again';
  input.select();
}

// the whole unlock sequence, in the order of the mockup
async function solve(pieceSketches) {
  input.blur();
  gate.classList.add('is-solved'); // 1. the field disappears

  if (reduceMotion.matches) {
    pieces.forEach((p) => (p.style.opacity = '0'));
    showPage(false);
    await wait(420);
    gate.remove();
    return;
  }

  await wait(360);

  // 2. the pieces shake
  pieces.forEach((p) => p.classList.add('is-shaking'));
  await wait(840);

  // 3. ...and move to the centre, forming a 2x2 puzzle. Neighbours
  //    share an edge exactly, so each tab drops into its socket and
  //    the two pen lines read as one.
  const size = pieces[0].offsetWidth;
  const overlap = 0;
  const cx = window.innerWidth / 2;
  const cy = window.innerHeight / 2;
  const cells = [
    [cx - size + overlap / 2, cy - size + overlap / 2], // top left
    [cx - overlap / 2, cy - size + overlap / 2],        // top right
    [cx - size + overlap / 2, cy - overlap / 2],        // bottom left
    [cx - overlap / 2, cy - overlap / 2],               // bottom right
  ];
  const home = pieces.map((p) => p.getBoundingClientRect());
  const seat = cells.map(([x, y], i) => [x - home[i].left, y - home[i].top]);

  pieces.forEach((p, i) => {
    p.style.transitionDelay = `${i * 70}ms`;
    p.classList.remove('is-shaking');
    p.classList.add('is-solving');
    p.style.transform = `translate(${seat[i][0]}px, ${seat[i][1]}px)`;
  });
  await wait(1050 + 3 * 70 + 60);

  // the click as it locks together
  pieces.forEach((p, i) => {
    p.style.transitionDelay = '0ms';
    p.classList.add('is-seated');
    pieceSketches[i].resketch();
  });
  await wait(680);

  // 4. the locked puzzle fades out where it sits...
  pieces.forEach((p) => (p.style.opacity = '0'));
  await wait(760);

  // 5. ...and only then does the page pop up
  gate.remove();
  showPage(true);
  window.scrollTo(0, 0);
}

/* ------------------------------------------------------------------
   Boot
   ------------------------------------------------------------------ */
let unlocked = false;
try {
  unlocked = sessionStorage.getItem(UNLOCK_KEY) === '1';
} catch (_) { /* no storage: always show the gate */ }

if (unlocked) {
  // already solved in this tab: don't make a refresh replay the puzzle
  gate.remove();
  showPage(false);
} else {
  buildGate();
}
