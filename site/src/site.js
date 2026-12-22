// The landing page: a descent through slate's screens, the copy buttons and the install tabs.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* Copy */
for (const b of $$(".copy")) {
  let t;
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(b.dataset.copy);
    } catch {
      const r = document.createRange();
      r.selectNodeContents(b.parentElement.querySelector("code"));
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      return;
    }
    b.classList.remove("done");
    void b.offsetWidth;
    b.classList.add("done");
    clearTimeout(t);
    t = setTimeout(() => b.classList.remove("done"), 1600);
  });
}


/* Install: one agent's setup at a time. Without scripts, every panel shows. */
const agents = $$('.agent-tabs [role="tab"]');
const pickAgent = (t) => {
  for (const o of agents) {
    const on = o === t;
    o.setAttribute("aria-selected", String(on));
    o.tabIndex = on ? 0 : -1;
    document.getElementById(o.getAttribute("aria-controls")).hidden = !on;
  }
};
agents.forEach((t, i) => {
  t.addEventListener("click", () => pickAgent(t));
  t.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = agents[(i + step + agents.length) % agents.length];
    pickAgent(next);
    next.focus();
  });
});
if (agents.length) pickAgent(agents[0]);

/*
 * The descent. `p` is how far down you are, in layers: 0 is the hero, with every screen in one stack; at 1 the first
 * has lifted off and faces you; and so on. Past the last, they all fall back into one stack, on bedrock. Everything on
 * stage is a function of p, the pointer, the scroll speed and, for the first two seconds, the time since the page opened.
 */
const descent = $(".descent");
if (descent && document.documentElement.classList.contains("js")) {
  const STEP = 1.15;
  // The scroll lingers at each screen: DWELL layers' worth of it moves you only CREEP either side.
  const DWELL = 0.75;
  const CREEP = 0.06;
  const live = window.slateLive;
  const slabs = $$(".slab", descent);
  const captions = $$(".caption", descent);
  const links = $$(".core a", descent);
  const stage = $(".stage", descent);
  const rock = $(".rock", descent);
  const word = $(".word", descent);
  const intro = $(".intro", descent);
  const ledges = $(".ledges", descent);
  const rubble = $(".rubble", descent);
  const n = slabs.length;
  const END = n + 1.3;
  const toP = (s) => {
    for (let i = 1; i <= n; i++) {
      const from = i - CREEP + (i - 1) * (DWELL - 2 * CREEP);
      if (s < from) return s - (i - 1) * (DWELL - 2 * CREEP);
      if (s < from + DWELL) return i - CREEP + ((s - from) / DWELL) * 2 * CREEP;
    }
    return s - n * (DWELL - 2 * CREEP);
  };
  const LENGTH = END + n * (DWELL - 2 * CREEP);
  // To a layer's own middle, or anywhere between two.
  const toS = (at) => {
    const i = Math.round(at);
    if (i >= 1 && i <= n && Math.abs(at - i) <= CREEP) return i - CREEP + (i - 1) * (DWELL - 2 * CREEP) + ((at - i + CREEP) / (2 * CREEP)) * DWELL;
    return at + clamp(at > i ? i : i - 1, 0, n) * (DWELL - 2 * CREEP);
  };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = (v) => ((v = clamp(v)), v * v * (3 - 2 * v));
  const mix = (a, b, t) => a + (b - a) * t;
  const arc = (v) => Math.sin(Math.PI * clamp(v));
  // Goes a little past its mark, then settles.
  const over = (v) => ((v = clamp(v) - 1), 1 + 2.1 * v * v * v + 1.1 * v * v);
  let vw, vh, phone, rockH, scale;

  // Headlines come up word by word, the big name letter by letter.
  const heads = captions.map((c) => {
    const h = $("h2", c);
    h.innerHTML = h.textContent.split(" ").map((w) => `<span class="w"><span>${w}</span></span>`).join(" ");
    return $$(".w > span", h);
  });
  word.innerHTML = [...word.textContent].map((l) => `<span>${l}</span>`).join("");
  const letters = $$("span", word);

  // Plates of slate jutting in from the sides, nearer than the rock, so they pass faster; and rubble, nearer than anything.
  const plates = (i, count, heights) =>
    Array.from({ length: count }, (_, k) => `<i style="width:${[62, 100, 78, 44, 88][(k + i) % 5]}%;height:${heights[(k * 3 + i) % 4]}"></i>`).join("");
  ledges.innerHTML = Array.from({ length: 13 }, (_, i) => `<div class="ledge ${i % 2 ? "r" : "l"}" style="top:${90 + i * 82}vh;--tone:var(--edge-${Math.min(4, 1 + Math.floor(i / 3))})">${plates(i, 4, ["20px", "34px", "26px", "16px"])}</div>`).join("");
  const NEAR = 2.7;
  rubble.innerHTML = [0.55, 1.52, 2.52, 3.52, 4.52]
    .map((at, i) => `<div class="ledge ${i % 2 ? "l" : "r"}" style="top:${(30 + at * NEAR * 100).toFixed(0)}vh;--tone:var(--edge-${i})">${plates(i, 5, ["7vh", "11vh", "5vh", "9vh"])}</div>`)
    .join("");

  const measure = () => {
    vw = stage.clientWidth;
    vh = stage.clientHeight;
    phone = vw <= 760;
    const w = Math.max(2400, vw * 1.5);
    scale = w / 2400;
    rockH = 6000 * scale;
    rock.style.width = `${w}px`;
    rock.style.height = `${rockH}px`;
    const size = phone ? Math.min(vw * 0.74, vh * 0.32) : Math.min(vw * 0.6, vh * 1.16);
    stage.style.setProperty("--w", `${size}px`);
    descent.style.height = `${LENGTH * STEP * vh + vh}px`;
  };

  let p = 0;
  let mx = 0;
  let my = 0;
  let tx = 0;
  let ty = 0;
  let speed = 0;
  let quake = 0;
  let clock = 0;
  let landed = 0;
  let near = 0;
  let lean = 0;
  let leaning = false;

  // On opening, the stack drops in from the sky, bottom slab first. `fall` is 1 up there and 0 once it has landed.
  const LAND = (i) => 0.5 + (n - 1 - i) * 0.2;
  const fall = (i) => 1 - clamp((clock - LAND(i) + 0.45) / 0.45) ** 2.4;
  // At the end each slab comes down again, driven by the scroll.
  const HOME = (i) => n + 0.52 + (n - 1 - i) * 0.12;
  const home = (i) => clamp((p - HOME(i) + 0.42) / 0.42);

  const draw = () => {
    const here = Math.round(p);
    const shake = quake * Math.sin(clock * 62) * 9;
    const horizon = Number(descent.dataset.horizon) * scale;
    const start = vh * (phone ? 0.36 : 0.62) - horizon;
    const ground = mix(start, vh - rockH, clamp(p / END));
    rock.style.transform = `translate3d(calc(-50% + ${mx * -14}px), ${ground + shake}px, 0)`;
    word.style.transform = `translate3d(calc(-50% + ${mx * 20}px), ${ground - start}px, 0)`;
    letters.forEach((l, i) => {
      const rise = 1 - over((clock - 0.1 - i * 0.07) / 0.75);
      const sink = ease((p - 0.02 - ((i * 3) % 5) * 0.035) / 0.42);
      l.style.transform = `translate3d(0, ${(rise * 0.75 + sink * 0.95).toFixed(4)}em, 0) rotate(${(sink * (i % 2 ? 16 : -13)).toFixed(2)}deg)`;
    });
    intro.style.transform = `translate3d(0, ${p * vh * -1.1}px, 0)`;
    intro.style.opacity = ease((clock - 1.1) / 0.6) * (1 - ease(p / 0.35));
    ledges.style.transform = `translate3d(${mx * 16}px, ${p * vh * -1.7}px, 0)`;
    rubble.style.transform = `translate3d(${mx * 46}px, ${p * vh * -NEAR}px, 0)`;

    const down = ease((p - 0.1) / 0.8);
    const burst = arc(p / 0.95);
    // The stack pulls wide open and twists as you break the surface, then closes again below.
    const gap = vh * (mix(phone ? 0.03 : 0.052, phone ? 0.026 : 0.05, down) + burst * (phone ? 0.05 : 0.085)) * (1 - quake * 0.22);
    slabs.forEach((el, i) => {
      const t = p - (i + 1);
      const u = clamp((t + 0.86) / 0.66);
      const up = over(u);
      const swing = arc(u);
      const last = i === n - 1;
      const side = i % 2 ? -1 : 1;
      const out = last ? 0 : clamp((t - 0.22) / 0.62) ** 1.7;
      const drop = fall(i);

      const sx = vw * mix(phone ? 0.5 : 0.73, phone ? 0.5 : 0.67, down);
      const sy = vh * mix(phone ? 0.46 : 0.53, phone ? 1 : 1.06, down) + (p < 1 ? (i - clamp(p)) * gap : (i - p) * gap) - drop * vh * 1.25;
      let x = mix(sx, vw * (phone ? 0.5 : 0.665), clamp(up)) - swing * side * vw * (phone ? 0.1 : 0.13) + mx * mix(8 + i * 6, 16, u);
      let y = mix(sy, vh * (phone ? 0.66 : 0.5), up) + my * mix(5 + i * 4, 10, u) + shake * (1 - u);
      let z = swing * 260;
      let rx = mix(56, 3 - my * 6, up) + swing * 16 + speed * 26;
      let ry = mix(drop * 40 * side, (phone ? -5 : -13) + mx * 8, up) + swing * side * 46;
      let rz = mix(-45 + mx * 4 + drop * 70 * side + burst * (i - 1) * -17 + p * 9, 0, up);
      let s = mix(mix(0.6, phone ? 0.95 : 0.84, down), 1, u);

      // Leaving: up and over your head, close enough to touch.
      x += out * side * vw * 0.2;
      y -= out * vh * 1.5;
      z += out * 1150;
      rx -= out * 62;
      rz += out * 24 * side;

      // Under your hand, a screen squares up to you.
      if (here === i + 1) {
        const hold = lean * u * (1 - out);
        rx *= 1 - hold;
        ry *= 1 - hold * 0.85;
        s *= 1 + hold * 0.03;
      }

      let hidden = out >= 1;
      const h = home(i);
      if (p > n + 0.1 && (last || h > 0)) {
        const down2 = last ? ease(h) : h ** 2.2;
        const fx = vw * (phone ? 0.5 : 0.7);
        const fy = vh * (phone ? 0.64 : 0.5) + (i - (n - 1) / 2) * vh * (phone ? 0.034 : 0.062) * (1 - quake * 0.25);
        const from = last ? [x, y, z, rx, ry, rz, s] : [fx - side * vw * 0.22, -vh * 0.75, 500, 20, 50 * side, -45 + 110 * side, 0.9];
        const to = [fx + mx * (6 + i * 5), fy + my * (4 + i * 3) + shake, 0, 56, 0, -45 + mx * 4, 0.72];
        [x, y, z, rx, ry, rz, s] = from.map((v, k) => mix(v, to[k], down2));
        hidden = false;
      }
      el.style.zIndex = n - i;
      el.style.visibility = hidden ? "hidden" : "visible";
      el.style.transform = `translate(-50%, -50%) translate3d(${x}px, ${y}px, 0) perspective(2200px) translateZ(${z}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${s})`;
    });

    captions.forEach((el, i) => {
      const t = p - (i + 1);
      const end = i === captions.length - 1;
      const enter = end ? clamp((p - n - (phone ? 0.94 : 0.62)) / (phone ? 0.24 : 0.36)) : clamp((t + 0.42) / 0.34);
      const leave = end ? 0 : ease((t - 0.18) / 0.2);
      el.style.opacity = 1 - leave;
      el.style.visibility = enter <= 0 || leave >= 1 ? "hidden" : "visible";
      el.style.transform = `translate3d(0, ${(end ? 0 : -t * 110) - leave * vh * 0.18}px, 0)`;
      heads[i].forEach((w, k) => {
        const rise = 1 - over(enter * 1.7 - k * 0.16);
        w.style.transform = `translate3d(0, ${(rise * 115).toFixed(2)}%, 0) rotate(${(rise * 9).toFixed(2)}deg)`;
      });
      for (const e of el.querySelectorAll("p")) e.style.opacity = ease(enter * 2 - 0.9);
    });
    links.forEach((a, i) => a.toggleAttribute("aria-current", here === i + 1));
    stage.classList.toggle("deep", p > 2.45);
    stage.classList.toggle("dusk", p > 2.25);
    stage.classList.toggle("under", p > 0.5 && p < n + 0.5);
  };

  const target = () => clamp(toP(-descent.getBoundingClientRect().top / (STEP * vh)), 0, END);
  let running = false;
  let then = 0;
  const tick = (now) => {
    // Steps are scaled by the frame's length, so it moves the same at 60 and 120 Hz.
    const dt = Math.min(0.05, (now - then) / 1000 || 0.016);
    then = now;
    const k = (rate) => 1 - Math.exp(-rate * dt);
    const goal = target();
    clock += dt;
    p += (goal - p) * k(8);
    speed += (clamp(goal - p, -0.5, 0.5) - speed) * k(9);
    mx += (tx - mx) * k(4.5);
    my += (ty - my) * k(4.5);
    lean += ((leaning ? 1 : 0) - lean) * k(7);
    // Once a screen has settled, its own part begins.
    const at = Math.round(p);
    const settled = at >= 1 && at <= n && Math.abs(p - at) < 0.16;
    near = settled ? near + dt : 0;
    if (!settled) live?.show(-1);
    else if (near > 0.2) live?.show(at - 1);
    // Each slab that lands shakes the ground.
    const down = slabs.filter((_, i) => (p < 1 ? clock > LAND(i) : p > n && home(i) >= 1)).length;
    if (down > landed) quake = 1;
    landed = down;
    quake *= Math.exp(-7 * dt);
    const still = clock > 2 && (!settled || near > 0.2) && Math.abs((leaning ? 1 : 0) - lean) < 0.002 && quake < 0.004 && Math.abs(goal - p) < 0.0004 && Math.abs(speed) < 0.001 && Math.abs(tx - mx) + Math.abs(ty - my) < 0.002;
    if (still) {
      p = goal;
      quake = speed = 0;
    }
    draw();
    running = !still;
    if (running) requestAnimationFrame(tick);
  };
  const wake = () => {
    if (running) return;
    running = true;
    then = performance.now();
    requestAnimationFrame(tick);
  };
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => {
    measure();
    wake();
  });
  if (matchMedia("(hover: hover)").matches)
    addEventListener("pointermove", (e) => {
      tx = (e.clientX / innerWidth) * 2 - 1;
      ty = (e.clientY / innerHeight) * 2 - 1;
      wake();
    });
  const screens = $(".slabs", descent);
  const engage = (on) => {
    leaning = on;
    wake();
  };
  screens.addEventListener("pointerover", (e) => engage(!!e.target.closest(".live")));
  screens.addEventListener("pointerleave", () => engage(false));
  screens.addEventListener("focusin", () => engage(true));
  screens.addEventListener("focusout", () => engage(false));
  const go = (to, behavior) => scrollTo({ top: descent.offsetTop + toS(to) * STEP * vh, behavior });
  for (const a of links)
    a.addEventListener("click", (e) => {
      e.preventDefault();
      history.replaceState(null, "", a.hash);
      go(Number(a.dataset.to), "smooth");
    });
  descent.go = (to) => go(to, "instant");
  measure();
  const first = links.find((a) => a.hash === location.hash);
  if (first) go(Number(first.dataset.to), "instant");
  p = target();
  // The entrance is for people who arrive at the top.
  if (p > 0.3) {
    clock = 3;
    landed = n;
  }
  draw();
  wake();
}
