import e, { forwardRef as t, useEffect as n, useId as r, useLayoutEffect as i, useRef as a, useState as o, useSyncExternalStore as s } from "react";
import { Fragment as c, jsx as l, jsxs as u } from "react/jsx-runtime";
import { AlertCircle as d, ArrowDown as f, ArrowUp as p, ArrowUpDown as m, Check as h, CheckCircle2 as g, ChevronDown as _, ChevronRight as v, ChevronsUpDown as y, CircleDashed as b, CircleDot as x, Clock3 as S, Columns3 as C, Flag as w, LayoutGrid as T, List as E, ListTree as D, LockKeyhole as O, PanelBottom as ee, Plus as k, Search as A, Table2 as te, X as j } from "lucide-react";
// primitives/fields.tsx
function ne({ label: e, hint: t, ...n }) {
	return /* @__PURE__ */ l("button", {
		type: "button",
		className: "st-tooltip-button",
		title: t,
		"aria-label": e,
		...n
	});
}
function re({ tag: e, remove: t }) {
	return /* @__PURE__ */ u("button", {
		type: "button",
		className: "st-tag-badge",
		"aria-label": "Remove tag " + e,
		onClick: t,
		children: [e, /* @__PURE__ */ l(j, {})]
	});
}
function M({ value: e, onChange: t, label: n = "Find an item" }) {
	return /* @__PURE__ */ u("label", {
		className: "st-board-search",
		children: [
			/* @__PURE__ */ l(A, {}),
			/* @__PURE__ */ l("input", {
				type: "search",
				placeholder: n,
				"aria-label": n,
				value: e,
				onChange: (e) => t(e.target.value)
			}),
			/* @__PURE__ */ l("kbd", { children: "/" })
		]
	});
}
function ie({ label: e, Icon: t, value: n, options: r, onChange: i }) {
	return /* @__PURE__ */ u("label", {
		className: "st-property-field",
		children: [
			/* @__PURE__ */ l(t, {}),
			e,
			/* @__PURE__ */ l("select", {
				"aria-label": e,
				value: n,
				onChange: (e) => i(e.target.value),
				children: r.map((e) => /* @__PURE__ */ l("option", { children: e }, e))
			})
		]
	});
}
// primitives/index.tsx
var N = t(function({ tone: e = "outline", className: t = "", type: n = "button", ...r }, i) {
	return /* @__PURE__ */ l("button", {
		ref: i,
		type: n,
		className: [
			"st-button",
			e === "primary" || e === "outline" ? "st-button-" + e : "",
			t
		].filter(Boolean).join(" "),
		"data-tone": e,
		...r
	});
});
function P({ label: e, ...t }) {
	return /* @__PURE__ */ l(N, {
		tone: "quiet",
		title: e,
		"aria-label": e,
		...t,
		"data-icon": "true"
	});
}
function ae({ className: e = "", ...t }) {
	return /* @__PURE__ */ l("div", {
		...t,
		className: "st-stack " + e
	});
}
function F({ className: e = "", ...t }) {
	return /* @__PURE__ */ l("div", {
		...t,
		className: "st-inline " + e
	});
}
function oe({ children: e }) {
	return /* @__PURE__ */ l("kbd", {
		className: "st-key",
		children: e
	});
}
function I({ done: e, total: t, label: n }) {
	let r = Math.max(0, t), i = Math.max(0, Math.min(e, r));
	return /* @__PURE__ */ l("span", {
		role: "progressbar",
		className: "st-track",
		"aria-label": n,
		"aria-valuemin": 0,
		"aria-valuemax": r || 1,
		"aria-valuenow": i,
		"aria-valuetext": r ? i + " of " + r + " done" : "No items",
		children: /* @__PURE__ */ l("span", { style: { width: 100 * i / (r || 1) + "%" } })
	});
}
// components/index.tsx
function se({ label: e, value: t, options: n, onChange: r }) {
	return /* @__PURE__ */ l("div", {
		className: "st-segments",
		role: "group",
		"aria-label": e,
		children: n.map((e) => /* @__PURE__ */ u(N, {
			tone: "quiet",
			"aria-pressed": e.value === t,
			disabled: e.disabled,
			onClick: () => r(e.value),
			children: [e.icon, e.label]
		}, e.value))
	});
}
function ce({ label: e, value: t, options: n, onChange: r }) {
	return /* @__PURE__ */ u("label", {
		className: "st-field",
		children: [e, /* @__PURE__ */ l("select", {
			value: t,
			onChange: (e) => r(e.target.value),
			children: n.map((e) => /* @__PURE__ */ l("option", {
				value: e.value,
				disabled: e.disabled,
				children: e.label
			}, e.value))
		})]
	});
}
function le({ label: e, value: t, onChange: n }) {
	let i = r();
	return /* @__PURE__ */ u("div", {
		className: "st-search",
		children: [
			/* @__PURE__ */ l(A, {}),
			/* @__PURE__ */ l("input", {
				id: i,
				type: "search",
				placeholder: e,
				"aria-label": e,
				value: t,
				onChange: (e) => n(e.target.value)
			}),
			t && /* @__PURE__ */ l(P, {
				label: "Clear search",
				onClick: () => {
					n(""), document.getElementById(i)?.focus();
				},
				children: /* @__PURE__ */ l(j, {})
			})
		]
	});
}
var L = {
	backlog: b,
	active: x,
	review: S,
	done: g,
	blocked: O
};
function R({ kind: e, children: t }) {
	let n = L[e];
	return /* @__PURE__ */ u("span", {
		className: "st-status",
		"data-kind": e,
		children: [/* @__PURE__ */ l(n, { "aria-hidden": !0 }), t]
	});
}
function z({ name: e, done: t, total: n, selected: r, onSelect: i }) {
	return /* @__PURE__ */ u("button", {
		type: "button",
		className: "st-milestone",
		"aria-pressed": r,
		onClick: i,
		children: [
			/* @__PURE__ */ l("span", { children: e }),
			/* @__PURE__ */ u("code", { children: [
				t,
				"/",
				n
			] }),
			/* @__PURE__ */ l(I, {
				done: t,
				total: n,
				label: e
			})
		]
	});
}
function B({ title: e, action: t, onAction: n }) {
	return /* @__PURE__ */ u("div", {
		className: "st-empty",
		children: [/* @__PURE__ */ l("strong", {
			role: "status",
			children: e
		}), /* @__PURE__ */ l(N, {
			tone: "quiet",
			onClick: n,
			children: t
		})]
	});
}
// patterns/index/board.tsx
function V({ view: e = "List", className: t = "", ...n }) {
	return /* @__PURE__ */ l("main", {
		className: [
			"st-index-layout st-board-screen",
			"st-view-" + e.toLowerCase(),
			"st-project-shell",
			t
		].join(" ").trim(),
		...n
	});
}
function H({ children: e, view: t }) {
	return /* @__PURE__ */ l("div", {
		className: t ? "st-board-workspace st-index-layout st-view-" + t.toLowerCase() : "st-board-workspace",
		children: /* @__PURE__ */ l("div", {
			className: "st-board-list",
			children: e
		})
	});
}
function U({ stage: e, label: t, icon: n, count: r, onAdd: i, children: a, className: o = "", ...s }) {
	return /* @__PURE__ */ u("div", {
		className: "st-board-lane st-lane-stage-" + e + " " + o,
		...s,
		children: [
			/* @__PURE__ */ u("div", {
				className: "st-lane-header",
				children: [
					n,
					t,
					" ",
					/* @__PURE__ */ l("code", { children: r }),
					i && /* @__PURE__ */ l("button", {
						type: "button",
						"aria-label": "Add to " + t,
						onClick: i,
						children: /* @__PURE__ */ l(k, {})
					})
				]
			}),
			a,
			!r && i && /* @__PURE__ */ u("button", {
				type: "button",
				className: "st-lane-empty",
				onClick: i,
				children: [/* @__PURE__ */ l(k, {}), "Add item"]
			})
		]
	});
}
function W({ item: e, selected: t, blockerTitle: n, verbose: r, className: i = "", ...a }) {
	return /* @__PURE__ */ u("button", {
		type: "button",
		className: ("st-board-item " + i).trim(),
		"aria-pressed": !!t,
		...a,
		children: [
			/* @__PURE__ */ l("code", { children: e.id }),
			/* @__PURE__ */ l("strong", { children: e.title }),
			/* @__PURE__ */ u("span", {
				className: "st-item-meta",
				children: [/* @__PURE__ */ l("span", { children: e.tag }), /* @__PURE__ */ u("span", { children: [/* @__PURE__ */ l(w, {}), e.milestone] })]
			}),
			e.high && /* @__PURE__ */ l(p, {
				className: "st-high-priority",
				"aria-label": "High priority"
			}),
			e.waitingOn && /* @__PURE__ */ u("span", {
				className: "st-blocker",
				title: n,
				children: [
					/* @__PURE__ */ l(O, {}),
					r ? "Waiting on " : "",
					e.waitingOn
				]
			})
		]
	});
}
function ue({ columns: e, sort: t, onSort: n, children: r }) {
	return /* @__PURE__ */ u("table", { children: [/* @__PURE__ */ l("thead", { children: /* @__PURE__ */ l("tr", { children: e.map((e, r) => {
		let i = t[0] === r, a = i ? t[1] === 1 ? p : f : m;
		return /* @__PURE__ */ l("th", {
			"aria-sort": i ? t[1] === 1 ? "ascending" : "descending" : "none",
			children: /* @__PURE__ */ u("button", {
				type: "button",
				onClick: () => n([r, i ? -t[1] : 1]),
				children: [e, /* @__PURE__ */ l(a, {})]
			})
		}, e);
	}) }) }), /* @__PURE__ */ l("tbody", { children: r })] });
}
function de({ kind: e, children: t }) {
	return /* @__PURE__ */ l("section", {
		className: {
			planning: "st-planning",
			directory: "st-directory",
			prefs: "st-settings",
			resource: "st-resource",
			"resource arch": "st-resource st-arch"
		}[e],
		children: t
	});
}
function fe({ children: e, legacy: t = !1, inert: n = !1 }) {
	return /* @__PURE__ */ l("div", {
		className: t ? "st-study-content" : "st-screen-content",
		...n ? { inert: "" } : {},
		children: e
	});
}
function pe({ count: e, children: t, title: n = "Board" }) {
	return /* @__PURE__ */ u("div", {
		className: "st-board-toolbar",
		children: [
			/* @__PURE__ */ l("h1", { children: n }),
			/* @__PURE__ */ u("span", { children: [e, " items"] }),
			t
		]
	});
}
function me({ view: e, onChange: t }) {
	return /* @__PURE__ */ l("div", {
		className: "st-view-switch",
		role: "group",
		"aria-label": "Board view",
		children: [
			"List",
			"Kanban",
			"Table"
		].map((n, r) => {
			let i = [
				E,
				C,
				te
			][r];
			return /* @__PURE__ */ u("button", {
				type: "button",
				"aria-pressed": e === n,
				onClick: () => t(n),
				children: [/* @__PURE__ */ l(i, {}), n]
			}, n);
		})
	});
}
function he({ title: e, detail: t, children: n }) {
	return /* @__PURE__ */ u("div", {
		className: "st-resource-top",
		children: [
			/* @__PURE__ */ l("h1", { children: e }),
			/* @__PURE__ */ l("span", { children: t }),
			n
		]
	});
}
function ge({ title: e, summary: t, query: n, filter: r }) {
	return /* @__PURE__ */ u("div", {
		className: "st-dir-heading",
		children: [/* @__PURE__ */ u("div", { children: [/* @__PURE__ */ l("h1", { children: e }), /* @__PURE__ */ l("p", { children: t })] }), /* @__PURE__ */ u("label", { children: [/* @__PURE__ */ l(A, {}), /* @__PURE__ */ l("input", {
			type: "search",
			"aria-label": "Find a project",
			placeholder: "Find a project",
			value: n,
			onChange: (e) => r(e.target.value)
		})] })]
	});
}
function _e({ sections: e, selected: t, onChange: n, compact: r = !0 }) {
	return /* @__PURE__ */ u(c, { children: [
		/* @__PURE__ */ l("h1", { children: "Settings" }),
		r && /* @__PURE__ */ l("select", {
			className: "st-settings-jump",
			"aria-label": "Settings section",
			value: t,
			onChange: (e) => n(e.target.value),
			children: e.map(({ id: e, label: t }) => /* @__PURE__ */ l("option", {
				value: e,
				children: t
			}, e))
		}),
		/* @__PURE__ */ l("div", {
			className: "st-view-switch",
			children: e.map(({ id: e, label: r, Icon: i }) => /* @__PURE__ */ u("button", {
				type: "button",
				"aria-pressed": t === e,
				onClick: () => n(e),
				children: [/* @__PURE__ */ l(i, {}), r]
			}, e))
		})
	] });
}
function ve({ children: e }) {
	return /* @__PURE__ */ l("div", {
		className: "st-inspector",
		children: e
	});
}
// patterns/Feedback.tsx
function ye(e) {
	return /* @__PURE__ */ l("div", {
		className: "st-feedback",
		role: e.kind === "error" ? "alert" : "status",
		children: /* @__PURE__ */ u(F, { children: [
			e.kind === "error" ? /* @__PURE__ */ l(d, { "aria-hidden": !0 }) : /* @__PURE__ */ l(S, { "aria-hidden": !0 }),
			e.message,
			e.kind === "error" && /* @__PURE__ */ l(N, {
				onClick: e.onRetry,
				children: "Retry"
			})
		] })
	});
}
// patterns/index.tsx
function be({ presentation: e = "compact", onOpen: t, item: n, selected: r, ...i }) {
	if (e === "board") return /* @__PURE__ */ l(W, {
		...i,
		item: n,
		selected: r,
		onClick: i.onClick ?? t
	});
	let { verbose: a, blockerTitle: o, ...s } = i;
	return /* @__PURE__ */ u("button", {
		type: "button",
		className: "st-card",
		"aria-pressed": !!r,
		onClick: t,
		...s,
		children: [
			/* @__PURE__ */ u("span", { children: [
				/* @__PURE__ */ l("code", { children: n.id }),
				n.high && /* @__PURE__ */ l(p, { "aria-label": "High priority" }),
				n.waitingOn && /* @__PURE__ */ u("small", { children: [
					/* @__PURE__ */ l(O, {}),
					"Waiting on ",
					n.waitingOn
				] })
			] }),
			/* @__PURE__ */ l("strong", { children: n.title }),
			/* @__PURE__ */ u("span", { children: [n.tag, n.milestone && /* @__PURE__ */ u("small", { children: [/* @__PURE__ */ l(w, {}), n.milestone] })] })
		]
	});
}
function xe({ items: e, onRestore: t, onDismiss: n }) {
	return e.length ? /* @__PURE__ */ u("div", {
		role: "region",
		"aria-label": "Minimized items",
		className: "st-rail",
		children: [/* @__PURE__ */ u("span", { children: ["Minimized ", e.length] }), e.map((e) => /* @__PURE__ */ u("div", { children: [/* @__PURE__ */ u("button", {
			type: "button",
			onClick: () => t(e.id),
			children: [
				/* @__PURE__ */ l("code", { children: e.id }),
				" ",
				e.title
			]
		}), /* @__PURE__ */ l(P, {
			label: "Dismiss " + e.id,
			onClick: () => n(e.id),
			children: /* @__PURE__ */ l(j, {})
		})] }, e.id))]
	}) : null;
}
function Se({ title: e, actions: t }) {
	return /* @__PURE__ */ u("div", {
		className: "st-heading",
		children: [/* @__PURE__ */ l("h2", { children: e }), t]
	});
}
// templates/index.tsx
function Ce({ sidebar: e, children: t, rail: n }) {
	return /* @__PURE__ */ u("div", {
		className: "st-workspace",
		children: [/* @__PURE__ */ l("div", {
			className: "st-sidebar",
			children: e
		}), /* @__PURE__ */ u("div", {
			className: "st-surface",
			children: [/* @__PURE__ */ l("div", {
				className: "st-page",
				children: t
			}), n]
		})]
	});
}
function G({ children: e, inspector: t }) {
	return /* @__PURE__ */ u("div", {
		className: "st-split",
		children: [/* @__PURE__ */ l("div", { children: e }), /* @__PURE__ */ l("div", { children: t })]
	});
}
function we({ columns: e }) {
	return /* @__PURE__ */ l("div", {
		className: "st-board",
		children: e.map((e) => /* @__PURE__ */ u("section", { children: [/* @__PURE__ */ l("div", { children: e.heading }), e.content] }, e.id))
	});
}
function Te({ toolbar: e, children: t, properties: n, footer: r }) {
	return /* @__PURE__ */ u("div", {
		className: "st-detail",
		children: [
			/* @__PURE__ */ l("div", { children: e }),
			/* @__PURE__ */ l("div", { children: /* @__PURE__ */ l(G, {
				inspector: n,
				children: t
			}) }),
			/* @__PURE__ */ l("div", { children: r })
		]
	});
}
// themes/index.tsx
var K = "(prefers-color-scheme: dark)";
function Ee(e) {
	let t = window.matchMedia(K);
	return t.addEventListener("change", e), () => t.removeEventListener("change", e);
}
function q(e = "system") {
	let t = s(Ee, () => window.matchMedia(K).matches, () => !1);
	return e === "system" ? t ? "dark" : "light" : e;
}
function De({ appearance: e, className: t = "", ...n }) {
	return /* @__PURE__ */ l("div", {
		"data-strata": q(e),
		className: "strata " + t,
		...n
	});
}
function Oe({ appearance: e, className: t = "", ...n }) {
	return /* @__PURE__ */ l("div", {
		className: "st-index " + t,
		"data-strata": q(e),
		...n
	});
}
// patterns/index/details.tsx
function ke({ groups: e, children: t }) {
	return /* @__PURE__ */ u("div", {
		className: "st-relations",
		children: [
			/* @__PURE__ */ l("div", {
				className: "st-item-heading",
				children: /* @__PURE__ */ l("h3", { children: "Relationships" })
			}),
			e.filter((e) => e.links.length).map(({ name: e, blocking: t, links: n }) => /* @__PURE__ */ u("div", {
				className: "st-relation-group",
				children: [/* @__PURE__ */ l("small", { children: e }), n.map((e) => /* @__PURE__ */ u("div", {
					className: "st-link-line",
					children: [/* @__PURE__ */ u("button", {
						type: "button",
						className: "st-related",
						onClick: e.open,
						children: [
							e.done ? /* @__PURE__ */ l(h, {}) : l(t ? O : D, {}),
							/* @__PURE__ */ l("code", { children: e.id }),
							/* @__PURE__ */ l("span", { children: e.title }),
							/* @__PURE__ */ l("small", { children: e.stage })
						]
					}), /* @__PURE__ */ l("button", {
						type: "button",
						"aria-label": "Unlink " + e.id,
						onClick: e.unlink,
						children: /* @__PURE__ */ l(j, {})
					})]
				}, e.id))]
			}, e)),
			t
		]
	});
}
function Ae({ scrollRef: e, properties: t, children: n }) {
	return /* @__PURE__ */ l("div", {
		className: "st-item-scroll",
		ref: e,
		children: /* @__PURE__ */ u("div", {
			className: "st-item-inner",
			children: [/* @__PURE__ */ l("div", {
				className: "st-writing-column",
				children: n
			}), /* @__PURE__ */ l("div", {
				className: "st-prop-column",
				children: t
			})]
		})
	});
}
function je({ children: e }) {
	return /* @__PURE__ */ l("div", {
		className: "st-item-props",
		children: e
	});
}
var Me = e.forwardRef(function({ mode: t, label: n, width: r, close: o, onEscape: s = o, children: d }, f) {
	let p = a(null), m = a(typeof document > "u" ? null : document.activeElement);
	e.useImperativeHandle(f, () => p.current, []), i(() => {
		let e = p.current, t = m.current, n = Array.from(e.parentElement.children).filter((t) => t instanceof HTMLElement && t !== e && !t.inert && !t.matches(".st-item-scrim"));
		return n.forEach((e) => e.inert = !0), e.focus({ preventScroll: !0 }), () => {
			n.forEach((e) => e.inert = !1), t instanceof HTMLElement && t.focus({ preventScroll: !0 });
		};
	}, []), i(() => (window.addEventListener("keydown", h), () => window.removeEventListener("keydown", h)));
	function h(e) {
		if (e.target !== document.body && !p.current?.contains(e.target) || e.defaultPrevented || (e.key === "Escape" && (e.preventDefault(), s()), e.key !== "Tab")) return;
		let t = Array.from(p.current.querySelectorAll("button:not(:disabled),input,textarea,select,a[href],[tabindex=\"0\"]")).filter((e) => e.tabIndex >= 0 && !e.matches(":disabled") && e.getClientRects().length);
		t.length ? e.target === document.body ? (e.preventDefault(), t[e.shiftKey ? t.length - 1 : 0]?.focus()) : e.shiftKey && (e.target === t[0] || e.target === p.current) ? (e.preventDefault(), t.at(-1)?.focus()) : !e.shiftKey && e.target === t.at(-1) && (e.preventDefault(), t[0]?.focus()) : e.preventDefault();
	}
	return /* @__PURE__ */ u(c, { children: [/* @__PURE__ */ l("button", {
		type: "button",
		className: "st-item-scrim st-layout-" + t,
		tabIndex: -1,
		"aria-label": "Dismiss item",
		onClick: o
	}), /* @__PURE__ */ l("div", {
		ref: p,
		role: "dialog",
		"aria-modal": "true",
		"aria-label": n,
		tabIndex: -1,
		className: "st-item-panel st-layout-" + t,
		style: r ? { "--st-panel-width": r + "px" } : void 0,
		children: d
	})] });
});
function J({ items: e, restore: t, dismiss: n }) {
	let r = a(null), o = e.at(-1);
	return i(() => {
		let e = r.current;
		e && (e.scrollLeft = e.scrollWidth);
	}, [o]), e.length ? /* @__PURE__ */ u("div", {
		className: "st-item-tray",
		role: "region",
		"aria-label": "Minimized items",
		children: [/* @__PURE__ */ u("div", {
			className: "st-tray-label",
			children: [
				/* @__PURE__ */ l(ee, {}),
				/* @__PURE__ */ l("span", { children: "Minimized" }),
				/* @__PURE__ */ l("code", { children: e.length })
			]
		}), /* @__PURE__ */ l("div", {
			ref: r,
			className: "st-tray-strip",
			children: e.map((e) => /* @__PURE__ */ u("div", {
				className: "st-tray-item",
				children: [/* @__PURE__ */ u("button", {
					onClick: () => t(e),
					title: e.title,
					"aria-label": "Restore " + e.code + "-" + e.id,
					children: [/* @__PURE__ */ u("code", { children: [
						e.code,
						"-",
						e.id
					] }), /* @__PURE__ */ l("span", { children: e.title })]
				}), /* @__PURE__ */ l("button", {
					title: "Remove from tray",
					"aria-label": "Remove " + e.code + "-" + e.id + " from tray",
					onClick: () => n(e),
					children: /* @__PURE__ */ l(j, {})
				})]
			}, e.code + "-" + e.id))
		})]
	}) : null;
}
function Ne({ children: t, close: n, labelId: r }) {
	let i = e.useRef(null);
	return e.useLayoutEffect(() => {
		let e = i.current;
		return e.showModal(), e.querySelector("input")?.focus(), () => e.close();
	}, []), /* @__PURE__ */ l("dialog", {
		ref: i,
		className: "st-create-dialog",
		"aria-labelledby": r,
		onCancel: n,
		onClick: (e) => {
			e.target === i.current && n();
		},
		children: t
	});
}
// patterns/index/navigation.tsx
function Pe({ mobile: e = !1, collapsed: t = !1, children: n }) {
	return /* @__PURE__ */ l("aside", {
		className: "st-project-sidebar " + (e ? "st-visible " : "") + (t ? "st-folded" : ""),
		children: n
	});
}
function Fe({ children: e }) {
	return /* @__PURE__ */ u(c, { children: [/* @__PURE__ */ l("h4", { children: "Milestones" }), e] });
}
var Ie = (e) => /* @__PURE__ */ l(Y, {
	...e,
	kind: "workspace"
}), Le = (e) => /* @__PURE__ */ l(Y, {
	...e,
	kind: "project"
});
function Y({ kind: e, name: t, caption: n, open: r, term: i, search: a, onToggle: o, options: s, onManage: c, manageLabel: d }) {
	return /* @__PURE__ */ u("div", {
		className: "st-scope-picker",
		children: [/* @__PURE__ */ u("button", {
			className: "st-scope-trigger st-" + e + "-pick",
			title: "Switch " + e,
			"aria-expanded": r,
			onClick: o,
			children: [/* @__PURE__ */ u("div", { children: [/* @__PURE__ */ l("small", { children: n }), /* @__PURE__ */ l("strong", { children: t })] }), /* @__PURE__ */ l(y, {})]
		}), r && /* @__PURE__ */ u(X, {
			label: e + " choices",
			children: [
				/* @__PURE__ */ u("label", { children: [/* @__PURE__ */ l(A, {}), /* @__PURE__ */ l("input", {
					autoFocus: !0,
					placeholder: "Find a " + e,
					value: i,
					onChange: (e) => a(e.target.value),
					onKeyDown: (e) => {
						e.key === "Enter" && s.length && s[0].select();
					}
				})] }),
				s.map((e) => /* @__PURE__ */ u("button", {
					onClick: e.select,
					children: [
						e.label,
						/* @__PURE__ */ l("code", { children: e.detail }),
						e.selected && /* @__PURE__ */ l(h, {})
					]
				}, e.id)),
				!s.length && /* @__PURE__ */ l("p", { children: "No matches" }),
				/* @__PURE__ */ u("button", {
					className: "st-manage",
					onClick: c,
					children: [/* @__PURE__ */ l(T, {}), d]
				})
			]
		})]
	});
}
function X({ label: e, children: t }) {
	return /* @__PURE__ */ l("div", {
		className: "st-scope-options",
		role: "group",
		"aria-label": e,
		children: t
	});
}
// patterns/index/search.tsx
function Z({ children: e }) {
	return /* @__PURE__ */ l("div", {
		className: "st-palette-filters",
		children: e
	});
}
function Q({ children: e, count: t, id: n }) {
	return /* @__PURE__ */ l("div", {
		className: "st-search-results",
		id: n,
		role: t ? "listbox" : "region",
		"aria-label": "Results",
		children: e
	});
}
function Re({ entries: t, workspace: r, project: i, close: s, product: c = "Slate" }) {
	let d = e.useId(), f = a(null), p = a(null), [m, h] = o(""), [g, _] = o("All"), [v, y] = o("Everywhere"), [b, x] = o(0), S = t(v), C = m.trim().toLowerCase(), w = S.filter((e) => (g === "All" || g === e.category) && C.split(/\s+/).every((t) => [
		e.label,
		e.meta,
		e.key,
		e.extra
	].join(" ").toLowerCase().includes(t))), T = (e) => C ? (e.key ?? "").toLowerCase() === C || e.label.toLowerCase() === C ? 0 : e.label.toLowerCase().startsWith(C) || (e.key ?? "").toLowerCase().startsWith(C) ? 1 : e.label.toLowerCase().includes(C) ? 2 : 3 : 0;
	w.sort((e, t) => T(e) - T(t));
	let E = w[b];
	function D(e) {
		e && (s(), e.run());
	}
	n(() => {
		let e = f.current;
		return e.showModal(), p.current.focus(), () => e.close();
	}, []), n(() => {
		f.current.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
	}, [
		b,
		m,
		g,
		v
	]);
	function O(e) {
		e.stopPropagation(), (e.key === "Escape" || (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") && (e.preventDefault(), s()), e.target === p.current && (e.key === "Enter" && (e.preventDefault(), D(E)), ["ArrowUp", "ArrowDown"].includes(e.key) && w.length && (e.preventDefault(), x((b + (e.key === "ArrowUp" ? -1 : 1) + w.length) % w.length)));
	}
	return /* @__PURE__ */ l("dialog", {
		ref: f,
		"aria-label": "Search and commands",
		className: "st-command-palette",
		onKeyDown: O,
		onCancel: s,
		onClick: (e) => {
			e.target === f.current && s();
		},
		children: /* @__PURE__ */ u("div", { children: [
			/* @__PURE__ */ u("div", {
				className: "st-palette-search",
				children: [
					/* @__PURE__ */ l(A, {}),
					/* @__PURE__ */ l("input", {
						ref: p,
						role: "combobox",
						"aria-label": "Search " + c,
						"aria-expanded": "true",
						"aria-controls": d,
						"aria-activedescendant": E ? d + "-" + b : void 0,
						value: m,
						onChange: (e) => {
							h(e.target.value), x(0);
						},
						placeholder: "Search projects, items and commands…"
					}),
					/* @__PURE__ */ l("button", {
						"aria-label": "Close search",
						onClick: s,
						children: /* @__PURE__ */ l(j, {})
					})
				]
			}),
			/* @__PURE__ */ u(Z, { children: [[
				"All",
				"Commands",
				"Projects",
				"Items",
				"Artifacts"
			].map((e) => /* @__PURE__ */ l("button", {
				"aria-pressed": e === g,
				onClick: () => {
					_(e), x(0), p.current.focus();
				},
				children: e
			}, e)), g !== "Commands" && /* @__PURE__ */ u("select", {
				value: v,
				"aria-label": "Search scope",
				onChange: (e) => {
					y(e.target.value), x(0), p.current.focus();
				},
				children: [
					/* @__PURE__ */ l("option", { children: "Everywhere" }),
					/* @__PURE__ */ l("option", {
						value: "Workspace",
						children: r
					}),
					/* @__PURE__ */ u("option", {
						value: "Project",
						children: [i, " only"]
					})
				]
			})] }),
			/* @__PURE__ */ u(Q, {
				id: d,
				count: w.length,
				children: [w.map((t, n) => {
					let r = t.Icon;
					return /* @__PURE__ */ u(e.Fragment, { children: [w[n - 1]?.category !== t.category && /* @__PURE__ */ l("h4", {
						"aria-hidden": "true",
						children: t.category
					}), /* @__PURE__ */ u("button", {
						id: d + "-" + n,
						role: "option",
						tabIndex: -1,
						"aria-selected": n === b,
						onMouseMove: () => x(n),
						onClick: () => D(t),
						children: [
							/* @__PURE__ */ l(r, {}),
							/* @__PURE__ */ l("span", { children: t.label }),
							/* @__PURE__ */ l("small", { children: t.meta }),
							t.key && (t.category === "Commands" ? /* @__PURE__ */ l("kbd", { children: t.key }) : /* @__PURE__ */ l("code", { children: t.key }))
						]
					})] }, t.category + t.label + t.key);
				}), !w.length && /* @__PURE__ */ u("div", {
					className: "st-no-results",
					children: ["No matches here", /* @__PURE__ */ l("button", {
						onClick: () => {
							h(""), y("Everywhere"), _("All"), x(0), p.current.focus();
						},
						children: "Clear search and filters"
					})]
				})]
			}),
			/* @__PURE__ */ u("div", {
				className: "st-palette-footer",
				children: [
					/* @__PURE__ */ l("kbd", { children: "↑" }),
					/* @__PURE__ */ l("kbd", { children: "↓" }),
					" Navigate ",
					/* @__PURE__ */ l("kbd", { children: "↵" }),
					" Open ",
					/* @__PURE__ */ l("kbd", { children: "Esc" }),
					" Close",
					" ",
					/* @__PURE__ */ u("span", { children: [
						w.length,
						" ",
						w.length === 1 ? "result" : "results"
					] })
				]
			})
		] })
	});
}
// patterns/index/planning.tsx
function $({ counts: e, labels: t }) {
	return /* @__PURE__ */ l("div", {
		className: "st-progress-track",
		"aria-label": e[0] + " of " + e.reduce((e, t) => e + t, 0) + " done",
		children: t.map((t, n) => /* @__PURE__ */ l("div", {
			className: "st-progress-tone-" + n,
			title: t + " · " + e[n],
			style: { flex: e[n] }
		}, t))
	});
}
function ze({ labels: e, counts: t, percent: n, blocked: r, onBlocked: i }) {
	return /* @__PURE__ */ u("div", {
		className: "st-progress-summary",
		children: [
			/* @__PURE__ */ u("div", {
				className: "st-statline",
				children: [/* @__PURE__ */ l("h3", { children: "Project progress" }), /* @__PURE__ */ u("strong", { children: [n, "%"] })]
			}),
			/* @__PURE__ */ l($, {
				counts: t,
				labels: e
			}),
			e.map((e, n) => /* @__PURE__ */ u("div", {
				className: "st-metric",
				children: [
					/* @__PURE__ */ l("div", { className: "st-progress-tone-" + n }),
					e,
					/* @__PURE__ */ l("code", { children: t[n] })
				]
			}, e)),
			/* @__PURE__ */ u("button", {
				className: "st-blocked-line",
				disabled: !r,
				onClick: i,
				children: [
					/* @__PURE__ */ l(O, {}),
					r,
					" blocked",
					r > 0 && /* @__PURE__ */ l(v, {})
				]
			})
		]
	});
}
function Be({ id: e, label: t, current: n, marker: r, total: i, done: a, closed: o, toggle: s, open: c, children: d }) {
	return /* @__PURE__ */ u("div", {
		id: e,
		className: "st-roadmap-step " + (n ? "st-current" : ""),
		children: [
			/* @__PURE__ */ l("div", {
				className: "st-roadmap-marker",
				children: r
			}),
			/* @__PURE__ */ u("div", {
				className: "st-step-title",
				children: [
					/* @__PURE__ */ u("button", {
						"aria-expanded": !o,
						onClick: s,
						children: [
							t,
							n && /* @__PURE__ */ l("em", { children: "Current" }),
							l(o ? v : _, {})
						]
					}),
					/* @__PURE__ */ l("span", { children: i ? a + " of " + i + " done" : "No items" }),
					/* @__PURE__ */ l("button", {
						className: "st-on-board",
						"aria-label": "Open " + t + " on board",
						title: "Open on board",
						onClick: c,
						children: /* @__PURE__ */ l(C, {})
					})
				]
			}),
			d
		]
	});
}
export { pe as BoardHeader, we as BoardLayout, M as BoardSearch, me as BoardViews, N as Button, X as ChoiceMenu, Re as CommandPalette, ue as DataTable, ge as DirectoryHeader, Me as Drawer, B as EmptyState, ye as Feedback, Z as FilterBar, H as GroupedList, P as IconButton, fe as IndexContent, Oe as IndexRoot, V as IndexScreen, F as Inline, ve as Inspector, Ae as ItemBody, be as ItemCard, Te as ItemLayout, je as ItemProperties, xe as ItemRail, W as ItemRow, U as KanbanLane, oe as Keycap, z as Milestone, Fe as MilestoneNavigation, J as MinimizedRail, Ne as Modal, ze as OverviewPanel, de as PageSurface, I as Progress, $ as ProgressSummary, Le as ProjectSwitcher, ie as PropertyField, ke as RelationshipList, he as ResourceHeader, Be as RoadmapRow, le as SearchField, Q as SearchResults, Se as SectionHeading, se as Segments, ce as SelectField, _e as SettingsNavigation, Pe as Sidebar, G as SplitLayout, ae as Stack, R as Status, De as Strata, re as TagBadge, ne as TooltipButton, Ce as WorkspaceLayout, Ie as WorkspaceSwitcher, q as useTheme };
