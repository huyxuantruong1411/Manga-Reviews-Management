import { expect, type Page, type Route, test } from "@playwright/test";
import {
	buildManifestFromDatasets,
	buildReleasesListFixture,
	buildV11ArrowDatasets,
} from "./fixtures/insightsArrowFixtures";
import { TINY_PNG_DATA_URL } from "./fixtures/semantic/mockData";
import { collectUxInvariants, type UxViolation } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

const MOCK_MANGA = {
	_id: "m1",
	id: "m1",
	mangadex_id: "082b408a-9a6e-4380-aab6-b96141250746",
	title: "Moshimo Tokyo Sample",
	alt_titles: ["If Tokyo"],
	author: "Author A",
	artist: "Artist A",
	authors: ["Author A"],
	artists: ["Artist A"],
	description: "Sample manga synopsis for automated UX geometry verification.",
	status: "ongoing",
	content_rating: "safe",
	original_language: "ja",
	year: "2024",
	read_status: "reading",
	personal_rating: 8.5,
	rating: 8.5,
	tag_ids: ["t1", "t2"],
	links: [],
	tags: ["Action", "Slice of Life"],
	cover_url: TINY_PNG_DATA_URL,
	latest_chapter: "12",
	chapters_count: 2,
	added_at: "2026-12-01T00:00:00Z",
	created_at: "2026-12-01T00:00:00Z",
	updated_at: "2026-12-07T00:00:00Z",
};

const MOCK_CHAPTERS = [
	{
		id: "c1",
		_id: "c1",
		manga_id: "m1",
		chapter_number: "1",
		title: "Opening",
		language: "en",
		volume: "1",
		pages_count: 2,
		folder_name: "ch_01_en",
		storage_status: "downloaded",
	},
	{
		id: "c2",
		_id: "c2",
		manga_id: "m1",
		chapter_number: "2",
		title: "Continuation",
		language: "en",
		volume: "1",
		pages_count: 2,
		folder_name: "ch_02_en",
		storage_status: "downloaded",
	},
];

async function setupAllPagesMockRoutes(page: Page) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const path = url.pathname;
			if (req.method() === "OPTIONS") return reply(route, {});

			if (path === "/api/semantic/capabilities") {
				return reply(route, { profile: "gpu6", stages: [] });
			}
			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: true });
			}
			if (path === "/api/semantic/activity/snapshot") {
				return reply(route, {
					worker: {
						running: false,
						redis_worker_detected: false,
						effective_running: false,
						pid: null,
						started_at: null,
						auto_start_worker: false,
						services: {
							mongodb: true,
							redis: true,
							minio: true,
							cuda: false,
							gpu_name: "",
							vram_mb: 0,
							profile: "cpu",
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
							redis_queued: 0,
							redis_in_progress: 0,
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
			if (path === "/api/semantic/activity/stream") {
				return route.fulfill({
					status: 200,
					contentType: "text/event-stream",
					body: 'data: {"type":"snapshot","events":[]}\n\n',
				});
			}
			if (path.startsWith("/api/semantic/")) {
				return reply(route, { items: [], total: 0 });
			}
			if (path === "/api/downloads/base-path") {
				return reply(route, { base_path: "D:/MangaDownloads" });
			}
			if (path === "/api/downloads/tasks") {
				return reply(route, [
					{
						task_id: "dl-1",
						manga_id: "m1",
						manga_title: MOCK_MANGA.title,
						status: "completed",
						progress: 100,
						total_chapters: 2,
						completed_chapters: 2,
						target_dir: "D:/MangaDownloads/m1",
						created_at: "2026-12-06T00:00:00Z",
					},
				]);
			}
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, [
					{
						_id: "t1",
						mangadex_id: null,
						source: "custom",
						name: { en: "Action", vi: "Hành động" },
						group: "genre",
						count: 12,
					},
					{
						_id: "t2",
						mangadex_id: null,
						source: "custom",
						name: { en: "Slice of Life", vi: "Đời thường" },
						group: "theme",
						count: 8,
					},
				]);
			}
			if (path === "/api/manga" || path === "/api/manga/") {
				return reply(route, {
					items: [
						MOCK_MANGA,
						{ ...MOCK_MANGA, _id: "m2", id: "m2", title: "Sousou no Frieren" },
					],
					total: 2,
					skip: 0,
					limit: 50,
				});
			}
			if (path === "/api/manga/m1/chapters") {
				return reply(route, { chapters: MOCK_CHAPTERS, total: 2 });
			}
			if (path === "/api/manga/m1/reviews") {
				return reply(route, []);
			}
			if (path === "/api/manga/m1/reading-progress") {
				return reply(route, {});
			}
			if (path === "/api/manga/m1/history") {
				return reply(route, [
					{
						id: "h1",
						action: "sync",
						summary: "Synced metadata",
						created_at: "2026-12-07T01:00:00Z",
					},
				]);
			}
			if (path === "/api/manga/m1/covers") {
				return reply(route, {
					covers: [{ id: "cov1", volume: "1", url: TINY_PNG_DATA_URL }],
				});
			}
			if (path === "/api/manga/m1/recommendations") {
				return reply(route, { items: [] });
			}
			if (/^\/api\/manga\/[^/]+$/.test(path)) {
				return reply(route, MOCK_MANGA);
			}
			if (/^\/api\/chapters\/[^/]+$/.test(path)) {
				return reply(route, {
					chapter: MOCK_CHAPTERS[0],
					pages: [
						{
							page_number: 1,
							filename: "001.jpg",
							file_size: 20480,
							url: TINY_PNG_DATA_URL,
						},
						{
							page_number: 2,
							filename: "002.jpg",
							file_size: 21480,
							url: TINY_PNG_DATA_URL,
						},
					],
				});
			}
			if (path.startsWith("/api/creators/")) {
				return reply(route, {
					name: "Author A",
					mangas: [MOCK_MANGA],
					total: 1,
					average_rating: 8.5,
				});
			}
			if (path === "/api/panels/stats") {
				return reply(route, {
					total_panels: 12,
					total_mangas: 1,
					total_words: 140,
				});
			}
			if (path === "/api/panels/mangas") {
				return reply(route, [{ manga_id: "m1", title: MOCK_MANGA.title }]);
			}
			if (path === "/api/panels/search") {
				return reply(route, { items: [], total: 0 });
			}
			if (path === "/api/analytics") {
				return reply(route, {
					overview: {
						total_manga: 40,
						total_reviews: 12,
						average_rating: 8.4,
						status_distribution: { reading: 15, completed: 20, unread: 5 },
					},
					score_distribution: [{ score: 8, count: 12 }],
					top_tags: [{ tag_id: "t1", name: "Action", count: 12 }],
					manga_timeline: [{ period: "2026-10", count: 10 }],
					review_timeline: [{ period: "2026-10", count: 6 }],
					completed_timeline: [{ period: "2026-10", count: 4 }],
					metadata_distributions: {
						demographic: [{ name: "Seinen", value: 20 }],
						publishing_status: [{ name: "Ongoing", value: 25 }],
						original_language: [{ name: "ja", value: 38 }],
						content_rating: [{ name: "Safe", value: 36 }],
					},
					top_creators: {
						authors: [{ name: "Author A", count: 5 }],
						artists: [{ name: "Artist A", count: 5 }],
					},
					rating_insights: {
						demographic_ratings: [{ name: "Seinen", avg_rating: 8.4 }],
						status_ratings: [{ name: "Completed", avg_rating: 8.6 }],
					},
					year_distribution: { data: [], min_year: 2020, max_year: 2026 },
				});
			}
			if (path.startsWith("/api/analytics/")) {
				return reply(route, []);
			}
			if (path === "/api/analytics-lab/manifest") {
				const datasets = buildV11ArrowDatasets();
				return reply(route, buildManifestFromDatasets(datasets));
			}
			if (path === "/api/analytics-lab/releases") {
				return reply(route, buildReleasesListFixture());
			}
			if (
				path.startsWith("/api/analytics-lab/releases/") &&
				path.endsWith(".arrow")
			) {
				const dsName =
					path
						.split("/")
						.pop()
						?.replace(/\.arrow$/, "") ?? "";
				const datasets = buildV11ArrowDatasets();
				const buf = datasets[dsName];
				if (!buf) return reply(route, { detail: "Not found" }, 404);
				return route.fulfill({
					status: 200,
					headers: {
						...CORS_HEADERS,
						"Content-Type": "application/vnd.apache.arrow.stream",
					},
					body: Buffer.from(buf),
				});
			}
			if (path === "/api/audit-logs/actions") {
				return reply(route, { actions: ["create", "update", "sync"] });
			}
			if (path === "/api/audit-logs/stats") {
				return reply(route, {
					total_logs: 1,
					manga_logs: 1,
					review_logs: 0,
					system_logs: 0,
					last_24h_count: 1,
					action_counts: { sync: 1 },
				});
			}
			if (path === "/api/audit-logs") {
				return reply(route, {
					items: [
						{
							_id: "log1",
							timestamp: "2026-12-07T02:00:00Z",
							action: "sync",
							entity_type: "manga",
							entity_id: "6a0e4c3bcd623607054f0c32",
							entity_title: MOCK_MANGA.title,
							actor: "user",
							note: "Synced sample manga",
						},
					],
					total: 1,
					page: 1,
					limit: 20,
				});
			}
			if (path === "/api/sync/pools") {
				return reply(route, []);
			}
			if (path === "/api/sync/stats") {
				return reply(route, { total_pools: 0, total_runs: 0 });
			}
			if (path === "/api/sync/settings") {
				return reply(route, { schedule_enabled: false });
			}
			if (path === "/api/sync/logs" || path === "/api/sync/runs") {
				return reply(route, { items: [], total: 0 });
			}
			if (path === "/api/datalake-pool/stats") {
				return reply(route, {
					total_pool_mangas: 0,
					etl_ready_count: 0,
					total_chapters: 0,
					total_pages: 0,
				});
			}
			if (
				path.startsWith("/api/datalake-pool/mangas") ||
				path.startsWith("/api/datalake-pool/candidates") ||
				path.startsWith("/api/datalake-pool/creators")
			) {
				return reply(route, { items: [], total: 0, page: 1, page_size: 20 });
			}
			if (path === "/api/translation/capabilities") {
				return reply(route, {
					gpu_available: true,
					yolo_ready: true,
					manga_ocr_ready: true,
					lama_ready: true,
					providers: [],
					profiles: [],
					font_packs: [],
				});
			}
			if (
				path === "/api/translation/profiles" ||
				path === "/api/translation/providers" ||
				path === "/api/translation/fonts" ||
				path === "/api/translation/jobs"
			) {
				return reply(route, []);
			}
			if (path.startsWith("/api/translation/")) {
				return reply(route, { items: [], total: 0 });
			}
			if (path === "/api/manga-lists") {
				return reply(route, []);
			}
			if (path === "/api/tierboards") {
				return reply(route, []);
			}
			if (path === "/api/tierboards/pool-preview") {
				return reply(route, {
					total: 0,
					items: [],
					undated_completed_count: 0,
				});
			}
			return reply(route, {});
		},
	);
}

const ROUTES_TO_AUDIT = [
	"/",
	"/manga/m1",
	"/manga/m1/read/c1",
	"/panel-words-detector",
	"/translation",
	"/analytics",
	"/insights",
	"/tags",
	"/lists",
	"/tierlists",
	"/tierlists/new",
	"/author/Author%20A",
	"/tools",
	"/downloads",
	"/sync",
	"/datalake-pool",
	"/audit-logs",
];

test.describe("Site-Wide 13-Page UX/UI Geometry Audit", () => {
	test("audits all 13 non-Semantic-Lab routes across desktop breakpoints and mobile", async ({
		page,
	}, testInfo) => {
		test.setTimeout(120_000);
		await setupAllPagesMockRoutes(page);

		const pageErrors: string[] = [];
		page.on("pageerror", (err) => {
			pageErrors.push(err.message);
		});

		const viewports =
			testInfo.project.name === "desktop-chrome"
				? [
						{ width: 1024, height: 768 },
						{ width: 1280, height: 720 },
						{ width: 1440, height: 900 },
					]
				: [{ width: 375, height: 812 }];

		const allViolations: UxViolation[] = [];

		for (const routePath of ROUTES_TO_AUDIT) {
			for (const vp of viewports) {
				await page.setViewportSize(vp);
				await page.goto(routePath, { waitUntil: "domcontentloaded" });
				await page.waitForTimeout(350);

				const violations = await collectUxInvariants(page, {
					label: `${routePath} (${vp.width}x${vp.height})`,
					collectOnly: true,
				});
				allViolations.push(...violations);
			}
		}

		expect(pageErrors, `Runtime pageerror: ${pageErrors.join("; ")}`).toEqual(
			[],
		);
		expect(
			allViolations,
			`Site-wide UX/UI violations found:\n${JSON.stringify(allViolations, null, 2)}`,
		).toEqual([]);
	});

	test("keeps MangaDetail tab sidebar on the right and fills viewport width on /lists", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== "desktop-chrome",
			"Desktop wide-viewport layout regression check",
		);
		await setupAllPagesMockRoutes(page);
		await page.setViewportSize({ width: 1440, height: 900 });

		// 1. MangaDetailPage: "Danh mục truyện" sidebar must sit to the RIGHT of active tab panel, aligned at top
		await page.goto("/manga/m1", { waitUntil: "domcontentloaded" });
		const tabAside = page.locator("main aside", {
			hasText: /Danh mục truyện/i,
		});
		const tabPanel = page.locator('main [role="tabpanel"]').first();
		await expect(tabAside).toBeVisible();
		await expect(tabPanel).toBeVisible();
		const asideBox = await tabAside.boundingBox();
		const panelBox = await tabPanel.boundingBox();
		expect(asideBox).not.toBeNull();
		expect(panelBox).not.toBeNull();
		if (asideBox && panelBox) {
			expect(asideBox.x).toBeGreaterThanOrEqual(
				panelBox.x + panelBox.width - 4,
			);
			expect(Math.abs(asideBox.y - panelBox.y)).toBeLessThan(40);
		}

		// 2. /lists: main content container must fill >= 90% of <main> inner width (no wasted side gutters)
		await page.goto("/lists", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByRole("heading", { name: "Danh sách Manga" }),
		).toBeVisible();
		const fillRatio = await page.evaluate(() => {
			const main = document.querySelector("main");
			if (!main) return 0;
			const style = getComputedStyle(main);
			const innerW =
				main.clientWidth -
				Number.parseFloat(style.paddingLeft) -
				Number.parseFloat(style.paddingRight);
			const pageHeader = main.querySelector('[data-slot="page-header"]');
			if (!pageHeader || innerW <= 0) return 0;
			return pageHeader.getBoundingClientRect().width / innerW;
		});
		expect(fillRatio).toBeGreaterThanOrEqual(0.9);
	});

	test("uses MongoDB _id (never MangaDex UUID) for covers/recommendations and keeps visited tabs mounted", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== "desktop-chrome",
			"Desktop MangaDetail API & tab-caching regression check",
		);
		const mongoId = "6772a1b2c3d4e5f60718293a";
		const dexUuid = "7b1f7929-f3fd-4d2b-9b5a-1234567890ab";
		const requestedPaths: string[] = [];
		let chaptersRequests = 0;

		await setupAllPagesMockRoutes(page);
		await page.route(
			(url) => url.pathname.startsWith("/api/manga/"),
			async (route) => {
				const path = new URL(route.request().url()).pathname;
				requestedPaths.push(path);
				if (path === `/api/manga/${mongoId}/chapters`) {
					chaptersRequests += 1;
					return reply(route, {
						chapters: MOCK_CHAPTERS.map((c) => ({ ...c, manga_id: mongoId })),
						total: 2,
					});
				}
				if (path === `/api/manga/${mongoId}/covers`) {
					return reply(route, []);
				}
				if (path === `/api/manga/${mongoId}/recommendations`) {
					return reply(route, []);
				}
				if (
					path === `/api/manga/${mongoId}/reviews` ||
					path === `/api/manga/${mongoId}/history`
				) {
					return reply(route, []);
				}
				if (path === `/api/manga/${mongoId}/reading-progress`) {
					return reply(route, {});
				}
				if (path === `/api/manga/${mongoId}`) {
					return reply(route, {
						...MOCK_MANGA,
						_id: mongoId,
						id: mongoId,
						mangadex_id: dexUuid,
					});
				}
				if (path.includes(dexUuid)) {
					return reply(
						route,
						{ detail: `Invalid manga ID format: ${dexUuid}` },
						400,
					);
				}
				return route.fallback();
			},
		);

		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto(`/manga/${mongoId}`, { waitUntil: "domcontentloaded" });
		await expect(
			page.getByRole("heading", { name: MOCK_MANGA.title }),
		).toBeVisible();

		// Wait for initial covers/recommendations counts calls
		await expect
			.poll(
				() =>
					requestedPaths.includes(`/api/manga/${mongoId}/covers`) &&
					requestedPaths.includes(`/api/manga/${mongoId}/recommendations`),
			)
			.toBe(true);
		expect(
			requestedPaths.filter((p) => p.includes(dexUuid)),
			`UUID ${dexUuid} must never be passed to /api/manga/* endpoints`,
		).toEqual([]);

		// Switch tabs: Chapters -> Reviews -> Chapters; /chapters must not be re-fetched by returning
		const initialChaptersCalls = chaptersRequests;
		const chaptersTab = page.getByRole("tab", { name: /Chapters & Lưu trữ/i });
		const reviewsTab = page.getByRole("tab", { name: /Bài đánh giá/i });
		await chaptersTab.click();
		await expect
			.poll(() => chaptersRequests)
			.toBeGreaterThan(initialChaptersCalls);
		const afterFirstVisit = chaptersRequests;

		await reviewsTab.click();
		await expect(
			page.getByRole("button", { name: /Bài viết Cá nhân/i }),
		).toBeVisible();

		await chaptersTab.click();
		await page.waitForTimeout(200);
		expect(chaptersRequests).toBe(afterFirstVisit);

		// Desktop sidebar remains to the right of active panel with zero horizontal overflow
		const tabAside = page.locator("main aside", {
			hasText: /Danh mục truyện/i,
		});
		const activePanel = page
			.locator('main [role="tabpanel"][data-state="active"]')
			.first();
		const asideBox = await tabAside.boundingBox();
		const panelBox = await activePanel.boundingBox();
		expect(asideBox).not.toBeNull();
		expect(panelBox).not.toBeNull();
		if (asideBox && panelBox) {
			expect(asideBox.x).toBeGreaterThanOrEqual(
				panelBox.x + panelBox.width - 4,
			);
		}
		const hasOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth + 1,
		);
		expect(hasOverflow).toBe(false);
	});
});
