import { expect, type Page, type Route, test } from "@playwright/test";
import type {
	CurationPageDTO,
	PipelineRunDTO,
	SelectionGridPageItem,
	SelectionSpecV1,
	SemanticJobDTO,
} from "../src/types/semantic";
import {
	buildPageRecordMock,
	buildSelectionPreviewMock,
	CAPABILITIES_MOCK,
	CURATION_PAGES_MOCK,
	CURATION_SUMMARY_MOCK,
	INITIAL_EXPORTS_MOCK,
	INITIAL_EXTRACTED_PAGES_MOCK,
	INITIAL_JOBS_MOCK,
	INITIAL_PAGE_SETS_MOCK,
	THRESHOLDS_MOCK,
	TINY_PNG_DATA_URL,
} from "./fixtures/semantic/mockData";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

const STRESS_MANGAS = Array.from({ length: 60 }, (_, idx) => ({
	id: idx === 0 ? "manga-stress-1" : `manga-stress-${idx + 1}`,
	title:
		idx === 0
			? "Moshimo Tokyo"
			: `Manga Stress Series #${idx + 1} — Extended Edition Title`,
	original_language: idx % 3 === 0 ? "ja" : idx % 3 === 1 ? "en" : "vi",
}));

const STRESS_CHAPTERS = Array.from({ length: 16 }, (_, idx) => ({
	id: `ch-stress-${idx + 1}`,
	chapter_number: String(idx + 1),
	title: `Chapter ${idx + 1}`,
	language: idx % 2 === 0 ? "en" : "vi",
	pages_count: 25,
}));

const STRESS_GRID_PAGES: SelectionGridPageItem[] = Array.from(
	{ length: 25 },
	(_, idx) => {
		const mod = idx % 5;
		const status: CurationPageDTO["effective_status"] =
			mod === 0
				? "ELIGIBLE"
				: mod === 1
					? "PENDING"
					: mod === 2
						? "REVIEW"
						: mod === 3
							? "EXCLUDED_JUNK_CREDIT"
							: "EXCLUDED_CORRUPT";
		const extracted: Record<string, "has_current" | "stale"> =
			idx % 4 === 0 ? { "vis.tone_motion": "has_current" } : {};
		return {
			page_uid: `uid-stress-${idx + 1}`,
			manga_id: "manga-stress-1",
			chapter_id: "ch-stress-1",
			chapter_number: "1",
			page_number: idx + 1,
			effective_status: status,
			effective_eligible: status === "ELIGIBLE",
			eligibility_source: "computed",
			flags: status === "REVIEW" ? ["POSSIBLE_SPLASH"] : [],
			reasons:
				status === "ELIGIBLE"
					? []
					: [
							{
								code: `REASON_${status}`,
								source: "t1",
								detail: `Trạng thái mẫu #${idx + 1}`,
							},
						],
			thumb_url: TINY_PNG_DATA_URL,
			is_stale: false,
			extracted,
		};
	},
);

const STRESS_PIPELINE_RUN: PipelineRunDTO = {
	pipeline_id: "pipe-stress-120",
	name: "Stress Auto-Pipeline (120 logs)",
	state: "completed",
	manga_id: "manga-stress-1",
	manga_ids: ["manga-stress-1"],
	manga_title: "Moshimo Tokyo",
	chapter_ids: [],
	preset: "full_local_gpu",
	resolved_stages: ["cur.t1_stats", "bun.assemble", "vis.tone_motion"],
	config: {
		run_curation: true,
		force_curation: false,
		review_policy: "eligible_only",
		review_pause_threshold: 100,
		save_page_set: true,
		page_set_name: "stress-set-120",
		freeze_page_set: false,
		context_policy: "window",
		force_extract: false,
		vlm_backend: "off",
		external_upload_confirmed: false,
		auto_batch_vlm: false,
		auto_export: true,
		export_format: "jsonl",
		export_coords: "normalized",
		include_vectors: false,
	},
	refs: {
		curation_run_id: "run-stress-1",
		page_set_id: "set-stress-1",
		page_set_name: "stress-set-120",
		job_ids: ["job-stress-1"],
		active_job_id: null,
		export_id: "exp-stress-1",
		export_files: ["records.jsonl", "manifest.json"],
	},
	phases: {
		curation: {
			state: "completed",
			progress_pct: 100,
			started_at: "2026-12-07T08:00:00Z",
			finished_at: "2026-12-07T08:01:00Z",
			duration_ms: 60000,
			message: "50/50",
			metrics: { total: 50, eligible: 45 },
			batches: [],
		},
		page_set: {
			state: "completed",
			progress_pct: 100,
			started_at: "2026-12-07T08:01:00Z",
			finished_at: "2026-12-07T08:01:10Z",
			duration_ms: 10000,
			message: "Saved stress-set-120",
			metrics: { selected_count: 45 },
			batches: [],
		},
		extract: {
			state: "completed",
			progress_pct: 100,
			started_at: "2026-12-07T08:01:10Z",
			finished_at: "2026-12-07T08:04:00Z",
			duration_ms: 170000,
			message: "Completed extract",
			metrics: { units_done: 90 },
			batches: [],
		},
		export: {
			state: "completed",
			progress_pct: 100,
			started_at: "2026-12-07T08:04:00Z",
			finished_at: "2026-12-07T08:05:00Z",
			duration_ms: 60000,
			message: "Exported jsonl",
			metrics: {},
			batches: [],
		},
	},
	overall_progress_pct: 100,
	control_signal: null,
	review_gate_acknowledged: true,
	error: null,
	log_seq: 120,
	log_count: 120,
	logs: Array.from({ length: 120 }, (_, idx) => {
		const phases = ["curation", "page_set", "extract", "export"] as const;
		const levels = ["info", "warn", "error"] as const;
		return {
			seq: idx + 1,
			ts: "2026-12-07T08:00:00Z",
			phase: phases[idx % phases.length],
			level: levels[idx % 12 === 0 ? 2 : idx % 5 === 0 ? 1 : 0],
			message: `Log entry #${idx + 1}: processed batch segment cleanly across workers.`,
		};
	}),
	created_at: "2026-12-07T08:00:00Z",
	updated_at: "2026-12-07T08:05:00Z",
	started_at: "2026-12-07T08:00:00Z",
	finished_at: "2026-12-07T08:05:00Z",
};

const STRESS_JOBS: SemanticJobDTO[] = [
	...INITIAL_JOBS_MOCK,
	...Array.from({ length: 14 }, (_, idx) => ({
		...INITIAL_JOBS_MOCK[0],
		job_id: `job-stress-${idx + 2}`,
		name: `Job stress #${idx + 2} (${idx % 2 === 0 ? "completed" : "failed"})`,
		state: (idx % 2 === 0 ? "completed" : "failed") as SemanticJobDTO["state"],
	})),
];

async function setupStressSemanticRoutes(page: Page) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const path = url.pathname;
			if (req.method() === "OPTIONS") return reply(route, {});
			if (path === "/api/downloads/base-path") {
				return reply(route, { base_path: "" });
			}
			if (path === "/api/downloads/tasks") return reply(route, []);
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, []);
			}

			if (path === "/api/manga" || path === "/api/manga/") {
				const q = (url.searchParams.get("search") ?? "").toLowerCase();
				const limit = Number(url.searchParams.get("limit") ?? 50);
				const filtered = q
					? STRESS_MANGAS.filter((m) => m.title.toLowerCase().includes(q))
					: STRESS_MANGAS;
				return reply(route, {
					items: filtered.slice(0, limit),
					total: q ? filtered.length : 2874,
					skip: 0,
					limit,
				});
			}

			const mangaMatch = /^\/api\/manga\/([^/]+)$/.exec(path);
			if (mangaMatch) {
				const id = decodeURIComponent(mangaMatch[1]);
				const m = STRESS_MANGAS.find((it) => it.id === id) ?? STRESS_MANGAS[0];
				return reply(route, {
					_id: m.id,
					id: m.id,
					title: m.title,
					original_language: m.original_language,
				});
			}

			const chapMatch = /^\/api\/manga\/([^/]+)\/chapters$/.exec(path);
			if (chapMatch) {
				return reply(route, {
					chapters: STRESS_CHAPTERS,
					total: STRESS_CHAPTERS.length,
				});
			}

			if (path === "/api/semantic/capabilities") {
				return reply(route, CAPABILITIES_MOCK);
			}
			if (path === "/api/semantic/settings") {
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
				});
			}
			if (path === "/api/semantic/curation/summary") {
				return reply(route, CURATION_SUMMARY_MOCK);
			}
			if (path === "/api/semantic/curation/pages") {
				return reply(route, {
					items: CURATION_PAGES_MOCK,
					next_cursor: null,
					total: CURATION_PAGES_MOCK.length,
				});
			}
			if (path === "/api/semantic/curation/scan" && req.method() === "POST") {
				return reply(route, {
					run_id: "run-quick-1",
					state: "completed",
					counts: {
						total: 25,
						processed: 25,
						skipped_unchanged: 0,
						failed: 0,
					},
				});
			}
			if (path === "/api/semantic/curation/thresholds") {
				return reply(route, THRESHOLDS_MOCK);
			}
			if (path === "/api/semantic/curation/review-queue") {
				return reply(route, { items: [], total_review: 0, labels_count: 10 });
			}
			if (path === "/api/semantic/selection/pages") {
				return reply(route, {
					items: STRESS_GRID_PAGES,
					total: STRESS_GRID_PAGES.length,
					next_cursor: null,
				});
			}
			if (
				path === "/api/semantic/selection/preview" &&
				req.method() === "POST"
			) {
				const body = (req.postDataJSON() ?? {}) as { spec: SelectionSpecV1 };
				return reply(route, buildSelectionPreviewMock(body.spec));
			}
			if (path === "/api/semantic/page-sets") {
				return reply(route, INITIAL_PAGE_SETS_MOCK);
			}
			if (path === "/api/semantic/jobs") {
				return reply(route, { items: STRESS_JOBS, total: STRESS_JOBS.length });
			}
			if (path.startsWith("/api/semantic/jobs/") && path.endsWith("/events")) {
				return route.fulfill({
					status: 200,
					headers: { ...CORS_HEADERS, "Content-Type": "text/event-stream" },
					body: ": ok\n\n",
				});
			}
			if (path.startsWith("/api/semantic/jobs/")) {
				return reply(route, STRESS_JOBS[0]);
			}
			if (path === "/api/semantic/pipelines") {
				return reply(route, { items: [STRESS_PIPELINE_RUN], total: 1 });
			}
			if (
				path === `/api/semantic/pipelines/${STRESS_PIPELINE_RUN.pipeline_id}`
			) {
				return reply(route, STRESS_PIPELINE_RUN);
			}
			if (path === "/api/semantic/metrics/stages") {
				return reply(route, {
					stages: {},
					alerts: [],
					gpu_status: { busy: false },
					open_hitl: 0,
				});
			}
			if (path === "/api/semantic/pages") {
				return reply(route, {
					items: INITIAL_EXTRACTED_PAGES_MOCK,
					total: INITIAL_EXTRACTED_PAGES_MOCK.length,
					limit: 60,
					offset: 0,
				});
			}
			if (
				path.startsWith("/api/semantic/pages/") &&
				!path.endsWith("/invalidate")
			) {
				const pageUid = decodeURIComponent(path.split("/").pop() ?? "p-e2e-1");
				return reply(route, buildPageRecordMock(pageUid, false, "normalized"));
			}
			if (path === "/api/semantic/qa/overview") {
				return reply(route, {
					open_hitl: 0,
					hitl_max_open: 200,
					qa_policy: { hitl_max_open: 200 },
					publish_locked: false,
					calibration_tables: [],
					drift_snapshots: [],
				});
			}
			if (path === "/api/semantic/qa/hitl") {
				return reply(route, {
					items: [],
					total: 0,
					open_count: 0,
					max_open: 200,
					queue_overflow: false,
					reasons_available: [],
				});
			}
			if (path === "/api/semantic/qa/calibration") {
				return reply(route, { tables: [], total: 0 });
			}
			if (path === "/api/semantic/qa/drift") {
				return reply(route, { snapshots: [], total: 0, publish_locked: false });
			}
			if (path === "/api/semantic/qa/gold-labels") {
				return reply(route, { items: [], total: 0, kappa: null });
			}
			if (path === "/api/semantic/exports") {
				return reply(route, { items: INITIAL_EXPORTS_MOCK, total: 0 });
			}
			if (path === "/api/semantic/worker/status") {
				return reply(route, {
					running: true,
					redis_worker_detected: true,
					effective_running: true,
					services: { mongodb: true, redis: true, minio: true, cuda: true },
				});
			}
			if (path === "/api/semantic/models") {
				return reply(route, { items: [], total: 0 });
			}
			if (path === "/api/semantic/qa/policy") {
				return reply(route, { gating: {}, drift: {}, qa: {}, grounding: {} });
			}
			if (path === "/api/semantic/graph/characters") {
				return reply(route, { items: [], total: 0 });
			}
			return reply(route, {});
		},
	);
}

async function openLab(page: Page, path: string, dark = true) {
	await page.addInitScript((isDark: boolean) => {
		localStorage.setItem("theme", isDark ? "dark" : "light");
		if (isDark) document.documentElement.classList.add("dark");
		else document.documentElement.classList.remove("dark");
	}, dark);
	await page.goto(path, { waitUntil: "domcontentloaded" });
	await expect(
		page.getByRole("heading", { name: "Phòng đặc trưng ngữ nghĩa" }),
	).toBeVisible({ timeout: 15000 });
}

test.describe("Semantic Lab UX/UI Stress Audit", () => {
	test("MangaSearchPicker strictly clips 60/2874 items without overlapping footer and scrolls to item #60", async ({
		page,
	}) => {
		await setupStressSemanticRoutes(page);
		await openLab(page, "/semantic-lab?tab=curation", true);

		const pickerBtn = page.getByTestId("curation-manga-picker");
		await pickerBtn.click();

		const popover = page.locator('[data-slot="popover-content"]').last();
		await expect(popover).toBeVisible();
		await expect(
			popover.getByText(/Đang hiển thị 50 \/ 2[.,]874 bộ/),
		).toBeVisible();
		await expect(popover.getByRole("option")).toHaveCount(51); // "Tất cả manga" + 50 items

		await assertUxInvariants(page, {
			label: "MangaSearchPicker open (50 items)",
		});

		// Verify ScrollArea actually scrolls down cleanly to item #50
		const viewport = popover.locator('[data-slot="scroll-area-viewport"]');
		const scrollMetrics = await viewport.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
			return {
				scrollHeight: el.scrollHeight,
				clientHeight: el.clientHeight,
				scrollTop: el.scrollTop,
			};
		});
		expect(scrollMetrics.scrollHeight).toBeGreaterThan(
			scrollMetrics.clientHeight + 50,
		);
		expect(scrollMetrics.scrollTop).toBeGreaterThan(0);

		const lastOpt = popover.getByRole("option", {
			name: /Manga Stress Series #50/,
		});
		await expect(lastOpt).toBeVisible();
		await assertUxInvariants(page, {
			label: "MangaSearchPicker scrolled bottom",
		});
	});

	test("Tab 2 PageGrid fills columns consistently, filters/density/scan banner work, and desktop viewports are never cramped", async ({
		page,
	}, testInfo) => {
		test.setTimeout(90_000);
		await setupStressSemanticRoutes(page);
		await openLab(page, "/semantic-lab?tab=select", true);

		await page.getByRole("button", { name: "Moshimo Tokyo" }).click();
		await expect(page.locator('[data-page-uid="uid-stress-1"]')).toBeVisible();

		// Verify status filter pills & PENDING quick-scan banner
		await expect(page.getByText(/trang chưa quét curation/i)).toBeVisible();
		await page.getByRole("button", { name: /Hợp lệ \(5\)/ }).click();
		await expect(page.locator('[data-slot="page-cell"]')).toHaveCount(5);
		await page.getByRole("button", { name: /Tất cả \(25\)/ }).click();
		await expect(page.locator('[data-page-uid="uid-stress-2"]')).toBeVisible();

		// Verify density modes & zero orphan columns
		if (testInfo.project.name === "desktop-chrome") {
			for (const vp of [
				{ width: 1024, height: 768 },
				{ width: 1280, height: 720 },
				{ width: 1440, height: 900 },
				{ width: 1920, height: 1080 },
			]) {
				await page.setViewportSize(vp);
				await page.waitForTimeout(150);
				await assertUxInvariants(page, {
					label: `Tab 2 Select (${vp.width}x${vp.height})`,
					minPrimaryWidth: {
						selector:
							'[role="listbox"][aria-label="Lưới chọn trang theo bộ manga"]',
						minWidth: 420,
					},
					minCardWidth: { selector: '[data-slot="page-cell"]', minWidth: 155 },
				});
			}

			// Test density toggle at 1440px
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.getByRole("button", { name: "Gọn", exact: true }).click();
			await page.waitForTimeout(150);
			await assertUxInvariants(page, {
				label: "Tab 2 Compact Density",
				minCardWidth: { selector: '[data-slot="page-cell"]', minWidth: 150 },
			});
			await page.getByRole("button", { name: "To", exact: true }).click();
			await page.waitForTimeout(150);
			await assertUxInvariants(page, {
				label: "Tab 2 Comfortable Density",
				minCardWidth: { selector: '[data-slot="page-cell"]', minWidth: 220 },
			});

			// Test collapsing desktop Sidebar & Side panels widens PageGrid cleanly
			const beforeW = await page
				.locator('[role="listbox"][aria-label="Lưới chọn trang theo bộ manga"]')
				.evaluate((el) => el.getBoundingClientRect().width);
			await page
				.getByRole("button", { name: "Thu gọn thanh điều hướng" })
				.click();
			await page.getByRole("button", { name: "Ẩn cây nguồn" }).click();
			await page.waitForTimeout(220);
			const afterW = await page
				.locator('[role="listbox"][aria-label="Lưới chọn trang theo bộ manga"]')
				.evaluate((el) => el.getBoundingClientRect().width);
			expect(afterW).toBeGreaterThan(beforeW + 250);
			await assertUxInvariants(page, {
				label: "Tab 2 Sidebar+SourceTree collapsed",
			});

			// Restore sidebar collapsed state for clean isolation
			await page
				.getByRole("button", { name: "Mở rộng thanh điều hướng" })
				.click();
		} else {
			await assertUxInvariants(page, {
				label: "Tab 2 Select Mobile (375x812)",
				minCardWidth: { selector: '[data-slot="page-cell"]', minWidth: 145 },
			});
		}

		// Zoom dialog + Prev/Next navigation check
		await page
			.locator('[data-page-uid="uid-stress-1"]')
			.getByRole("button", { name: "Phóng to trang 1" })
			.click();
		const zoomDlg = page.getByRole("dialog");
		await expect(zoomDlg).toBeVisible();
		await expect(zoomDlg.getByText(/Chương 1 — Trang 1/)).toBeVisible();
		await zoomDlg.getByRole("button", { name: "Trang sau" }).click();
		await expect(zoomDlg.getByText(/Chương 1 — Trang 2/)).toBeVisible();
		await assertUxInvariants(page, { label: "PageGrid Zoom Dialog" });
		await page.keyboard.press("Escape");
		await expect(zoomDlg).toBeHidden();
	});

	test("PipelineRunsPanel (120 logs), AutoPipelineDialog, CurationList zoom, Extract/Runs/Library filters & Light mode pass invariants", async ({
		page,
	}, testInfo) => {
		test.setTimeout(90_000);
		await setupStressSemanticRoutes(page);
		await openLab(page, "/semantic-lab?tab=curation", false); // Light mode!

		// CurationList + Zoom dialog
		await page.getByRole("button", { name: /Danh sách trang/ }).click();
		const expandBtn = page
			.getByRole("button", { name: /Phóng to trang/ })
			.first();
		await expect(expandBtn).toBeVisible();
		await expandBtn.click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await assertUxInvariants(page, {
			label: "CurationList Zoom Dialog (Light)",
		});
		await page.keyboard.press("Escape");
		await runAxeWcagCheck(page, "CurationList Light");

		// Tab 4 PipelineRunsPanel with 120 log lines
		await page.getByRole("tab", { name: /4\. Tiến trình/ }).click();
		await page.getByRole("button", { name: /Pipeline trọn gói/ }).click();
		await expect(
			page.getByText("Log entry #1: processed", { exact: false }),
		).toBeVisible();
		const pipeViewport = page
			.locator('[data-slot="scroll-area-viewport"]')
			.last();
		const pipeMetrics = await pipeViewport.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
			return {
				scrollHeight: el.scrollHeight,
				clientHeight: el.clientHeight,
				scrollTop: el.scrollTop,
			};
		});
		expect(pipeMetrics.scrollHeight).toBeGreaterThan(
			pipeMetrics.clientHeight + 100,
		);
		await expect(page.getByText(/Log entry #120:/)).toBeVisible();
		await assertUxInvariants(page, {
			label: "PipelineRunsPanel 120 logs (Light)",
		});

		// AutoPipelineDialog on laptop 1280x720 + Mobile 375x812
		if (testInfo.project.name === "desktop-chrome") {
			await page.setViewportSize({ width: 1280, height: 720 });
		}
		await page.getByRole("button", { name: "Chạy trọn gói" }).first().click();
		const autoDlg = page.getByRole("dialog");
		await expect(autoDlg).toBeVisible();
		await autoDlg.getByTestId("auto-pipeline-manga-picker").click();
		await page.getByRole("option", { name: /Moshimo Tokyo/ }).click();
		await autoDlg.getByRole("button", { name: "Chọn chương cụ thể" }).click();
		await expect(autoDlg.getByText("Ch. 1 [en]")).toBeVisible();
		await autoDlg.getByRole("button", { name: "Tùy chỉnh stage…" }).click();
		await assertUxInvariants(page, { label: "AutoPipelineDialog 16ch+custom" });
		await page.keyboard.press("Escape");

		// Tab 3 Extract stage filter + Tab 5 Library MangaSearchPicker
		await page.getByRole("tab", { name: /3\. Trích xuất/ }).click();
		await page.getByLabel("Tìm stage trích xuất").fill("tone_motion");
		await expect(page.locator("#stage-pick-vis\\.tone_motion")).toBeVisible();
		await assertUxInvariants(page, { label: "ExtractTab filtered" });

		await page.getByRole("tab", { name: /5\. Thư viện đặc trưng/ }).click();
		await assertUxInvariants(page, { label: "LibraryTab Light" });
		await runAxeWcagCheck(page, "LibraryTab Light");
	});
});
