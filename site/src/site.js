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
 * has lifted off and faces you; and so on. Everything on stage is a function of p and the pointer.
 */
const descent = $(".descent");
if (descent && document.documentElement.classList.contains("js")) {
  const STEP = 1.2;
  const slabs = $$(".slab", descent);
  const captions = $$(".caption", descent);
  const links = $$(".core a", descent);
  const stage = $(".stage", descent);
  const rock = $(".rock", descent);
  const word = $(".word", descent);
  const intro = $(".intro", descent);
  const ledges = $(".ledges", descent);
  const n = slabs.length;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = (v) => ((v = clamp(v)), v * v * (3 - 2 * v));
  const mix = (a, b, t) => a + (b - a) * t;
  let vw, vh, phone, rockH, scale;

  // Plates of slate jutting in from the sides, nearer than the screens, so they pass faster.
  ledges.innerHTML = Array.from({ length: 9 }, (_, i) => {
    const left = i % 2 === 0;
    const plates = Array.from({ length: 4 }, (_, k) => `<i style="width:${[62, 100, 78, 44][(k + i) % 4]}%;height:${[20, 34, 26, 16][(k * 3 + i) % 4]}px"></i>`).join("");
    return `<div class="ledge ${left ? "l" : "r"}" style="top:${90 + i * 74}vh;--tone:var(--edge-${Math.min(4, 1 + Math.floor(i / 2))})">${plates}</div>`;
  }).join("");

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
    descent.style.height = `${(n + 0.45) * STEP * vh + vh}px`;
  };

  let p = 0;
  let mx = 0;
  let my = 0;
  let tx = 0;
  let ty = 0;
  let opened = 0;
  const draw = () => {
    const at = clamp(p, 0, 1);
    // The ground starts with its surface low on the screen and ends with its floor at the bottom.
    const horizon = Number(descent.dataset.horizon) * scale;
    const start = vh * (phone ? 0.36 : 0.62) - horizon;
    rock.style.transform = `translate3d(calc(-50% + ${mx * -10}px), ${mix(start, vh - rockH, clamp(p / (n + 0.45)))}px, 0)`;
    word.style.transform = `translate3d(calc(-50% + ${mx * 14}px), ${p * vh * -0.42}px, 0)`;
    intro.style.transform = `translate3d(0, ${p * vh * -0.9}px, 0)`;
    intro.style.opacity = 1 - ease(p / 0.45);
    ledges.style.transform = `translate3d(0, ${p * vh * -1.35}px, 0)`;

    const down = ease(p / 0.9);
    const gap = mix(phone ? 24 : vh * 0.05, phone ? 22 : vh * 0.05, down) * opened;
    slabs.forEach((el, i) => {
      const t = p - (i + 1);
      const up = ease((t + 0.82) / 0.62);
      const out = i === n - 1 ? 0 : ease((t - 0.24) / 0.7);
      const k = i - p;
      const sx = mix(vw * (phone ? 0.5 : 0.73), vw * (phone ? 0.5 : 0.67), down);
      const sy = mix(vh * (phone ? 0.46 : 0.53), vh * (phone ? 1.0 : 1.06), down) + (p < 1 ? i * gap - at * gap : k * gap);
      const fx = vw * (phone ? 0.5 : 0.665);
      const fy = vh * (phone ? 0.66 : 0.5);
      const x = mix(sx, fx, up) + mx * mix(6 + i * 5, 12, up);
      const y = mix(mix(sy, fy, up), -vh * 0.75, out) + my * mix(4 + i * 3, 8, up);
      const rx = mix(56, 3 - my * 4, up) + out * 26;
      const ry = mix(0, (phone ? -5 : -13) + mx * 5, up);
      const rz = mix(-45 + mx * 3, 0, up) + out * 9;
      const s = mix(mix(phone ? 0.6 : 0.6, phone ? 0.95 : 0.84, down), 1, up);
      el.style.zIndex = n - i;
      el.style.visibility = out >= 1 ? "hidden" : "visible";
      el.style.transform = `translate(-50%, -50%) translate3d(${x}px, ${y}px, 0) perspective(2200px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${s})`;
    });
    captions.forEach((el, i) => {
      const t = p - (i + 1);
      const show = ease((t + 0.42) / 0.24) * (1 - ease((t - (i === n - 1 ? 9 : 0.2)) / 0.22));
      el.style.opacity = show;
      el.style.visibility = show < 0.01 ? "hidden" : "visible";
      el.style.transform = `translate3d(0, ${-t * 90}px, 0)`;
    });
    const here = Math.round(p);
    links.forEach((a, i) => a.toggleAttribute("aria-current", here === i + 1));
    stage.classList.toggle("deep", p > 2.45);
    stage.classList.toggle("dusk", p > 1.6);
    stage.classList.toggle("under", p > 0.5);
  };

  const target = () => clamp(-descent.getBoundingClientRect().top / (STEP * vh), 0, n + 0.45);
  let running = false;
  const tick = () => {
    const goal = target();
    p += (goal - p) * 0.13;
    mx += (tx - mx) * 0.07;
    my += (ty - my) * 0.07;
    opened += (1 - opened) * 0.045;
    const still = Math.abs(goal - p) < 0.0004 && Math.abs(tx - mx) + Math.abs(ty - my) < 0.002 && opened > 0.999;
    if (still) p = goal;
    draw();
    running = !still;
    if (running) requestAnimationFrame(tick);
  };
  const wake = () => {
    if (running) return;
    running = true;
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
  const go = (to, behavior) => scrollTo({ top: descent.offsetTop + to * STEP * vh, behavior });
  for (const a of links)
    a.addEventListener("click", (e) => {
      e.preventDefault();
      history.replaceState(null, "", a.hash);
      go(Number(a.dataset.to), "smooth");
    });
  measure();
  const first = links.find((a) => a.hash === location.hash);
  if (first) go(Number(first.dataset.to), "instant");
  p = target();
  wake();
}
