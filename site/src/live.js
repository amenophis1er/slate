/*
 * The living parts of the five screens: what moves when a screen settles, and what a visitor can do there. One real
 * card, SLT-91, runs through all of them, so its status is shared: move it on the board and the item shows it, mark it
 * done and the roadmap counts it. Each is drawn over the screenshot at the app's own size (1440 wide, 390 on phones)
 * and scaled to the slab. site.js says which screen the visitor has reached.
 */
window.slateLive = (() => {
  const root = document.querySelector(".slabs");
  if (!root) return null;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const small = matchMedia("(max-width: 760px)");
  const MILESTONES = __MILESTONES__;
  const el = (html) => {
    const t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ICON = {
    backlog: '<circle cx="8" cy="8" r="6.2" stroke-dasharray="2.4 2.4"/>',
    planned: '<circle cx="8" cy="8" r="6.2" stroke-dasharray="4 1.6"/>',
    motion: '<circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/>',
    review: '<circle cx="8" cy="8" r="6.2"/><path d="M8 4.6V8.4h2.6"/>',
    done: '<circle cx="8" cy="8" r="6.2"/><path d="m5.4 8.2 1.8 1.8 3.5-3.8"/>',
    commit: '<circle cx="8" cy="8" r="2.4"/><path d="M1.5 8h4M10.4 8h4"/>',
    check: '<path d="m3 8.5 3.2 3.2L13 4.8"/>',
    back: '<path d="M6 3 2.6 6.4 6 9.8M3 6.4h6.4a3.4 3.4 0 0 1 0 6.8H7"/>',
    chevron: '<path d="m6 3.5 4.5 4.5L6 12.5"/>',
  };
  const icon = (n) => `<svg class="ic ic-${n}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
  const COLUMNS = [["backlog", "Backlog", 7], ["planned", "Planned", 0], ["motion", "In motion", 0], ["review", "To test", 0], ["done", "Done", 78]];
  const NAME = Object.fromEntries(COLUMNS);

  /* The card */
  let status = calm ? "review" : "backlog";
  const watchers = [];
  const setStatus = (next) => {
    if (next === status) return;
    status = next;
    for (const w of watchers) w(next);
  };
  const chip = document.querySelector(".follow");
  const drawChip = () => {
    if (!chip) return;
    chip.dataset.status = status;
    chip.innerHTML = `${icon(status)}<b>SLT-91</b><span>${NAME[status]}</span>`;
  };
  watchers.push(drawChip);
  drawChip();

  const slabs = [...root.querySelectorAll(".slab")];
  const lives = slabs.map((slab, i) => {
    const live = el(`<div class="live ${i < 2 ? "day" : "night"}" role="group" aria-label="${["The board", "The item", "The roadmap", "The drawing", "The map"][i]}, to try"></div>`);
    slab.querySelector("picture").after(live);
    return live;
  });
  const fit = () => slabs.forEach((s) => s.style.setProperty("--k", s.offsetWidth / (small.matches ? 390 : 1440)));
  new ResizeObserver(fit).observe(slabs[0]);
  fit();

  // A place on a screen, in the screen's own pixels, whatever the slab's size and tilt.
  const spot = (e, live) => {
    const r = live.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * live.offsetWidth, y: ((e.clientY - r.top) / r.height) * live.offsetHeight };
  };
  const place = (node, live) => {
    let x = 0;
    let y = 0;
    for (let n = node; n && n !== live; n = n.offsetParent) {
      x += n.offsetLeft - (n === node ? 0 : n.scrollLeft);
      y += n.offsetTop - (n === node ? 0 : n.scrollTop);
    }
    return { x, y };
  };

  // Each screen's part is a run of steps. Leaving, or touching the screen, stops it where the story ends up.
  class Stop extends Error {}
  const part = (play, finish) => {
    let run = 0;
    let state = "waiting";
    return {
      async start() {
        if (state !== "waiting") return;
        state = "playing";
        const me = ++run;
        const wait = (ms) => new Promise((ok, no) => setTimeout(() => (me === run ? ok() : no(new Stop())), ms));
        try {
          await play(wait);
          state = "over";
        } catch (e) {
          if (!(e instanceof Stop)) throw e;
        }
      },
      end() {
        if (state === "over") return;
        state = "over";
        run++;
        finish();
      },
    };
  };

  /* 1. The board */
  const board = (() => {
    const live = lives[0];
    const CARDS = {
      backlog: [["SLT-23", "Homebrew tap for install and upgrade on macOS", "release"], ["SLT-75", "Design editor: draw on a frame (pen, shapes)", "artifacts +2"], ["SLT-91", "Cards can point to artifacts: an artifact ref, and SLT-A3 keys linked in details", "artifacts +3"], ["SLT-85", "Agents see HTML frames: slate draws them with headless Chromium", ""], ["SLT-87", "Flaky: sheet e2e sometimes saves extra rows after Row inserts", "flaky"]],
      planned: [["SLT-53", "PR status for `pr` refs via `gh`", "git +1"]],
      motion: [["SLT-90", "Landing page at slate.amenophis.dev", "site +1"]],
      review: [["SLT-84", "Settings in tabs, and an Agents help page", ""], ["SLT-86", "An artifact page sometimes opens blank until a reload", ""], ["SLT-88", "Documents look like a sheet of paper", ""], ["SLT-93", "Artifact bar: one line of facts, one action per kind, the rest under ⋯", "artifacts +1"], ["SLT-95", "An agent exports an artifact to a file", "artifacts +1"]],
      done: [["SLT-31", "M0 Core: store, migrations, services, ordering, links, cwd resolution", "core"], ["SLT-32", "M1 MCP first: tools, resources, prompts, stdio proxy with auto-start", "mcp +1"], ["SLT-33", "M2 Server and UI: REST, SSE, board, drawer, roadmap, settings", "server +1"], ["SLT-34", "M3 Service and packaging: lifecycle, launchd/systemd, upgrade, doctor, single bundle", "cli"]],
    };
    const wrap = el(`<div class="lb"><div class="lb-cols">${COLUMNS.map(
      ([k, name]) => `<section class="lb-col" data-k="${k}"><h3>${icon(k)}<span>${name}</span> <small></small></h3><div class="lb-list">${CARDS[k]
        .map(([key, title, tag]) => `<button type="button" class="lb-card" data-key="${key}"><small>${key}</small><b>${title}</b>${tag ? `<em>${tag}</em>` : ""}</button>`)
        .join("")}</div></section>`,
    ).join("")}</div></div>`);
    const cursor = el('<div class="lb-cursor" aria-hidden="true"><svg width="20" height="22" viewBox="0 0 20 22"><path d="M2 2l5.5 17 3-7 7-2.6z"/></svg><span></span></div>');
    live.append(wrap, cursor);
    const scroller = wrap.querySelector(".lb-cols");
    const cols = [...wrap.querySelectorAll(".lb-col")];
    const lists = cols.map((c) => c.querySelector(".lb-list"));
    const hero = wrap.querySelector('[data-key="SLT-91"]');
    const count = () =>
      cols.forEach((c, i) => {
        c.querySelector("small").textContent = COLUMNS[i][2] + lists[i].children.length;
        for (const card of lists[i].children) card.setAttribute("aria-label", `${card.dataset.key}, ${card.querySelector("b").textContent}. In ${COLUMNS[i][1]}. Press to move it on.`);
      });
    const put = (card, k, at = 0, ms = 620) => {
      const list = lists[COLUMNS.findIndex(([c]) => c === k)];
      const all = [...wrap.querySelectorAll(".lb-card")];
      const before = calm ? null : new Map(all.map((c) => [c, place(c, live)]));
      const had = document.activeElement === card;
      list.insertBefore(card, [...list.children].filter((c) => c !== card)[at] ?? null);
      if (had) card.focus({ preventScroll: true });
      count();
      if (!before) return;
      for (const c of all) {
        const a = before.get(c);
        const b = place(c, live);
        if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 1) continue;
        const own = c === card;
        const lift = own ? [{ transform: `translate(${(a.x - b.x) * 0.5}px, ${(a.y - b.y) * 0.5 - 14}px) rotate(-3deg)`, boxShadow: "0 18px 30px rgb(10 30 24 / .25)" }] : [];
        c.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, ...lift, { transform: "none" }], { duration: own ? ms : 320, easing: "cubic-bezier(.3,.7,.2,1)" });
      }
      const list2 = list.parentElement;
      if (list2 && card === hero) list2.animate([{ background: "var(--sel)" }, {}], { duration: 1100 });
    };
    const reveal = (k) => {
      const c = cols[COLUMNS.findIndex(([x]) => x === k)];
      scroller.scrollTo({ left: c.offsetLeft - scroller.offsetLeft - 6, behavior: calm ? "auto" : "smooth" });
    };
    // Follows the card's status when another screen changes it.
    watchers.push((k) => {
      if (hero.closest(".lb-col").dataset.k !== k) put(hero, k);
    });
    count();
    const drop = (card, k, at) => {
      put(card, k, at, 260);
      if (card === hero) setStatus(k);
    };
    const step = (card, by) => {
      const i = cols.indexOf(card.closest(".lb-col"));
      const to = by === 0 ? (i + 1) % cols.length : clamp(i + by, 0, cols.length - 1);
      if (to === i) return;
      drop(card, COLUMNS[to][0], 0);
      if (small.matches) reveal(COLUMNS[to][0]);
    };
    let dragged = false;
    wrap.addEventListener("click", (e) => {
      const card = e.target.closest(".lb-card");
      if (card && !dragged) step(card, 0);
      dragged = false;
    });
    wrap.addEventListener("keydown", (e) => {
      const card = e.target.closest(".lb-card");
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!card || !by) return;
      e.preventDefault();
      step(card, by);
    });
    wrap.addEventListener("pointerdown", (e) => {
      const card = e.target.closest(".lb-card");
      dragged = false;
      if (!card || e.pointerType !== "mouse" || e.button) return;
      const from = spot(e, live);
      const home = place(card, live);
      let ghost = null;
      let target = null;
      const move = (ev) => {
        const at = spot(ev, live);
        if (!ghost) {
          if (Math.hypot(at.x - from.x, at.y - from.y) < 5) return;
          dragged = true;
          ghost = card.cloneNode(true);
          ghost.className = "lb-card lb-ghost";
          ghost.style.width = `${card.offsetWidth}px`;
          live.append(ghost);
          card.classList.add("lb-gone");
        }
        ghost.style.transform = `translate(${home.x + at.x - from.x}px, ${home.y + at.y - from.y}px) rotate(${clamp((ev.movementX || 0) * 0.5, -5, 5)}deg)`;
        const i = clamp(cols.findIndex((c) => at.x < place(c, live).x + c.offsetWidth + 6), -1, 4);
        const k = i < 0 ? 4 : i;
        const rest = [...lists[k].children].filter((c) => c !== card);
        const y = rest.findIndex((c) => at.y < place(c, live).y + c.offsetHeight / 2);
        target = { k, at: y < 0 ? rest.length : y };
        cols.forEach((c, n) => c.classList.toggle("lb-over", n === k));
      };
      const up = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        for (const c of cols) c.classList.remove("lb-over");
        card.classList.remove("lb-gone");
        ghost?.remove();
        if (target) drop(card, COLUMNS[target.k][0], target.at);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
    const point = (who, node, dx, dy) => {
      const p = place(node, live);
      cursor.dataset.who = who;
      cursor.lastElementChild.textContent = who;
      cursor.style.transform = `translate(${p.x + dx}px, ${p.y + dy}px)`;
      cursor.style.opacity = 1;
    };
    const hide = () => (cursor.style.opacity = 0);
    return part(
      async (wait) => {
        await wait(350);
        point("You", hero, 150, 40);
        await wait(800);
        put(hero, "backlog", 0);
        point("You", hero, 150, 40);
        await wait(1100);
        hide();
        await wait(300);
        point("Agent", hero, 120, 50);
        await wait(700);
        if (small.matches) reveal("motion");
        setStatus("motion");
        point("Agent", hero, 120, 50);
        await wait(900);
        hide();
      },
      () => {
        hide();
        if (status === "backlog") setStatus("motion");
      },
    );
  })();

  /* 2. The item */
  const item = (() => {
    const live = lives[1];
    const COMMITS = [["e527b9d", "feat: cards point to artifacts: an artifact ref from any card, keys linked in markdown, and Linked from on the artifact"], ["83b9a6e", "fix: refs given together keep their order"]];
    const box = el(`<div class="li">
      <h3>Cards can point to artifacts: an artifact ref, and SLT-A3 keys linked in details</h3>
      <div class="li-act"></div>
      <dl><div><dt>Status</dt><dd class="li-status"></dd></div><div><dt>Milestone</dt><dd>No milestone</dd></div><div><dt>Priority</dt><dd>Medium</dd></div></dl>
      <h4>Commits <small>0</small></h4>
      <ol class="li-commits"></ol>
      <h4>Done when</h4>
      <ul><li>An agent can file a card that points to an artifact, and the card opens it.</li><li><code>SLT-A3</code> typed in details is a link.</li><li>The artifact page shows every card that refers to it.</li><li>e2e covers all three.</li></ul>
    </div>`);
    live.append(box);
    const act = box.querySelector(".li-act");
    const list = box.querySelector(".li-commits");
    const tally = box.querySelector("h4 small");
    let again = 0;
    const draw = () => {
      box.querySelector(".li-status").innerHTML = `${icon(status)}${NAME[status]}`;
      const had = act.contains(document.activeElement);
      act.dataset.status = status;
      act.innerHTML =
        status === "review"
          ? `<button type="button" class="li-done">${icon("check")}Mark done</button><button type="button" class="li-back">${icon("back")}Send back</button>`
          : status === "done"
            ? `<p class="li-over" tabindex="-1">${icon("done")}Done. The roadmap has it.</p>`
            : status === "motion"
              ? '<p class="li-busy" tabindex="-1"><i></i>An agent is working on it</p>'
              : `<p>${icon(status)}Waiting its turn</p>`;
      if (had) act.querySelector("button, p")?.focus({ preventScroll: true });
    };
    const land = (n) => {
      while (list.children.length < n) {
        const [sha, text] = COMMITS[list.children.length];
        list.append(el(`<li>${icon("commit")}<code>${sha}</code><span>${text}</span></li>`));
      }
      tally.textContent = list.children.length;
    };
    watchers.push(draw);
    draw();
    if (calm) land(2);
    act.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      clearTimeout(again);
      if (b.className === "li-done") return setStatus("done");
      setStatus("motion");
      again = setTimeout(() => status === "motion" && setStatus("review"), 2200);
    });
    return part(
      async (wait) => {
        setStatus("motion");
        await wait(900);
        land(1);
        await wait(1100);
        land(2);
        await wait(1000);
        setStatus("review");
      },
      () => {
        land(2);
        if (status !== "done") setStatus("review");
      },
    );
  })();

  /* 3. The roadmap */
  const roadmap = (() => {
    const live = lives[2];
    const box = el(`<div class="lr">
      <p class="lr-sum">slate · <b class="lr-n"></b> of 101 done · <strong>Later</strong> has 2 items left</p>
      <div class="lr-list">${Object.entries(MILESTONES)
        .map(
          ([name, items], i) => `<section style="--i:${i}"><span class="lr-dot">${icon("check")}</span><h3>${name}<small>${items.length} of ${items.length} done</small></h3><div class="lr-bar"><i></i></div>
          <button type="button" aria-expanded="false">${icon("chevron")}<span>Show ${items.length} completed</span></button><div class="lr-fold"><ul>${items.map((t) => `<li>${icon("done")}${t}</li>`).join("")}</ul></div></section>`,
        )
        .join("")}</div>
      <aside><h3>Project progress <b class="lr-pct"></b></h3>
        <div class="lr-all"><i class="d"></i><i class="m"></i><i class="r"></i></div>
        <ul><li class="d">Done<b></b></li><li class="m">In motion<b></b></li><li class="r">Ready to check<b></b></li><li class="n">Not started<b></b></li></ul>
        <p class="lr-new">${icon("done")}<span><b>SLT-91</b> Cards can point to artifacts</span></p></aside>
    </div>`);
    live.append(box);
    // What the screen beneath showed: 82 done, 1 in motion, 6 to check (SLT-91 among them), 12 not started.
    const base = { d: 82, m: 1, r: 5, n: 12 };
    const GROUP = { backlog: "n", planned: "n", motion: "m", review: "r", done: "d" };
    const draw = () => {
      const now = { ...base };
      now[GROUP[status]]++;
      box.querySelector(".lr-n").textContent = now.d;
      box.querySelector(".lr-pct").textContent = `${Math.round((now.d / 101) * 100)}%`;
      for (const k of "dmrn") {
        const b = box.querySelector(`aside li.${k} b`);
        if (b.textContent !== String(now[k])) {
          b.textContent = now[k];
          if (!calm) b.animate([{ transform: "translateY(60%)", opacity: 0 }, {}], { duration: 380, easing: "ease-out" });
        }
        const bar = box.querySelector(`.lr-all .${k}`);
        if (bar) bar.style.width = `${(now[k] / 101) * 100}%`;
      }
      box.classList.toggle("lr-has", status === "done");
    };
    watchers.push(draw);
    draw();
    if (calm) box.classList.add("lr-grown");
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const open = b.getAttribute("aria-expanded") !== "true";
      for (const o of box.querySelectorAll("button")) {
        const on = o === b && open;
        o.setAttribute("aria-expanded", on);
        o.lastElementChild.textContent = o.lastElementChild.textContent.replace(/^\w+/, on ? "Hide" : "Show");
      }
      // Once it has unfolded, bring the whole of it into the window.
      const list = box.querySelector(".lr-list");
      const section = b.parentElement;
      setTimeout(() => {
        const past = section.offsetTop + section.offsetHeight - list.clientHeight;
        list.scrollTo({ top: open ? Math.max(0, Math.min(section.offsetTop, past)) : 0, behavior: calm ? "auto" : "smooth" });
      }, calm ? 0 : 330);
    });
    return part(
      async (wait) => {
        await wait(150);
        box.classList.add("lr-grown");
        await wait(1300);
        setStatus("done");
      },
      () => {
        box.classList.add("lr-grown");
        setStatus("done");
      },
    );
  })();

  // Two drawings share this: boxes, the lines between them, and where each line meets its box.
  const edge = (n, tx, ty) => {
    const dx = tx - n.x;
    const dy = ty - n.y;
    const w = n.w / 2 + 6;
    const h = n.h / 2 + 6;
    const t = n.shape === "oval" ? 1 / Math.hypot(dx / w, dy / h) : n.shape === "diamond" ? 1 / (Math.abs(dx) / w + Math.abs(dy) / h) : Math.min(w / Math.abs(dx || 1e-6), h / Math.abs(dy || 1e-6));
    return [n.x + dx * t, n.y + dy * t];
  };

  /* 4. The drawing */
  const canvas = (() => {
    const live = lives[3];
    const WIDE = { agent: [173, 170, 180, 70], tools: [463, 170, 200, 70], service: [773, 170, 220, 70], db: [1083, 170, 200, 92], events: [773, 374, 220, 120], tab: [463, 374, 200, 70], you: [173, 374, 180, 70], api: [463, 549, 200, 70] };
    const TALL = { agent: [82, 96, 104, 46], tools: [262, 96, 104, 46], service: [262, 186, 128, 46], db: [82, 186, 112, 62], events: [262, 288, 128, 82], tab: [82, 288, 112, 46], you: [82, 390, 104, 46], api: [262, 390, 104, 46] };
    const TEXT = { agent: "Agent", tools: "MCP tools", service: "Artifact service", db: "SQLite|revisions", events: "Event|stream", tab: "Artifacts tab", you: "You", api: "HTTP API" };
    const SHAPE = { db: "oval", events: "diamond" };
    const FILL = { agent: "#e7edff", tab: "#e7edff", service: "#fff0e2" };
    const LINKS = [["agent", "tools"], ["tools", "service"], ["service", "db"], ["service", "events", "after commit"], ["events", "tab", "refetch"], ["you", "tab"], ["tab", "api", "your edits"]];
    let seed = 7;
    const j = (a) => {
      seed = (seed * 16807) % 2147483647;
      return (seed / 2147483647 - 0.5) * 2 * a;
    };
    const stroke = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${(x + j(1.3)).toFixed(1)} ${(y + j(1.3)).toFixed(1)}`).join("");
    const outline = (n) => {
      const w = n.w / 2;
      const h = n.h / 2;
      if (n.shape === "oval") return stroke(Array.from({ length: 41 }, (_, i) => [Math.cos((i / 38) * 6.283 - 1) * w, Math.sin((i / 38) * 6.283 - 1) * h])).replace(/(\.\d)L/g, "$1L");
      const c = n.shape === "diamond" ? [[0, -h], [w, 0], [0, h], [-w, 0], [0, -h]] : [[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]];
      return stroke(c) + stroke(c);
    };
    const note = el('<span class="lc-note"><b>SLT-91</b></span>');
    live.append(note);
    let svg;
    let nodes;
    const lines = () =>
      LINKS.forEach(([a, b, label], i) => {
        const A = nodes[a];
        const B = nodes[b];
        const [x1, y1] = edge(A, B.x, B.y);
        const [x2, y2] = edge(B, A.x, A.y);
        const g = svg.querySelector(`[data-l="${i}"]`);
        const t = Math.atan2(y2 - y1, x2 - x1);
        const s = small.matches ? 9 : 17;
        const head = (d) => `M${x2} ${y2}L${x2 - s * Math.cos(t + d)} ${y2 - s * Math.sin(t + d)}`;
        g.children[0].setAttribute("d", `M${x1} ${y1}Q${(x1 + x2) / 2 + 2} ${(y1 + y2) / 2 + 2} ${x2} ${y2}`);
        g.children[1].setAttribute("d", head(0.42) + head(-0.42));
        if (label) g.children[2].setAttribute("transform", `translate(${(x1 + x2) / 2} ${(y1 + y2) / 2})`);
      });
    const build = () => {
      const phone = small.matches;
      const at = phone ? TALL : WIDE;
      seed = 7;
      nodes = Object.fromEntries(Object.entries(at).map(([k, [x, y, w, h]]) => [k, { x, y, w, h, shape: SHAPE[k] }]));
      const [W, H] = phone ? [358, 460] : [1300, 675];
      const fs = phone ? 14 : 20;
      const text = (s) => {
        const l = s.split("|");
        return l.map((t, i) => `<tspan x="0" y="${(i - (l.length - 1) / 2) * fs * 1.25 + fs * 0.34}">${t}</tspan>`).join("");
      };
      const next = el(`<svg class="lc" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-size:${fs}px">
        <rect class="lc-frame ink" pathLength="1" x="${phone ? 6 : 39}" y="${phone ? 6 : 26}" width="${W - (phone ? 12 : 78)}" height="${H - (phone ? 12 : 65)}" rx="${phone ? 12 : 32}"/>
        <text class="lc-title" x="${phone ? 24 : 84}" y="${phone ? 42 : 90}">How an artifact write reaches the page</text>
        ${LINKS.map(([, , label], i) => `<g data-l="${i}" style="--d:${0.75 + i * 0.16}s"><path class="ink" pathLength="1"/><path class="ink head" pathLength="1"/>${label ? `<g class="lc-label"><rect x="${-label.length * fs * 0.27}" y="${-fs * 0.75}" width="${label.length * fs * 0.54}" height="${fs * 1.5}"/><text text-anchor="middle" y="${fs * 0.3}">${label}</text></g>` : ""}</g>`).join("")}
        ${Object.entries(nodes).map(([k, n], i) => `<g class="lc-node" data-n="${k}" tabindex="0" role="button" aria-label="${TEXT[k].replace("|", " ")}. Arrow keys move it." style="--d:${0.15 + i * 0.13}s;--fill:${FILL[k] ?? "#fff"}"><path class="fill ink" pathLength="1" d="${outline(n)}"/><text text-anchor="middle">${text(TEXT[k])}</text></g>`).join("")}
      </svg>`);
      const drawn = svg?.classList.contains("lc-drawn") || calm;
      if (svg) svg.replaceWith(next);
      else live.append(next);
      svg = next;
      svg.classList.toggle("lc-drawn", drawn);
      for (const g of svg.querySelectorAll(".lc-node")) set(g);
      lines();
    };
    const set = (g) => g.setAttribute("transform", `translate(${nodes[g.dataset.n].x} ${nodes[g.dataset.n].y})`);
    const move = (g, x, y) => {
      const n = nodes[g.dataset.n];
      const [W, H] = [svg.viewBox.baseVal.width, svg.viewBox.baseVal.height];
      n.x = clamp(x, n.w / 2 + 8, W - n.w / 2 - 8);
      n.y = clamp(y, n.h / 2 + 8, H - n.h / 2 - 8);
      set(g);
      lines();
    };
    build();
    small.addEventListener("change", build);
    live.addEventListener("pointerdown", (e) => {
      const g = e.target.closest(".lc-node");
      if (!g || e.button) return;
      const from = spot(e, live);
      const { x, y } = nodes[g.dataset.n];
      svg.append(g);
      g.classList.add("held");
      const drag = (ev) => {
        const p = spot(ev, live);
        move(g, x + p.x - from.x, y + p.y - from.y);
      };
      const up = () => {
        g.classList.remove("held");
        removeEventListener("pointermove", drag);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
      };
      addEventListener("pointermove", drag);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
    live.addEventListener("keydown", (e) => {
      const g = e.target.closest(".lc-node");
      const d = { ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, -14], ArrowDown: [0, 14] }[e.key];
      if (!g || !d) return;
      e.preventDefault();
      move(g, nodes[g.dataset.n].x + d[0], nodes[g.dataset.n].y + d[1]);
    });
    if (calm) note.classList.add("on");
    const drawIt = () => {
      svg.classList.add("lc-drawn");
    };
    return part(
      async (wait) => {
        await wait(150);
        drawIt();
        await wait(2300);
        note.classList.add("on");
      },
      () => {
        drawIt();
        note.classList.add("on");
      },
    );
  })();

  /* 5. The map */
  const map = (() => {
    const live = lives[4];
    // From docs/architecture/system.md; the file counts are SLT-91's two commits.
    const NODES = {
      cli: ["slateboard", "40 modules · 79 CLI commands", "packages/cli", 1],
      ui: ["@slate/ui", "142 modules", "packages/ui", 10],
      server: ["@slate/server", "17 modules · 104 HTTP routes", "packages/server", 0],
      mcp: ["@slate/mcp", "15 modules · 53 MCP tools", "packages/mcp", 1],
      core: ["@slate/core", "55 modules · 18 tables", "packages/core", 7],
      person: ["CLI user", "", "drives the code"],
      agent: ["MCP client", "", "your coding agent"],
      browser: ["Browser", "", "drives the code"],
      git: ["Git repositories", "", "driven by the code"],
      db: ["SQLite database", "", "driven by the code"],
    };
    const WIDE = { person: [92, 110, 130, 44], agent: [92, 290, 130, 44], browser: [92, 500, 130, 44], cli: [345, 170, 214, 78], ui: [345, 500, 214, 78], server: [600, 360, 214, 78], mcp: [735, 200, 214, 78], core: [915, 420, 214, 78], git: [1040, 90, 170, 52], db: [1040, 570, 170, 52] };
    const TALL = { person: [66, 40, 100, 34], agent: [195, 40, 104, 34], browser: [324, 40, 100, 34], cli: [98, 130, 150, 48], ui: [292, 130, 150, 48], server: [195, 222, 150, 48], mcp: [98, 312, 150, 48], core: [292, 312, 150, 48], git: [98, 402, 134, 38], db: [292, 402, 134, 38] };
    const LINKS = [["person", "cli"], ["agent", "cli"], ["agent", "server"], ["browser", "ui"], ["cli", "server"], ["ui", "server"], ["cli", "core"], ["cli", "git"], ["cli", "db"], ["cli", "ui", 1], ["server", "mcp"], ["server", "core"], ["mcp", "core"], ["ui", "core", 1], ["core", "git"], ["core", "db"]];
    let box;
    const tell = (k) => {
      const say = box.querySelector(".la-say");
      if (!k) {
        say.innerHTML = `<b>SLT-91</b> changed four of the five packages`;
        return;
      }
      const [name, what, where, files] = NODES[k];
      const near = LINKS.filter((l) => l[0] === k || l[1] === k).length;
      say.innerHTML = `<b>${name}</b> ${[what, where, `${near} connections`].filter(Boolean).join(" · ")}${files ? ` · <em>SLT-91 changed ${files} ${files === 1 ? "file" : "files"}</em>` : ""}`;
    };
    const focus = (k) => {
      box.classList.toggle("la-picked", !!k);
      const near = new Set([k]);
      LINKS.forEach(([a, b], i) => {
        const on = a === k || b === k;
        if (on) near.add(a).add(b);
        box.querySelector(`[data-l="${i}"]`).classList.toggle("on", on);
      });
      for (const n of box.querySelectorAll("[data-n]")) n.classList.toggle("on", near.has(n.dataset.n));
      tell(k);
    };
    const build = () => {
      const phone = small.matches;
      const at = phone ? TALL : WIDE;
      const n = Object.fromEntries(Object.entries(at).map(([k, [x, y, w, h]]) => [k, { x, y, w, h }]));
      const [W, H] = phone ? [390, 440] : [1147, 630];
      const path = (a, b) => {
        const A = n[a];
        const B = n[b];
        const flat = Math.abs(A.x - B.x) > (A.w + B.w) / 2 && !phone;
        const s = flat ? Math.sign(B.x - A.x) : Math.sign(B.y - A.y) || 1;
        const across = phone && A.y === B.y;
        if (across) return `M${A.x + (A.w / 2) * Math.sign(B.x - A.x)} ${A.y}L${B.x - (B.w / 2) * Math.sign(B.x - A.x)} ${B.y}`;
        const [x1, y1, x2, y2] = flat ? [A.x + (s * A.w) / 2, A.y, B.x - (s * B.w) / 2, B.y] : [A.x, A.y + (s * A.h) / 2, B.x, B.y - (s * B.h) / 2];
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        return flat ? `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}` : `M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}`;
      };
      const next = el(`<div class="la"><p class="la-say" role="status"></p><div class="la-in" style="width:${W}px;height:${H}px"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${LINKS.map(
        ([a, b, soft], i) => `<g data-l="${i}" class="${soft ? "soft" : ""}" style="--d:${0.2 + i * 0.11}s"><path pathLength="1" d="${path(a, b)}"/><path class="run" pathLength="1" d="${path(a, b)}"/></g>`,
      ).join("")}</svg>${Object.entries(n)
        .map(([k, { x, y, w, h }], i) => `<button type="button" data-n="${k}" class="${NODES[k][3] === undefined ? "out" : ""}${NODES[k][3] ? " hit" : ""}" style="left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px;height:${h}px;--d:${i * 0.06}s"><b>${NODES[k][0]}</b>${NODES[k][1] && !phone ? `<small>${NODES[k][1]}</small>` : ""}</button>`)
        .join("")}</div></div>`);
      const was = box?.className;
      if (box) box.replaceWith(next);
      else live.append(next);
      box = next;
      box.className = calm ? "la la-drawn la-hit" : (was ?? "la").replace("la-picked", "");
      tell(null);
      const on = (e) => focus(e.target.closest("[data-n]")?.dataset.n ?? null);
      box.addEventListener("pointerover", on);
      box.addEventListener("pointerleave", () => focus(null));
      box.addEventListener("focusin", on);
      box.addEventListener("focusout", () => focus(null));
      box.addEventListener("click", on);
    };
    build();
    small.addEventListener("change", build);
    return part(
      async (wait) => {
        await wait(150);
        box.classList.add("la-drawn");
        await wait(2300);
        box.classList.add("la-hit");
      },
      () => box.classList.add("la-drawn", "la-hit"),
    );
  })();

  const parts = [board, item, roadmap, canvas, map];
  // Touching a screen takes over from its story.
  if (!calm)
    lives.forEach((live, i) => {
      for (const type of ["pointerdown", "keydown"]) live.addEventListener(type, (e) => (type === "keydown" && e.key === "Tab") || parts[i].end(), true);
    });
  let here = -1;
  const show = (i) => {
    if (i === here) return;
    if (here >= 0) parts[here].end();
    here = i;
    lives.forEach((live, k) => (live.inert = k !== i));
    if (i >= 0) {
      for (const p of parts.slice(0, i)) p.end();
      parts[i].start();
    }
  };
  if (!calm) lives.forEach((live) => (live.inert = true));
  return { show, slabs };
})();
