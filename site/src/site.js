// The landing page's motion: reveals on scroll, copy buttons, the theme switch, the tool inspector, the artifact
// kinds, and the hero, where a small board and a terminal play an agent taking an item to review. Everything runs
// only while it is on screen, and holds still for reduced motion.
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* Reveal on scroll */
const revealer = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("in");
      revealer.unobserve(e.target);
    }
  },
  { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
);
for (const el of $$(".reveal")) revealer.observe(el);

/* Nav: a hairline once the page scrolls, and the section in view underlined */
const nav = $(".nav");
const onScroll = () => nav.classList.toggle("scrolled", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true });
onScroll();
const navLinks = new Map($$(".links a").map((a) => [a.getAttribute("href").slice(1), a]));
const spy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      const a = navLinks.get(e.target.id);
      if (a && e.isIntersecting) {
        for (const l of navLinks.values()) l.classList.toggle("on", l === a);
      }
    }
  },
  { rootMargin: "-45% 0px -50% 0px" },
);
for (const id of navLinks.keys()) {
  const s = document.getElementById(id);
  if (s) spy.observe(s);
}

/* Theme: follows the system until switched, then remembers */
$(".theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const next = dark ? "light" : "dark";
  root.dataset.theme = next;
  try {
    localStorage.setItem("slate-site-theme", next);
  } catch {}
});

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

/* Tools: the inspector reads what agents are told */
const inspector = $(".inspector");
if (inspector) {
  const show = (b) => {
    for (const o of $$(".tool.on")) o.classList.remove("on");
    b.classList.add("on");
    $(".ins-name", inspector).textContent = b.textContent;
    $(".ins-kind", inspector).textContent = b.dataset.kind;
    $(".ins-desc", inspector).textContent = b.dataset.desc;
    inspector.classList.remove("flash");
    void inspector.offsetWidth;
    inspector.classList.add("flash");
  };
  for (const [i, b] of $$(".tool").entries()) {
    b.style.animationDelay = `${Math.min(i * 18, 600)}ms`;
    b.addEventListener("pointerenter", () => show(b));
    b.addEventListener("focus", () => show(b));
    b.addEventListener("click", () => show(b));
  }
  const first = $$(".tool").find((b) => b.textContent === "get_next");
  if (first) first.classList.add("on");
}

/* Count-up for the number of tools */
for (const el of $$(".countup")) {
  const to = Number(el.dataset.to);
  if (reduce || !to) continue;
  el.textContent = "0";
  const io = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    const t0 = performance.now();
    const step = (t) => {
      const p = Math.min(1, (t - t0) / 900);
      el.textContent = String(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  io.observe(el);
}

/* Runs a loop only while its element is on screen and the tab is visible. */
function whileVisible(el) {
  let onScreen = false;
  let waiters = [];
  const ready = () => onScreen && !document.hidden;
  const wake = () => {
    if (!ready()) return;
    for (const w of waiters) w();
    waiters = [];
  };
  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting;
    wake();
  }).observe(el);
  document.addEventListener("visibilitychange", wake);
  return async (ms) => {
    await sleep(ms);
    while (!ready()) await new Promise((r) => waiters.push(r));
  };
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

/* Artifacts: the kinds take turns, each written in as it appears */
const art = $(".art");
if (art) {
  const tabs = $$('[role="tab"]', art);
  const rev = $(".rev b", art);
  const cycle = 4200;
  art.style.setProperty("--cycle", `${cycle}ms`);
  for (const t of tabs) t.insertAdjacentHTML("beforeend", '<span class="fill" aria-hidden="true"></span>');
  let n = 3;
  let token = 0;
  const select = (t, write = true) => {
    for (const o of tabs) {
      o.setAttribute("aria-selected", String(o === t));
      $(".fill", o).classList.remove("run");
    }
    art.dataset.kind = t.dataset.kind;
    art.classList.remove("write");
    void art.offsetWidth;
    if (write && !reduce) {
      art.classList.add("write");
      $(".fill", t).classList.add("run");
      rev.textContent = String(++n);
      rev.classList.remove("bump");
      void rev.offsetWidth;
      rev.classList.add("bump");
    }
  };
  const wait = whileVisible(art);
  const run = async (from) => {
    const me = ++token;
    let i = from;
    for (;;) {
      await wait(cycle);
      if (me !== token) return;
      i = (i + 1) % tabs.length;
      select(tabs[i]);
    }
  };
  tabs.forEach((t, i) =>
    t.addEventListener("click", () => {
      select(t);
      if (!reduce) run(i);
    }),
  );
  select(tabs[0], false);
  if (!reduce) {
    $(".fill", tabs[0]).classList.add("run");
    run(0);
  }
}

/* Hero: you put SLT-42 first, an agent takes it to review, you check it and move it to done. The board follows. */
const stage = $(".stage");
if (stage) {
  const board = $(".board", stage);
  const hand = $(".hand", stage);
  const lines = $(".term-lines", stage);
  const card = $('[data-key="SLT-42"]', board);
  const claim = $(".claim", card);
  const sha = $(".sha", card);
  const col = (name) => $(`[data-col="${name}"]`, board);
  const counts = () => {
    for (const c of $$(".col", board)) {
      const n = $(".n", c);
      const v = String($$(".card", c).length);
      if (n.textContent !== v) {
        n.textContent = v;
        n.classList.remove("bump");
        void n.offsetWidth;
        n.classList.add("bump");
      }
    }
  };
  const line = (kind, html) => {
    const li = document.createElement("li");
    li.className = `l-${kind}`;
    const bullet = { you: ">", tool: "●", res: "", work: "✻", ok: "✓" }[kind] ?? "";
    li.innerHTML = kind === "res" ? `<span class="t">⎿ ${html}</span>` : `<span class="b">${bullet}</span><span class="t">${html}</span>`;
    lines.append(li);
    while (lines.children.length > 12) lines.firstElementChild.remove();
    return li;
  };
  // FLIP: every card is measured, the one moved lifts and travels, the others close the gap.
  const move = (to, where = "start", lift = true, ms = 820) => {
    const all = $$(".card", board);
    const before = new Map(all.map((c) => [c, c.getBoundingClientRect()]));
    const dest = $(".cards", col(to));
    if (where === "start") dest.prepend(card);
    else dest.append(card);
    counts();
    if (reduce) return;
    for (const c of all) {
      const a = before.get(c);
      const b = c.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (!dx && !dy) continue;
      if (c === card && lift) {
        card.classList.add("lifted");
        card
          .animate(
            [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 14}px) scale(1.04) rotate(-1.2deg)`, offset: 0.45 },
              { transform: "none" },
            ],
            { duration: ms, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
          )
          .finished.then(() => card.classList.remove("lifted"));
      } else {
        c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 450, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
      }
    }
  };
  // Your hand: it points at the card, picks it up, and carries it with the same easing as the card.
  // Layout offsets, not client rects: a card in flight still reports where it came from.
  const point = (el, ms) => {
    hand.style.transition = `transform ${ms}ms cubic-bezier(0.2, 0.7, 0.2, 1), opacity 250ms ease-out`;
    hand.style.transform = `translate(${el.offsetLeft + Math.min(56, el.offsetWidth * 0.4)}px, ${el.offsetTop + el.offsetHeight * 0.55}px)`;
  };
  const drag = async (to, where, wait) => {
    point(card, 650);
    hand.classList.add("on");
    await wait(800);
    hand.classList.add("press");
    card.classList.add("lifted");
    await wait(220);
    move(to, where, true, 760);
    point(card, 760);
    await wait(820);
    hand.classList.remove("press");
    await wait(450);
    hand.classList.remove("on");
  };
  const doneShown = () => getComputedStyle(col("done")).display !== "none";
  const target = async (name, ms = 700) => {
    col(name).classList.add("target");
    await sleep(ms);
    col(name).classList.remove("target");
  };
  const type = async (el, text, wait) => {
    const caret = document.createElement("span");
    caret.className = "caret";
    el.append(caret);
    for (const ch of text) {
      caret.before(ch);
      await wait(55 + Math.random() * 50);
    }
    await wait(350);
    caret.remove();
  };

  const finalState = () => {
    claim.classList.add("on");
    sha.textContent = "3f9c2a1";
    sha.classList.add("on");
    move("review", "start", false);
    line("you", "/slate:work");
    line("tool", "<strong>get_next</strong>");
    line("res", "SLT-42 Import board files from the repository");
    line("tool", "<strong>claim_item</strong> SLT-42");
    line("tool", "<strong>move_item</strong> SLT-42 → In motion");
    line("tool", "<strong>git commit</strong> … slate: SLT-42");
    line("tool", "<strong>move_item</strong> SLT-42 → To test, commit 3f9c2a1");
    line("ok", "SLT-42 is in To test. Over to you.");
  };

  if (reduce) finalState();
  else {
    const wait = whileVisible(stage);
    (async () => {
      for (;;) {
        await wait(900);
        // You put SLT-42 first.
        await drag("backlog", "start", wait);
        await wait(400);

        const you = line("you", "");
        await type($(".t", you), "/slate:work", wait);
        await wait(500);

        line("tool", "<strong>get_next</strong>");
        await wait(650);
        line("res", "SLT-42 Import board files from the repository");
        card.classList.add("active");
        await wait(1100);

        line("tool", "<strong>claim_item</strong> SLT-42");
        await wait(450);
        claim.classList.add("on");
        await wait(1000);

        line("tool", "<strong>move_item</strong> SLT-42 → In motion");
        target("doing");
        await wait(300);
        move("doing", "end");
        card.classList.remove("active");
        await wait(900);

        card.classList.add("working");
        line("work", "Editing src/import.ts, test/import.test.ts");
        await wait(1700);
        line("res", "Tests pass: 14");
        await wait(1500);
        card.classList.remove("working");

        line("tool", '<strong>git commit</strong> -m "feat: import board files" … <strong>slate: SLT-42</strong>');
        await wait(600);
        line("res", "[slate/SLT-42 3f9c2a1]");
        sha.textContent = "3f9c2a1";
        sha.classList.add("on");
        await wait(1200);

        line("tool", "<strong>move_item</strong> SLT-42 → To test, commit 3f9c2a1");
        target("review");
        await wait(300);
        move("review", "start");
        await wait(900);
        line("ok", "SLT-42 is in To test. Over to you.");
        await wait(2200);

        // You check it, and it is done. On a phone, Done is off screen, so the card is marked done where it is.
        if (doneShown()) {
          await drag("done", "start", wait);
          claim.classList.remove("on");
        }
        card.classList.add("done");
        await wait(3200);

        // Back to the start, quietly: SLT-42 second in the backlog again.
        for (const li of lines.children) li.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" });
        await wait(320);
        lines.replaceChildren();
        claim.classList.remove("on");
        sha.classList.remove("on");
        card.classList.remove("done");
        $(".cards", col("backlog")).firstElementChild.after(card);
        counts();
        card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400 });
      }
    })();
  }
}
