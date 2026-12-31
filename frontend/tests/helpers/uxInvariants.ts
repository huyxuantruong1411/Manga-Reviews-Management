import { createRequire } from "node:module";
import { expect, type Page } from "@playwright/test";

export interface UxViolation {
	rule: string;
	label: string;
	selector: string;
	detail: string;
}

export interface UxAuditOptions {
	label?: string;
	checkOverlays?: boolean;
	checkScrollAreas?: boolean;
	checkGridRows?: boolean;
	minPrimaryWidth?: { selector: string; minWidth: number };
	minCardWidth?: { selector: string; minWidth: number };
	checkCursor?: boolean;
	checkTables?: boolean;
	checkImages?: boolean;
	checkButtonTextOverflow?: boolean;
	collectOnly?: boolean;
}

let cachedAxeSource: string | null = null;

function getAxeSource(): string {
	if (cachedAxeSource !== null) return cachedAxeSource;
	const fs = createRequire(import.meta.url)(
		"node:fs",
	) as typeof import("node:fs");
	const reqFromPkg = createRequire(
		new URL("../../package.json", import.meta.url),
	);
	const cliPkg = reqFromPkg.resolve("@axe-core/cli/package.json");
	const axePath = createRequire(cliPkg).resolve("axe-core/axe.min.js");
	cachedAxeSource = fs.readFileSync(axePath, "utf8");
	return cachedAxeSource;
}

async function waitForRouteTransitionSettled(
	page: Page,
	includeSelectors: string[][] = [],
): Promise<void> {
	await page
		.waitForFunction(
			(selectors: string[][]) => {
				if (document.querySelector('main [aria-label="Đang tải trang..."]')) {
					return false;
				}
				const mainChild = document.querySelector("main > *");
				if (
					mainChild &&
					Number.parseFloat(getComputedStyle(mainChild).opacity || "1") < 0.99
				) {
					return false;
				}
				// Ensure scoped containers & their animated descendants/ancestors settled to full opacity
				for (const [sel] of selectors) {
					const el = document.querySelector(sel);
					if (!el) continue;
					let cur: Element | null = el;
					while (cur && cur !== document.body) {
						if (
							Number.parseFloat(getComputedStyle(cur).opacity || "1") < 0.99
						) {
							return false;
						}
						cur = cur.parentElement;
					}
					const animating = el.querySelectorAll('[style*="opacity"]');
					for (const child of Array.from(animating)) {
						if (
							Number.parseFloat(getComputedStyle(child).opacity || "1") < 0.99
						) {
							return false;
						}
					}
				}
				return true;
			},
			includeSelectors,
			{ timeout: 1500 },
		)
		.catch(() => {});
}

export async function runAxeWcagCheck(
	page: Page,
	label: string,
	includeSelectors: string[][] = [["main"], ["[role='dialog']"]],
): Promise<Array<{ id: string; impact?: string; targets: string[] }>> {
	const hasAxe = await page.evaluate(
		() => typeof (window as unknown as { axe?: unknown }).axe === "object",
	);
	if (!hasAxe) {
		await page.addScriptTag({ content: getAxeSource() });
	}
	await waitForRouteTransitionSettled(page, includeSelectors);
	const violations = await page.evaluate(async (includes) => {
		const w = window as unknown as {
			axe: {
				run: (
					ctx: unknown,
					opts: Record<string, unknown>,
				) => Promise<{
					violations: Array<{
						id: string;
						impact?: string;
						nodes: Array<{ target: string[] }>;
					}>;
				}>;
			};
		};
		const present = includes.filter(([sel]) =>
			Boolean(document.querySelector(sel)),
		);
		const ctx = present.length > 0 ? { include: present } : document.body;
		const res = await w.axe.run(ctx, {
			runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
		});
		return res.violations
			.filter((v) => v.impact === "serious" || v.impact === "critical")
			.map((v) => ({
				id: v.id,
				impact: v.impact,
				targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
			}));
	}, includeSelectors);

	expect(
		violations,
		`axe-core WCAG AA violations at ${label}: ${JSON.stringify(violations)}`,
	).toEqual([]);
	return violations;
}

export async function collectUxInvariants(
	page: Page,
	options: UxAuditOptions = {},
): Promise<UxViolation[]> {
	await waitForRouteTransitionSettled(page);
	const {
		label = page.url(),
		checkOverlays = true,
		checkScrollAreas = true,
		checkGridRows = true,
		minPrimaryWidth,
		minCardWidth,
		checkCursor = true,
		checkTables = true,
		checkImages = true,
		checkButtonTextOverflow = false,
	} = options;

	return page.evaluate(
		({
			label: ctxLabel,
			checkOverlays: doOverlays,
			checkScrollAreas: doScrollAreas,
			checkGridRows: doGridRows,
			minPrimaryWidth: primaryCfg,
			minCardWidth: cardCfg,
			checkCursor: doCursor,
			checkTables: doTables,
			checkImages: doImages,
			checkButtonTextOverflow: doBtnOverflow,
		}) => {
			const issues: UxViolation[] = [];

			const isElementVisible = (el: Element): boolean => {
				const style = window.getComputedStyle(el);
				if (
					style.display === "none" ||
					style.visibility === "hidden" ||
					Number.parseFloat(style.opacity || "1") === 0
				) {
					return false;
				}
				const r = el.getBoundingClientRect();
				return r.width > 0.5 && r.height > 0.5;
			};

			const describeEl = (el: Element): string => {
				const tag = el.tagName.toLowerCase();
				const id = el.id ? `#${el.id}` : "";
				const slot = el.getAttribute("data-slot")
					? `[data-slot="${el.getAttribute("data-slot")}"]`
					: "";
				const testId = el.getAttribute("data-testid")
					? `[data-testid="${el.getAttribute("data-testid")}"]`
					: "";
				const aria = el.getAttribute("aria-label")
					? `[aria-label="${el.getAttribute("aria-label")?.slice(0, 32)}"]`
					: "";
				return `${tag}${id}${slot}${testId}${aria}`;
			};

			const rectsOverlap = (a: DOMRect, b: DOMRect, tol = 2): boolean => {
				return (
					a.left < b.right - tol &&
					a.right > b.left + tol &&
					a.top < b.bottom - tol &&
					a.bottom > b.top + tol
				);
			};

			// 0. ErrorBoundary triggered guard
			const errBoundary = document.querySelector(
				'[data-slot="error-boundary"]',
			);
			if (errBoundary && isElementVisible(errBoundary)) {
				const errMsg =
					errBoundary.querySelector("p")?.textContent?.trim() ??
					"Unknown render error";
				issues.push({
					rule: "error-boundary-triggered",
					label: ctxLabel,
					selector: '[data-slot="error-boundary"]',
					detail: errMsg,
				});
			}

			// 1. Horizontal overflow
			const doc = document.documentElement;
			const hasHorizontalScrollContainer = (el: Element): boolean => {
				let cur = el.parentElement;
				while (cur && cur !== document.body && cur !== doc) {
					const ox = getComputedStyle(cur).overflowX;
					if (ox === "auto" || ox === "scroll") return true;
					cur = cur.parentElement;
				}
				return false;
			};
			if (doc.scrollWidth > doc.clientWidth + 1) {
				const offenders: string[] = [];
				for (const el of document.querySelectorAll("*")) {
					if (offenders.length >= 3) break;
					if (!isElementVisible(el)) continue;
					if (hasHorizontalScrollContainer(el)) continue;
					const r = el.getBoundingClientRect();
					if (r.right > doc.clientWidth + 2) {
						const cls =
							typeof (el as HTMLElement).className === "string"
								? (el as HTMLElement).className
										.split(/\s+/)
										.slice(0, 3)
										.join(".")
								: "";
						offenders.push(
							`${describeEl(el)}${cls ? `.${cls}` : ""}(right=${Math.round(r.right)})`,
						);
					}
				}
				issues.push({
					rule: "horizontal-overflow",
					label: ctxLabel,
					selector: "html",
					detail: `scrollWidth (${doc.scrollWidth}) > clientWidth (${doc.clientWidth})${offenders.length ? ` offenders=[${offenders.join(", ")}]` : ""}`,
				});
			}

			// 2. Overlay viewport containment (Popover / Dialog / Select)
			if (doOverlays) {
				const overlays = document.querySelectorAll(
					'[data-slot="popover-content"], [data-slot="dialog-content"], [data-slot="select-content"]',
				);
				for (const overlay of overlays) {
					if (!isElementVisible(overlay)) continue;
					const r = overlay.getBoundingClientRect();
					if (
						r.left < -2 ||
						r.top < -2 ||
						r.right > window.innerWidth + 2 ||
						r.bottom > window.innerHeight + 2
					) {
						issues.push({
							rule: "overlay-outside-viewport",
							label: ctxLabel,
							selector: describeEl(overlay),
							detail: `rect=(${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}) vs viewport=${window.innerWidth}x${window.innerHeight}`,
						});
					}
				}
			}

			// 3. ScrollArea clipping & no sibling overlap inside overlays
			if (doScrollAreas) {
				const roots = document.querySelectorAll('[data-slot="scroll-area"]');
				for (const root of roots) {
					if (!isElementVisible(root)) continue;
					const viewport = root.querySelector<HTMLElement>(
						'[data-slot="scroll-area-viewport"]',
					);
					if (!viewport) continue;
					const rootRect = root.getBoundingClientRect();
					const vpRect = viewport.getBoundingClientRect();
					const rootStyle = window.getComputedStyle(root);

					if (
						viewport.scrollHeight > rootRect.height + 2 &&
						viewport.scrollHeight <= viewport.clientHeight + 2
					) {
						issues.push({
							rule: "scrollarea-not-scrollable",
							label: ctxLabel,
							selector: describeEl(root),
							detail: `viewport.clientHeight (${viewport.clientHeight}) stretched to scrollHeight (${viewport.scrollHeight}) instead of bounding to root.height (${Math.round(rootRect.height)})`,
						});
					}

					if (
						viewport.scrollHeight > rootRect.height + 2 &&
						rootStyle.overflowY === "visible" &&
						rootStyle.overflow === "visible"
					) {
						issues.push({
							rule: "scrollarea-unclipped-overflow",
							label: ctxLabel,
							selector: describeEl(root),
							detail: `root overflowY=visible while viewport.scrollHeight (${viewport.scrollHeight}) > root.height (${Math.round(rootRect.height)})`,
						});
					}

					if (
						vpRect.bottom > rootRect.bottom + 2 ||
						vpRect.right > rootRect.right + 2
					) {
						issues.push({
							rule: "scrollarea-viewport-spill",
							label: ctxLabel,
							selector: describeEl(root),
							detail: `viewport bottom/right (${Math.round(vpRect.bottom)}/${Math.round(vpRect.right)}) exceeds root (${Math.round(rootRect.bottom)}/${Math.round(rootRect.right)})`,
						});
					}

					const parentOverlay = root.closest(
						'[data-slot="popover-content"], [data-slot="dialog-content"]',
					);
					if (parentOverlay) {
						const clipParent = root.parentElement;
						if (clipParent === parentOverlay) {
							const overlayRect = parentOverlay.getBoundingClientRect();
							if (vpRect.bottom > overlayRect.bottom + 2) {
								issues.push({
									rule: "scrollarea-escapes-overlay",
									label: ctxLabel,
									selector: describeEl(root),
									detail: `viewport bottom (${Math.round(vpRect.bottom)}) escapes overlay bottom (${Math.round(overlayRect.bottom)})`,
								});
							}
						}
						if (clipParent) {
							for (const sibling of clipParent.children) {
								if (sibling === root || sibling.contains(root)) continue;
								if (!isElementVisible(sibling)) continue;
								const sibRect = sibling.getBoundingClientRect();
								if (rectsOverlap(vpRect, sibRect, 2)) {
									issues.push({
										rule: "scrollarea-overlaps-sibling",
										label: ctxLabel,
										selector: `${describeEl(root)} vs ${describeEl(sibling)}`,
										detail: `viewport (${Math.round(vpRect.top)}..${Math.round(vpRect.bottom)}) overlaps sibling (${Math.round(sibRect.top)}..${Math.round(sibRect.bottom)})`,
									});
								}
							}
						}
					}
				}
			}

			// 4. Grid row column consistency
			if (doGridRows) {
				const rows = Array.from(
					document.querySelectorAll<HTMLElement>('[data-ux-grid-row="true"]'),
				).filter(isElementVisible);
				rows.sort(
					(a, b) =>
						Number(a.getAttribute("data-index") ?? 0) -
						Number(b.getAttribute("data-index") ?? 0),
				);
				if (rows.length > 1) {
					for (let i = 0; i < rows.length - 1; i++) {
						const row = rows[i];
						const cols = window
							.getComputedStyle(row)
							.gridTemplateColumns.split(" ")
							.filter(Boolean).length;
						if (cols > 0 && row.children.length < cols) {
							issues.push({
								rule: "grid-row-column-mismatch",
								label: ctxLabel,
								selector: describeEl(row),
								detail: `non-final row #${i} has ${row.children.length} children but CSS grid defines ${cols} columns`,
							});
						}
					}
				}
			}

			// 5. Anti-cramp minimum widths
			if (primaryCfg && window.innerWidth >= 1024) {
				const el = document.querySelector(primaryCfg.selector);
				if (el && isElementVisible(el)) {
					const w = el.getBoundingClientRect().width;
					if (w < primaryCfg.minWidth) {
						issues.push({
							rule: "cramped-primary-area",
							label: ctxLabel,
							selector: primaryCfg.selector,
							detail: `width ${Math.round(w)}px < minWidth ${primaryCfg.minWidth}px`,
						});
					}
				}
			}

			if (cardCfg) {
				const cards = document.querySelectorAll(cardCfg.selector);
				for (const card of cards) {
					if (!isElementVisible(card)) continue;
					const w = card.getBoundingClientRect().width;
					if (w < cardCfg.minWidth) {
						issues.push({
							rule: "cramped-card",
							label: ctxLabel,
							selector: describeEl(card),
							detail: `card width ${Math.round(w)}px < minWidth ${cardCfg.minWidth}px`,
						});
						break;
					}
				}
			}

			// 6. Optional button overflow check
			if (doBtnOverflow) {
				const btns = document.querySelectorAll<HTMLElement>(
					'[data-slot="button"], [role="tab"]',
				);
				for (const btn of btns) {
					if (!isElementVisible(btn)) continue;
					if (btn.classList.contains("truncate")) continue;
					const cs = window.getComputedStyle(btn);
					if (cs.textOverflow === "ellipsis" && cs.overflow === "hidden")
						continue;
					if (btn.scrollWidth > btn.clientWidth + 4) {
						issues.push({
							rule: "button-horizontal-clip",
							label: ctxLabel,
							selector: describeEl(btn),
							detail: `scrollWidth (${btn.scrollWidth}) > clientWidth (${btn.clientWidth}) text="${btn.textContent?.trim().slice(0, 40)}"`,
						});
					}
				}
			}

			// 7. Cursor affordance sample (scoped to active modal dialog when present)
			if (doCursor) {
				const cursorScope: ParentNode =
					document.querySelector(
						'[data-slot="dialog-content"], [role="dialog"]',
					) ?? document;
				const enabledBtns = cursorScope.querySelectorAll<HTMLButtonElement>(
					'button:not(:disabled):not([aria-disabled="true"]):not([aria-current="page"]):not([aria-current="step"]):not([data-state="active"])',
				);
				let checkedEnabled = 0;
				for (const btn of enabledBtns) {
					if (checkedEnabled >= 12) break;
					if (!isElementVisible(btn)) continue;
					if (
						btn.classList.contains("cursor-default") ||
						btn.classList.contains("cursor-grab") ||
						btn.classList.contains("cursor-col-resize")
					) {
						continue;
					}
					checkedEnabled += 1;
					const cursor = window.getComputedStyle(btn).cursor;
					if (cursor !== "pointer") {
						issues.push({
							rule: "enabled-button-missing-pointer",
							label: ctxLabel,
							selector: describeEl(btn),
							detail: `expected cursor=pointer, got "${cursor}"`,
						});
						break;
					}
				}

				const disabledBtns =
					cursorScope.querySelectorAll<HTMLButtonElement>("button:disabled");
				for (const btn of disabledBtns) {
					if (!isElementVisible(btn)) continue;
					const cs = window.getComputedStyle(btn);
					if (cs.pointerEvents === "none" || cs.cursor !== "not-allowed") {
						issues.push({
							rule: "disabled-button-cursor",
							label: ctxLabel,
							selector: describeEl(btn),
							detail: `expected cursor=not-allowed & pointerEvents!=none, got cursor="${cs.cursor}", pointerEvents="${cs.pointerEvents}"`,
						});
						break;
					}
				}
			}

			// 8. Wide table scroll-container check
			if (doTables) {
				const tables = document.querySelectorAll("table");
				for (const tbl of tables) {
					if (!isElementVisible(tbl)) continue;
					if (tbl.scrollWidth > tbl.clientWidth + 4) {
						let cur: HTMLElement | null = tbl.parentElement;
						let hasScrollAncestor = false;
						while (cur && cur !== document.body) {
							const cs = window.getComputedStyle(cur);
							if (
								(cs.overflowX === "auto" || cs.overflowX === "scroll") &&
								cur.clientWidth <= window.innerWidth + 1
							) {
								hasScrollAncestor = true;
								break;
							}
							cur = cur.parentElement;
						}
						if (!hasScrollAncestor) {
							issues.push({
								rule: "unwrapped-wide-table",
								label: ctxLabel,
								selector: describeEl(tbl),
								detail: `table scrollWidth (${tbl.scrollWidth}) > clientWidth (${tbl.clientWidth}) without overflow-x-auto wrapper`,
							});
						}
					}
				}
			}

			// 9. Broken loaded images guard
			if (doImages) {
				const imgs = document.querySelectorAll("img");
				for (const img of imgs) {
					if (!isElementVisible(img)) continue;
					if (img.complete && img.naturalWidth === 0) {
						issues.push({
							rule: "broken-image",
							label: ctxLabel,
							selector: describeEl(img),
							detail: `src="${(img.getAttribute("src") ?? "").slice(0, 80)}" has naturalWidth=0`,
						});
						break;
					}
				}
			}

			return issues;
		},
		{
			label,
			checkOverlays,
			checkScrollAreas,
			checkGridRows,
			minPrimaryWidth: minPrimaryWidth ?? null,
			minCardWidth: minCardWidth ?? null,
			checkCursor,
			checkTables,
			checkImages,
			checkButtonTextOverflow,
		},
	);
}

export async function assertUxInvariants(
	page: Page,
	options: UxAuditOptions = {},
): Promise<UxViolation[]> {
	const violations = await collectUxInvariants(page, options);
	if (!options.collectOnly) {
		expect(
			violations,
			`UX/UI invariant violations at ${options.label ?? page.url()}:\n${JSON.stringify(violations, null, 2)}`,
		).toEqual([]);
	}
	return violations;
}
