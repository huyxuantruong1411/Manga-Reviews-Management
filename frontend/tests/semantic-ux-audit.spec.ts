import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { expect, type Page, type Route, test } from "@playwright/test";
import {
	buildPageRecordMock,
	buildSelectionPreviewMock,
	CAPABILITIES_MOCK,
	CHAPTERS_MOCK,
	CURATION_PAGES_MOCK,
	CURATION_SUMMARY_MOCK,
	GRID_PAGES_BY_MANGA,
	INITIAL_EXPORTS_MOCK,
	INITIAL_EXTRACTED_PAGES_MOCK,
	INITIAL_JOBS_MOCK,
	INITIAL_PAGE_SETS_MOCK,
	MANGAS_MOCK,
	REVIEW_QUEUE_ITEMS_MOCK,
	THRESHOLDS_MOCK,
} from "./fixtures/semantic/mockData";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const UX_AUDIT_DIR = path.join(REPO_ROOT, ".local", "ux-audit");
const BUDGET_PATH = path.join(
	REPO_ROOT,
	"scripts",
	"semantic",
	"ux_budget.json",
);

const IS_BASELINE = process.env.UX_AUDIT_MODE === "baseline";

const ALL_TABS = [
	"curation",
	"select",
	"extract",
	"runs",
	"library",
	"review",
	"exports",
	"settings",
] as const;

const VIEWPORTS = [
	{ name: "375", width: 375, height: 812 },
	{ name: "768", width: 768, height: 1024 },
	{ name: "1280", width: 1280, height: 800 },
	{ name: "1920", width: 1920, height: 1080 },
] as const;

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

let cachedAxeSource: string | null = null;
function getAxeSource(): string {
	if (cachedAxeSource !== null) return cachedAxeSource;
	const reqFromPkg = createRequire(new URL("../package.json", import.meta.url));
	const cliPkg = reqFromPkg.resolve("@axe-core/cli/package.json");
	const axePath = createRequire(cliPkg).resolve("axe-core/axe.min.js");
	cachedAxeSource = fs.readFileSync(axePath, "utf8");
	return cachedAxeSource;
}

interface MockAuditOptions {
	mode?: "populated" | "empty" | "error" | "loading";
	failMutations?: boolean;
}

async function setupAuditRoutes(
	page: Page,
	options: MockAuditOptions = {},
): Promise<{
	settingsRequests: string[];
	mutationAttempts: Array<{ url: string; method: string }>;
}> {
	const { mode = "populated", failMutations = false } = options;
	const settingsRequests: string[] = [];
	const mutationAttempts: Array<{ url: string; method: string }> = [];

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const p = url.pathname;
			const method = req.method();

			if (method === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}

			if (
				p.startsWith("/api/semantic/settings") ||
				p.startsWith("/api/semantic/models") ||
				p.startsWith("/api/semantic/qa/policy") ||
				p.startsWith("/api/semantic/ops/")
			) {
				settingsRequests.push(p);
			}

			if (
				failMutations &&
				["POST", "PUT", "DELETE", "PATCH"].includes(method) &&
				p.startsWith("/api/semantic/") &&
				!p.includes("/selection/preview")
			) {
				mutationAttempts.push({ url: p, method });
				return reply(
					route,
					{
						detail: {
							code: "FORCED_AUDIT_500",
							message: "Lỗi mô phỏng từ UX Audit",
							hint: "Thử lại sau khi kiểm tra kết nối.",
						},
					},
					500,
				);
			}

			if (mode === "loading" && p !== "/api/semantic/capabilities") {
				await new Promise((r) => setTimeout(r, 1500));
			}

			if (p === "/api/manga") {
				return reply(route, { items: MANGAS_MOCK, total: MANGAS_MOCK.length });
			}
			if (/^\/api\/manga\/[^/]+$/.test(p)) {
				return reply(route, MANGAS_MOCK[0]);
			}
			if (/^\/api\/manga\/[^/]+\/chapters$/.test(p)) {
				return reply(route, {
					chapters: CHAPTERS_MOCK,
					total: CHAPTERS_MOCK.length,
				});
			}

			if (p === "/api/semantic/capabilities") {
				return reply(route, CAPABILITIES_MOCK);
			}

			if (mode === "error") {
				if (
					p === "/api/semantic/curation/summary" ||
					p === "/api/semantic/curation/pages" ||
					p === "/api/semantic/page-sets" ||
					p === "/api/semantic/jobs" ||
					p === "/api/semantic/pages" ||
					p === "/api/semantic/qa/summary" ||
					p === "/api/semantic/exports" ||
					p === "/api/semantic/worker/status"
				) {
					return reply(
						route,
						{
							detail: {
								code: "AUDIT_ERROR_STATE",
								message: "Lỗi tải dữ liệu mô phỏng",
							},
						},
						500,
					);
				}
			}

			if (mode === "empty") {
				if (p === "/api/semantic/curation/summary") {
					return reply(route, {
						counts: {
							total: 0,
							eligible: 0,
							review: 0,
							blocked: 0,
							pending: 0,
							need_rescan: 0,
							override_count: 0,
						},
						reasons_histogram: {},
						calibrations: [],
						latest_run: null,
					});
				}
				if (p === "/api/semantic/curation/pages") {
					return reply(route, { items: [], next_cursor: null, total: 0 });
				}
				if (p === "/api/semantic/page-sets") {
					return reply(route, { items: [], total: 0 });
				}
				if (p === "/api/semantic/jobs" || p === "/api/semantic/pipelines") {
					return reply(route, { items: [], total: 0 });
				}
				if (p === "/api/semantic/pages") {
					return reply(route, { items: [], total: 0, limit: 60, offset: 0 });
				}
				if (p === "/api/semantic/exports") {
					return reply(route, { items: [], total: 0 });
				}
				if (p === "/api/semantic/qa/hitl") {
					return reply(route, {
						items: [],
						total: 0,
						open_count: 0,
						max_open: 200,
						queue_overflow: false,
						reasons_available: [],
					});
				}
			}

			if (p === "/api/semantic/curation/summary") {
				return reply(route, CURATION_SUMMARY_MOCK);
			}
			if (p === "/api/semantic/curation/pages") {
				return reply(route, {
					items: CURATION_PAGES_MOCK,
					next_cursor: null,
					total: CURATION_PAGES_MOCK.length,
				});
			}
			if (p === "/api/semantic/curation/thresholds") {
				return reply(route, THRESHOLDS_MOCK);
			}
			if (p === "/api/semantic/curation/review-queue") {
				return reply(route, {
					items: REVIEW_QUEUE_ITEMS_MOCK,
					total_review: REVIEW_QUEUE_ITEMS_MOCK.length,
					labels_count: 3,
				});
			}
			if (p === "/api/semantic/selection/pages") {
				const mid = url.searchParams.get("manga_id") || "manga-1";
				const rows = GRID_PAGES_BY_MANGA[mid] ?? GRID_PAGES_BY_MANGA["manga-1"];
				return reply(route, {
					items: rows,
					total: rows.length,
					next_cursor: null,
				});
			}
			if (p === "/api/semantic/selection/preview" && method === "POST") {
				const body = (req.postDataJSON() ?? {}) as {
					spec: Parameters<typeof buildSelectionPreviewMock>[0];
				};
				return reply(route, buildSelectionPreviewMock(body.spec));
			}
			if (p === "/api/semantic/page-sets") {
				return reply(route, INITIAL_PAGE_SETS_MOCK);
			}
			if (p === "/api/semantic/jobs") {
				return reply(route, {
					items: INITIAL_JOBS_MOCK,
					total: INITIAL_JOBS_MOCK.length,
				});
			}
			if (p.startsWith("/api/semantic/jobs/") && p.endsWith("/events")) {
				return route.fulfill({
					status: 200,
					headers: { ...CORS_HEADERS, "Content-Type": "text/event-stream" },
					body: ": ok\n\n",
				});
			}
			if (p.startsWith("/api/semantic/jobs/")) {
				return reply(route, INITIAL_JOBS_MOCK[0]);
			}
			if (p === "/api/semantic/pipelines") {
				return reply(route, { items: [], total: 0 });
			}
			if (p === "/api/semantic/metrics/stages") {
				return reply(route, {
					stages: {},
					alerts: [],
					gpu_status: { busy: false },
				});
			}
			if (p === "/api/semantic/pages") {
				return reply(route, {
					items: INITIAL_EXTRACTED_PAGES_MOCK,
					total: INITIAL_EXTRACTED_PAGES_MOCK.length,
					limit: 60,
					offset: 0,
				});
			}
			if (p.startsWith("/api/semantic/pages/")) {
				return reply(route, buildPageRecordMock("u-ex-1", false, "normalized"));
			}
			if (p === "/api/semantic/exports") {
				return reply(route, {
					items: INITIAL_EXPORTS_MOCK,
					total: INITIAL_EXPORTS_MOCK.length,
				});
			}
			if (
				p === "/api/semantic/qa/summary" ||
				p === "/api/semantic/qa/overview"
			) {
				return reply(route, {
					tier_counts: { T0: 10, T1A: 2, T2_HITL: 1 },
					publish_counts: { published: 12, held: 1 },
					hitl: {
						open: 1,
						resolved: 2,
						rejected: 0,
						max_open: 200,
						queue_overflow: false,
					},
					drift: { max_psi: 0.05, publish_locked: false, lock_reason: null },
					operational_metrics: {
						held_backlog: { open: 1, limit: 200, ratio: 0.005 },
						contradiction_rate: 0.04,
						calibration_coverage: 0.75,
						human_agreement_rate: 0.92,
					},
				});
			}
			if (p === "/api/semantic/qa/hitl") {
				return reply(route, {
					items: [],
					total: 0,
					open_count: 0,
					max_open: 200,
					queue_overflow: false,
					reasons_available: [],
				});
			}
			if (p === "/api/semantic/qa/calibration") {
				return reply(route, { items: [], tables: [], total: 0 });
			}
			if (p === "/api/semantic/qa/drift") {
				return reply(route, {
					snapshots: [],
					publish_locked: false,
					lock_reason: null,
				});
			}
			if (p === "/api/semantic/qa/golden") {
				return reply(route, {
					total_labels: 0,
					by_level: {},
					double_annotated_pairs: 0,
					test_retest_kappa: null,
					latest_split: null,
				});
			}
			if (p === "/api/semantic/qa/golden/labels") {
				return reply(route, { items: [], total: 0 });
			}
			if (p === "/api/semantic/qa/gold/eval-runs") {
				return reply(route, { items: [], total: 0 });
			}
			if (p === "/api/semantic/settings") {
				return reply(route, {
					enabled: true,
					profile: "gpu6",
					runtime_python_path: "",
					runtime_keep_warm: true,
					runtime_idle_ttl_s: 300,
					auto_start_worker: false,
					models_dir: "semantic_models",
					lance_dir: "semantic_lancedb",
					artifact_prefix: "semantic",
					allow_noncommercial_models: false,
					allow_cpu_slow: false,
					vlm_backend: "off",
					vlm_allow_external_upload: false,
					vlm_max_pages_per_job: 50,
					vlm_gemini_model: "gemini-2.5-flash",
					vlm_ollama_url: "",
					vlm_ollama_model: "qwen2.5-vl:7b",
					vlm_openai_base_url: "http://127.0.0.1:8001/v1",
					vlm_openai_model: "Qwen/Qwen2.5-VL-7B-Instruct",
					max_pages_per_job: 2000,
					max_pages_per_set: 5000,
					confirm_pages: 50,
					has_gemini_api_key: false,
					has_vlm_openai_api_key: false,
					env_file_exists: true,
				});
			}
			if (p === "/api/semantic/worker/status") {
				return reply(route, {
					running: true,
					managed: true,
					external_running: false,
					redis_worker_detected: true,
					effective_running: true,
					pid: 4321,
					started_at: "2026-12-14T04:00:00Z",
					auto_start_worker: false,
					services: {
						mongodb: true,
						redis: true,
						minio: true,
						cuda: true,
						gpu_name: "NVIDIA GeForce GTX 1660 Ti",
						vram_mb: 6144,
						profile: "gpu6",
						gpu_lock: {
							busy: false,
							semantic_lock_held: false,
							holders: [],
							translation_busy: false,
						},
					},
					queues: {
						jobs_queued: 0,
						jobs_running: 0,
						curation_active: 0,
						pipelines_active: 0,
						hitl_open: 0,
					},
					log_tail: [],
				});
			}
			if (p === "/api/semantic/models") {
				return reply(route, { items: [], total: 0 });
			}
			if (p === "/api/semantic/qa/policy") {
				return reply(route, {
					config: {
						gating: {},
						drift: {},
						consistency: {},
						routing: { hitl_max_open: 50 },
					},
					config_hash: "abc123",
				});
			}
			if (p === "/api/semantic/ops/tasks") {
				return reply(route, { items: [], total: 0 });
			}
			if (p === "/api/semantic/activity/snapshot") {
				return reply(route, {
					worker: {
						running: true,
						effective_running: true,
						pid: 4321,
						services: {
							mongodb: true,
							redis: true,
							minio: true,
							cuda: true,
							gpu_name: "GTX 1660 Ti",
							vram_mb: 6144,
							profile: "gpu6",
							gpu_lock: {
								busy: false,
								semantic_lock_held: false,
								holders: [],
								translation_busy: false,
							},
						},
						queues: {
							jobs_queued: 0,
							jobs_running: 0,
							curation_active: 0,
							hitl_open: 0,
						},
						log_tail: [],
					},
					active_pipelines: [],
					active_curations: [],
					active_jobs: [],
					active_ops: [],
					events: [],
				});
			}
			if (p === "/api/semantic/activity/stream") {
				return route.fulfill({
					status: 200,
					contentType: "text/event-stream",
					body: 'data: {"type":"snapshot","events":[]}\n\n',
				});
			}
			return reply(route, {});
		},
	);

	return { settingsRequests, mutationAttempts };
}

async function openThemeLab(page: Page, tab: string, dark: boolean) {
	await page.addInitScript((isDark: boolean) => {
		localStorage.setItem("theme", isDark ? "dark" : "light");
		if (isDark) document.documentElement.classList.add("dark");
		else document.documentElement.classList.remove("dark");
	}, dark);
	await page.goto(`/semantic-lab?tab=${tab}`, {
		waitUntil: "domcontentloaded",
	});
	await expect(
		page.getByRole("heading", { name: "Phòng đặc trưng ngữ nghĩa" }),
	).toBeVisible({ timeout: 15000 });
	await page.waitForTimeout(260);
}

async function switchTab(page: Page, tab: string) {
	const byGuide = page.locator(`[data-guide-id="semantic-tab-${tab}"]`);
	if ((await byGuide.count()) > 0 && (await byGuide.first().isVisible())) {
		await byGuide.first().click();
	} else {
		await page.goto(`/semantic-lab?tab=${tab}`, {
			waitUntil: "domcontentloaded",
		});
	}
	await page.waitForTimeout(320);
}

test.describe("Semantic Lab UX Audit (§1 Protocol)", () => {
	test.skip(
		({ isMobile }) => isMobile,
		"Matrix audit already iterates 375/768/1280/1440 viewports under desktop-chrome",
	);
	test.setTimeout(180_000);

	test("Matrix audit: 8 tabs x 4 viewports x 2 themes (fonts, touch targets, overflow, tab rows, chrome, axe contrast)", async ({
		page,
	}) => {
		const subDir = path.join(UX_AUDIT_DIR, IS_BASELINE ? "before" : "after");
		fs.mkdirSync(subDir, { recursive: true });
		await setupAuditRoutes(page, { mode: "populated" });

		const metrics = {
			mode: IS_BASELINE ? "baseline" : "after",
			timestamp: new Date().toISOString(),
			max_nodes_below_12px: 0,
			nodes_below_12px_samples: [] as string[],
			touch_targets_below_40px: 0,
			touch_target_samples: [] as string[],
			max_horizontal_overflow_375_px: 0,
			tab_rows_375: 0,
			tab_rows_768: 0,
			chrome_height_desktop_1280_px: 0,
			chrome_height_mobile_375_px: 0,
			axe_serious_critical: 0,
			axe_color_contrast: 0,
			axe_samples: [] as Array<{
				label: string;
				id: string;
				targets: string[];
				summary?: string;
			}>,
		};

		for (const dark of [false, true]) {
			const themeName = dark ? "dark" : "light";
			for (const vp of VIEWPORTS) {
				await page.setViewportSize({ width: vp.width, height: vp.height });
				await openThemeLab(page, "curation", dark);

				// Measure chrome + tab rows at initial tab
				const shellStats = await page.evaluate(() => {
					const tabs = Array.from(
						document.querySelectorAll(
							'[data-guide-id="semantic-tablist"] [role="tab"]',
						),
					);
					const visibleTabs = tabs.filter(
						(el) => el.getBoundingClientRect().height > 0,
					);
					const rowTops = new Set(
						visibleTabs.map((el) =>
							Math.round(el.getBoundingClientRect().top / 6),
						),
					);
					const panel = document.querySelector('[role="tabpanel"]');
					const mainEl = document.querySelector("main") ?? document.body;
					const mainTop = mainEl.getBoundingClientRect().top;
					const panelTop = panel ? panel.getBoundingClientRect().top : mainTop;
					return {
						tabRows: rowTops.size,
						chromeHeight: Math.round(Math.max(0, panelTop - mainTop)),
					};
				});

				if (vp.name === "375") {
					metrics.tab_rows_375 = Math.max(
						metrics.tab_rows_375,
						shellStats.tabRows,
					);
					metrics.chrome_height_mobile_375_px = Math.max(
						metrics.chrome_height_mobile_375_px,
						shellStats.chromeHeight,
					);
				}
				if (vp.name === "768") {
					metrics.tab_rows_768 = Math.max(
						metrics.tab_rows_768,
						shellStats.tabRows,
					);
				}
				if (vp.name === "1280") {
					metrics.chrome_height_desktop_1280_px = Math.max(
						metrics.chrome_height_desktop_1280_px,
						shellStats.chromeHeight,
					);
				}

				for (const tab of ALL_TABS) {
					if (tab !== "curation") {
						await switchTab(page, tab);
					}

					const domStats = await page.evaluate(() => {
						const main = document.querySelector("main") ?? document.body;
						const below12: string[] = [];
						const smallTargets: string[] = [];

						const isVis = (el: Element): boolean => {
							const cs = getComputedStyle(el);
							if (
								cs.display === "none" ||
								cs.visibility === "hidden" ||
								cs.opacity === "0"
							) {
								return false;
							}
							const r = el.getBoundingClientRect();
							return r.width > 0.5 && r.height > 0.5;
						};

						const walker = document.createTreeWalker(
							main,
							NodeFilter.SHOW_TEXT,
						);
						const checkedEls = new Set<Element>();
						for (let node = walker.nextNode(); node; node = walker.nextNode()) {
							if (!node.textContent?.trim()) continue;
							const el = node.parentElement;
							if (!el || checkedEls.has(el)) continue;
							checkedEls.add(el);
							if (
								el.closest("svg") ||
								el.classList.contains("sr-only") ||
								el.getAttribute("aria-hidden") === "true" ||
								!isVis(el)
							) {
								continue;
							}
							const fsPx = Number.parseFloat(
								getComputedStyle(el).fontSize || "14",
							);
							if (fsPx < 11.9) {
								const guide =
									el
										.closest("[data-guide-id]")
										?.getAttribute("data-guide-id") ||
									el.className?.toString().slice(0, 40) ||
									el.tagName;
								below12.push(`${fsPx.toFixed(1)}px:${guide}`);
							}
						}

						const controls = main.querySelectorAll(
							'button, a, [role="button"], [role="tab"]',
						);
						for (const ctrl of controls) {
							if (!isVis(ctrl) || ctrl.classList.contains("sr-only")) continue;
							const r = ctrl.getBoundingClientRect();
							if (Math.min(r.width, r.height) < 39.5) {
								const lbl =
									ctrl.getAttribute("aria-label") ||
									ctrl.textContent?.trim().slice(0, 24) ||
									ctrl.tagName;
								smallTargets.push(
									`${Math.round(r.width)}x${Math.round(r.height)}:${lbl}`,
								);
							}
						}

						const overflow = Math.max(
							0,
							document.documentElement.scrollWidth -
								document.documentElement.clientWidth,
						);

						return {
							below12Count: below12.length,
							below12Samples: below12.slice(0, 8),
							smallTargetsCount: smallTargets.length,
							smallTargetSamples: smallTargets.slice(0, 8),
							overflow,
						};
					});

					metrics.max_nodes_below_12px = Math.max(
						metrics.max_nodes_below_12px,
						domStats.below12Count,
					);
					for (const s of domStats.below12Samples) {
						if (
							metrics.nodes_below_12px_samples.length < 20 &&
							!metrics.nodes_below_12px_samples.includes(s)
						) {
							metrics.nodes_below_12px_samples.push(`${tab}:${s}`);
						}
					}
					metrics.touch_targets_below_40px = Math.max(
						metrics.touch_targets_below_40px,
						domStats.smallTargetsCount,
					);
					for (const s of domStats.smallTargetSamples) {
						if (
							metrics.touch_target_samples.length < 20 &&
							!metrics.touch_target_samples.includes(s)
						) {
							metrics.touch_target_samples.push(`${tab}:${vp.name}:${s}`);
						}
					}
					if (vp.name === "375") {
						metrics.max_horizontal_overflow_375_px = Math.max(
							metrics.max_horizontal_overflow_375_px,
							domStats.overflow,
						);
					}

					// Run axe-core on 1280 (light & dark) and 375 (dark) for every tab
					if (vp.name === "1280" || (vp.name === "375" && dark)) {
						const hasAxe = await page.evaluate(
							() =>
								typeof (window as unknown as { axe?: unknown }).axe ===
								"object",
						);
						if (!hasAxe) {
							await page.addScriptTag({ content: getAxeSource() });
						}
						await page
							.waitForFunction(
								() => {
									const root = document.querySelector("main") ?? document.body;
									return !root.querySelector('[data-slot="skeleton"]');
								},
								undefined,
								{ timeout: 3000 },
							)
							.catch(() => {});
						// Wait for finite CSS/Web/Motion entrance animations (TabsContent fade-in-0,
						// Button transitions, AnimatedTabPanel) to settle at steady-state opacity=1
						// before measuring WCAG contrast.
						await page.evaluate(async () => {
							await new Promise((r) =>
								requestAnimationFrame(() => requestAnimationFrame(r)),
							);
							const root = document.querySelector("main") ?? document.body;
							const anims = root
								.getAnimations({ subtree: true })
								.filter((a) => {
									const timing = a.effect?.getTiming();
									return (
										a.playState === "running" &&
										timing != null &&
										timing.iterations !== Number.POSITIVE_INFINITY
									);
								});
							await Promise.race([
								Promise.all(anims.map((a) => a.finished.catch(() => {}))),
								new Promise((resolve) => setTimeout(resolve, 800)),
							]);
						});
						const axeViol = await page.evaluate(async () => {
							const w = window as unknown as {
								axe: {
									run: (
										ctx: unknown,
										opts: Record<string, unknown>,
									) => Promise<{
										violations: Array<{
											id: string;
											impact?: string;
											nodes: Array<{
												target: string[];
												failureSummary?: string;
											}>;
										}>;
									}>;
								};
							};
							const ctx = document.querySelector("main") ?? document.body;
							const res = await w.axe.run(ctx, {
								runOnly: {
									type: "tag",
									values: ["wcag2a", "wcag2aa", "wcag21aa"],
								},
							});
							return res.violations
								.filter(
									(v) => v.impact === "serious" || v.impact === "critical",
								)
								.map((v) => ({
									id: v.id,
									targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
									summary: v.nodes[0]?.failureSummary ?? "",
								}));
						});
						metrics.axe_serious_critical += axeViol.length;
						for (const v of axeViol) {
							if (v.id === "color-contrast") metrics.axe_color_contrast += 1;
							if (metrics.axe_samples.length < 20) {
								metrics.axe_samples.push({
									label: `${tab}-${vp.name}-${themeName}`,
									id: v.id,
									targets: v.targets,
									summary: v.summary,
								});
							}
						}
					}

					// Capture screenshots for representative viewports/themes
					if (vp.name === "1280" || (vp.name === "375" && dark)) {
						await page.screenshot({
							path: path.join(subDir, `${tab}-${vp.name}-${themeName}.png`),
						});
					}
				}
			}
		}

		// Save matrix metrics
		fs.mkdirSync(UX_AUDIT_DIR, { recursive: true });
		const outName = IS_BASELINE ? "baseline.json" : "after.json";
		const existing = fs.existsSync(path.join(UX_AUDIT_DIR, outName))
			? JSON.parse(fs.readFileSync(path.join(UX_AUDIT_DIR, outName), "utf-8"))
			: {};
		fs.writeFileSync(
			path.join(UX_AUDIT_DIR, outName),
			JSON.stringify({ ...existing, matrix: metrics }, null, 2),
			"utf-8",
		);

		if (!IS_BASELINE) {
			const budget = JSON.parse(fs.readFileSync(BUDGET_PATH, "utf-8"));
			expect(metrics.max_horizontal_overflow_375_px).toBeLessThanOrEqual(
				budget.max_horizontal_overflow_px,
			);
			expect(metrics.max_nodes_below_12px).toBeLessThanOrEqual(
				budget.max_content_nodes_below_12px,
			);
			expect(metrics.axe_serious_critical).toBeLessThanOrEqual(
				budget.max_axe_serious_critical,
			);
			expect(metrics.axe_color_contrast).toBeLessThanOrEqual(
				budget.max_axe_color_contrast,
			);
			expect(metrics.tab_rows_375).toBeLessThanOrEqual(budget.max_tab_rows_375);
			expect(metrics.tab_rows_768).toBeLessThanOrEqual(budget.max_tab_rows_768);
			expect(metrics.chrome_height_desktop_1280_px).toBeLessThanOrEqual(
				budget.max_chrome_height_desktop_px,
			);
			expect(metrics.chrome_height_mobile_375_px).toBeLessThanOrEqual(
				budget.max_chrome_height_mobile_px,
			);
		}
	});

	test("States (loading, empty, error), Keyboard, Reduced Motion & Forced-500 Mutations", async ({
		page,
	}) => {
		const silentMutations: string[] = [];

		// 1. Empty & Error CTAs check
		const stateCtaCounts: Record<string, number> = {};
		for (const stateMode of ["empty", "error"] as const) {
			await setupAuditRoutes(page, { mode: stateMode });
			await openThemeLab(page, "runs", true);
			await page.waitForTimeout(450);
			const panelButtons = await page
				.locator('[role="tabpanel"] button')
				.count();
			stateCtaCounts[stateMode] = panelButtons;
			if (!IS_BASELINE) {
				expect(
					panelButtons,
					`Expected >=1 actionable CTA on runs ${stateMode}`,
				).toBeGreaterThanOrEqual(1);
			}
			await page.unrouteAll();
		}

		// 2. Reduced motion check
		await setupAuditRoutes(page, { mode: "populated" });
		await page.emulateMedia({ reducedMotion: "reduce" });
		await openThemeLab(page, "curation", true);
		const maxAnimMs = await page.evaluate(() => {
			let maxDur = 0;
			for (const anim of document.getAnimations()) {
				const timing = anim.effect?.getComputedTiming();
				if (
					timing &&
					typeof timing.duration === "number" &&
					Number.isFinite(timing.duration)
				) {
					maxDur = Math.max(maxDur, timing.duration);
				}
			}
			return maxDur;
		});

		// 3. Keyboard arrow navigation on tablist
		const firstTab = page.locator('[role="tablist"] [role="tab"]').first();
		await firstTab.focus();
		await page.keyboard.press("ArrowRight");
		await page.waitForTimeout(100);
		const secondTabSelected = await page
			.locator('[role="tablist"] [role="tab"]')
			.nth(1)
			.getAttribute("aria-selected");
		expect(secondTabSelected).toBe("true");
		await page.unrouteAll();

		// 4. Forced 500 mutation check (UX-02 silent mutation detector)
		await setupAuditRoutes(page, { mode: "populated", failMutations: true });
		await openThemeLab(page, "runs", true);

		const checkMutationFeedback = async (
			actionName: string,
			trigger: () => Promise<void>,
		) => {
			await trigger();
			await page.waitForTimeout(450);
			const visibleFeedback = await page.evaluate(() => {
				const candidates = Array.from(
					document.querySelectorAll(
						'[data-slot="action-feedback"] [role="alert"], [role="alert"], [data-sonner-toast]',
					),
				);
				return candidates.some((el) => {
					const txt = el.textContent?.trim() ?? "";
					const r = el.getBoundingClientRect();
					return (
						r.height > 0 &&
						(txt.includes("FORCED_AUDIT_500") || txt.includes("Lỗi mô phỏng"))
					);
				});
			});
			if (!visibleFeedback) {
				silentMutations.push(actionName);
			}
		};

		// Trigger Pause on running job in RunsTab
		const pauseBtn = page.getByRole("button", { name: "Tạm dừng" });
		if ((await pauseBtn.count()) > 0) {
			await checkMutationFeedback("RunsTab.pauseJob", async () => {
				await pauseBtn.first().click();
			});
		}

		// Trigger Export submit in ExportsTab
		await switchTab(page, "exports");
		const exportBtn = page.getByRole("button", {
			name: /Tạo gói|Tạo bản xuất|Xuất dữ liệu/i,
		});
		await exportBtn
			.first()
			.waitFor({ state: "visible", timeout: 5000 })
			.catch(() => {});
		if ((await exportBtn.count()) > 0) {
			await checkMutationFeedback("ExportsTab.createExport", async () => {
				await exportBtn.first().click();
			});
		}
		// Ensure lazy ExportsTab initial fetches settle before counting SettingsTab requests
		await page.waitForLoadState("networkidle").catch(() => {});

		// 5. UX-14 Lazy settings fetch check (<= 3 requests on opening Tab 8)
		const settingsRequests: string[] = [];
		const onReq = (req: { url: () => string }) => {
			if (req.url().includes("/api/semantic/")) {
				settingsRequests.push(req.url());
			}
		};
		page.on("request", onReq);
		await switchTab(page, "settings");
		await page.waitForTimeout(500);
		page.off("request", onReq);
		if (!IS_BASELINE) {
			expect(
				settingsRequests.length,
				`Expected <= 3 initial requests when opening SettingsTab, saw: ${JSON.stringify(settingsRequests)}`,
			).toBeLessThanOrEqual(3);
		}

		// 6. UX-10 GuideTour open axe WCAG AA + aria-live check
		await switchTab(page, "curation");
		await page.getByRole("button", { name: "Tour hướng dẫn" }).click();
		await page.getByRole("button", { name: /Tour toàn bộ 8 tab/i }).click();
		const tourDialog = page.getByRole("dialog", { name: /Hướng dẫn bước/ });
		await expect(tourDialog).toBeVisible();
		const tourLiveText = await tourDialog
			.locator('[aria-live="polite"]')
			.innerText();
		expect(tourLiveText.trim().length).toBeGreaterThan(0);

		const hasAxe = await page.evaluate(
			() => typeof (window as unknown as { axe?: unknown }).axe === "object",
		);
		if (!hasAxe) {
			await page.addScriptTag({ content: getAxeSource() });
		}
		const tourAxeViolations = await page.evaluate(async () => {
			const w = window as unknown as {
				axe: {
					run: (
						ctx?: Element | Document,
						opts?: Record<string, unknown>,
					) => Promise<{
						violations: Array<{
							id: string;
							impact?: string;
							nodes: Array<{ target: string[] }>;
						}>;
					}>;
				};
			};
			const dlg = document.querySelector('[role="dialog"]');
			if (!dlg) return [];
			const res = await w.axe.run(dlg, {
				runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
			});
			return res.violations.filter(
				(v) => v.impact === "serious" || v.impact === "critical",
			);
		});
		if (!IS_BASELINE) {
			expect(
				tourAxeViolations,
				`Tour dialog axe violations: ${JSON.stringify(tourAxeViolations)}`,
			).toEqual([]);
		}
		await page.keyboard.press("Escape");
		await expect(tourDialog).toBeHidden();

		// Save behavior metrics
		fs.mkdirSync(UX_AUDIT_DIR, { recursive: true });
		const outName = IS_BASELINE ? "baseline.json" : "after.json";
		const existing = fs.existsSync(path.join(UX_AUDIT_DIR, outName))
			? JSON.parse(fs.readFileSync(path.join(UX_AUDIT_DIR, outName), "utf-8"))
			: {};
		fs.writeFileSync(
			path.join(UX_AUDIT_DIR, outName),
			JSON.stringify(
				{
					...existing,
					behavior: {
						state_cta_counts: stateCtaCounts,
						reduced_motion_max_duration_ms: maxAnimMs,
						silent_mutations_count: silentMutations.length,
						silent_mutations: silentMutations,
						settings_initial_requests: settingsRequests.length,
						tour_axe_serious_critical: tourAxeViolations.length,
					},
				},
				null,
				2,
			),
			"utf-8",
		);

		if (!IS_BASELINE) {
			const budget = JSON.parse(fs.readFileSync(BUDGET_PATH, "utf-8"));
			expect(maxAnimMs).toBeLessThanOrEqual(
				budget.max_reduced_motion_duration_ms,
			);
			expect(silentMutations).toEqual([]);
		}
	});
});
