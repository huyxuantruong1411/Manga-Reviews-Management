import { expect, type Page, type Route, test } from "@playwright/test";
import {
	buildManifestFromDatasets,
	buildReleasesListFixture,
	buildV11ArrowDatasets,
} from "./fixtures/insightsArrowFixtures";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const jsonReply = (route: Route, body: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json: body, status });

async function mockAnalyticsAndInsights(page: Page) {
	const v11Data = buildV11ArrowDatasets();
	const v11Manifest = buildManifestFromDatasets(v11Data);

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;

			if (path === "/api/semantic/settings") {
				return jsonReply(route, { enabled: false });
			}
			if (path === "/api/downloads/tasks") {
				return jsonReply(route, []);
			}
			if (path === "/api/activity/snapshot") {
				return jsonReply(route, {
					active_jobs: [],
					recent_events: [],
					worker: { alive: false },
				});
			}
			if (path === "/api/tags/") {
				return jsonReply(route, []);
			}
			if (path === "/api/analytics") {
				return jsonReply(route, {
					overview: {
						total_manga: 120,
						total_reviews: 45,
						average_rating: 8.1,
						status_distribution: {
							unread: 40,
							reading: 30,
							completed: 35,
							dropped: 5,
							on_hold: 4,
							plan_to_read: 4,
							re_reading: 2,
						},
					},
					score_distribution: [
						{ score: 6, count: 8 },
						{ score: 7, count: 12 },
						{ score: 8, count: 24 },
						{ score: 9, count: 10 },
						{ score: 10, count: 6 },
					],
					top_tags: [
						{ tag_id: "t1", name: "Action", count: 40 },
						{ tag_id: "t2", name: "Drama", count: 32 },
					],
					manga_timeline: [
						{ period: "2026-08", count: 8 },
						{ period: "2026-09", count: 15 },
						{ period: "2026-10", count: 12 },
					],
					review_timeline: [
						{ period: "2026-08", count: 4 },
						{ period: "2026-09", count: 6 },
						{ period: "2026-10", count: 8 },
					],
					completed_timeline: [
						{ period: "2026-08", count: 3 },
						{ period: "2026-09", count: 5 },
						{ period: "2026-10", count: 6 },
					],
					metadata_distributions: {
						demographic: [
							{ name: "Seinen", value: 60 },
							{ name: "Shounen", value: 40 },
						],
						publishing_status: [
							{ name: "Ongoing", value: 70 },
							{ name: "Completed", value: 50 },
						],
						original_language: [{ name: "ja", value: 110 }],
						content_rating: [
							{ name: "Safe", value: 95 },
							{ name: "Suggestive", value: 25 },
						],
					},
					top_creators: {
						authors: [{ name: "Author A", count: 5 }],
						artists: [{ name: "Artist A", count: 5 }],
					},
					rating_insights: {
						demographic_ratings: [{ name: "Seinen", avg_rating: 8.3 }],
						status_ratings: [{ name: "Completed", avg_rating: 8.5 }],
					},
					year_distribution: {
						data: [
							{
								year: "2022",
								demographic: "Seinen",
								status: "Completed",
								read_status: "completed",
								count: 20,
							},
							{
								year: "2023",
								demographic: "Shounen",
								status: "Ongoing",
								read_status: "reading",
								count: 28,
							},
							{
								year: "2024",
								demographic: "Seinen",
								status: "Ongoing",
								read_status: "reading",
								count: 15,
							},
						],
						min_year: 2022,
						max_year: 2024,
					},
				});
			}
			if (path.startsWith("/api/analytics/")) {
				return jsonReply(route, []);
			}
			if (path === "/api/analytics-lab/pipeline/status") {
				return jsonReply(route, {
					status: "idle",
					mode: null,
					stage: "Sẵn sàng",
					progress_pct: 0,
					last_release_id: v11Manifest.release_id,
					error_message: null,
					recent_logs: [],
					available_bronze_snapshots: ["2026-12-20"],
				});
			}
			if (path === "/api/analytics-lab/manifest") {
				return jsonReply(route, v11Manifest);
			}
			if (path === "/api/analytics-lab/releases") {
				return jsonReply(route, buildReleasesListFixture());
			}
			const arrowMatch = path.match(
				/^\/api\/analytics-lab\/releases\/([^/]+)\/datasets\/([^/]+)\.arrow$/,
			);
			if (arrowMatch) {
				const buf = v11Data[arrowMatch[2]];
				if (!buf) return jsonReply(route, { detail: "Not found" }, 404);
				return route.fulfill({
					status: 200,
					headers: {
						...CORS_HEADERS,
						"Content-Type": "application/vnd.apache.arrow.stream",
					},
					body: Buffer.from(buf),
				});
			}
			return jsonReply(route, {});
		},
	);
}

async function findFirstVisibleBarCenter(page: Page) {
	return page.evaluate(() => {
		const heading = Array.from(document.querySelectorAll("h3")).find((el) =>
			el.textContent?.includes("Publication Year Distribution"),
		);
		const card = heading?.closest("div.bg-\\[var\\(--bg-card\\)\\]") ?? null;
		const rect =
			card?.querySelector(".recharts-bar-rectangle path") ??
			document.querySelector(".recharts-bar-rectangle path");
		if (!rect) return null;
		const box = rect.getBoundingClientRect();
		if (box.width <= 0 || box.height <= 0) return null;
		return {
			x: box.left + box.width / 2,
			y: box.top + box.height / 2,
		};
	});
}

test.describe("Analytics & Insights calm hover/exit motion", () => {
	test("1. Chart tooltip ignores brief brush-over, fades in on steady hover, and clears cleanly on leave", async ({
		page,
	}) => {
		await mockAnalyticsAndInsights(page);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "default",
					motion: "full",
				}),
			);
		});

		await page.goto("/analytics", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Publication Year Distribution")).toBeVisible({
			timeout: 15_000,
		});

		const chartSection = page
			.locator("div")
			.filter({ hasText: "Publication Year Distribution" })
			.filter({ has: page.locator(".recharts-bar-rectangle") })
			.last();
		await chartSection.scrollIntoViewIfNeeded();
		await page.waitForTimeout(250);

		const barPos = await findFirstVisibleBarCenter(page);
		expect(barPos).not.toBeNull();
		if (!barPos) return;

		// Quick brush-over (< 20ms) should NOT reach visible state
		await page.mouse.move(barPos.x, barPos.y);
		await page.waitForTimeout(15);
		await page.mouse.move(10, 10);
		await page.waitForTimeout(120);
		await expect(
			page.locator('.ux-chart-tooltip-shell[data-state="visible"]'),
		).toHaveCount(0);

		// Steady hover (>= 200ms) fades tooltip smoothly to visible opacity 1
		await page.mouse.move(barPos.x, barPos.y);
		const visibleShell = page.locator(
			'.ux-chart-tooltip-shell[data-state="visible"]',
		);
		await expect(visibleShell).toBeVisible({ timeout: 2_000 });
		await expect
			.poll(async () =>
				visibleShell.evaluate((el) => Number(getComputedStyle(el).opacity)),
			)
			.toBeGreaterThan(0.95);
		await expect(visibleShell).toContainText("2022");

		// Leaving chart fades out cleanly and unmounts tooltip DOM
		await page.mouse.move(10, 10);
		await expect(page.locator(".ux-chart-tooltip-shell")).toHaveCount(0, {
			timeout: 1_500,
		});
	});

	test("2. motion='off' shows and removes chart tooltip immediately with zero linger", async ({
		page,
	}) => {
		await mockAnalyticsAndInsights(page);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "default",
					motion: "off",
				}),
			);
		});

		await page.goto("/analytics", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Publication Year Distribution")).toBeVisible({
			timeout: 15_000,
		});

		const chartSection = page
			.locator("div")
			.filter({ hasText: "Publication Year Distribution" })
			.filter({ has: page.locator(".recharts-bar-rectangle") })
			.last();
		await chartSection.scrollIntoViewIfNeeded();
		await page.waitForTimeout(200);

		const barPos = await findFirstVisibleBarCenter(page);
		expect(barPos).not.toBeNull();
		if (!barPos) return;

		await page.mouse.move(barPos.x, barPos.y);
		const visibleShell = page.locator(
			'.ux-chart-tooltip-shell[data-state="visible"]',
		);
		await expect(visibleShell).toBeVisible({ timeout: 1_000 });

		await page.mouse.move(10, 10);
		await expect(page.locator(".ux-chart-tooltip-shell")).toHaveCount(0, {
			timeout: 500,
		});
	});

	test("3. Insights Synergy heatmap hover readout updates smoothly, resets on leave, and passes UX/WCAG AA", async ({
		page,
	}, testInfo) => {
		await mockAnalyticsAndInsights(page);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "default",
					motion: "full",
				}),
			);
		});

		await page.goto("/insights?view=synergy", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Ma trận kết hợp tag (Heatmap)")).toBeVisible({
			timeout: 15_000,
		});

		const defaultHint =
			"Di chuột hoặc dùng phím mũi tên qua từng ô để xem chi tiết cặp tag.";
		const visibleReadout = page.locator("main div[aria-live='polite']:visible");
		await expect(visibleReadout).toContainText(defaultHint);

		const cell = page.locator("button[data-cell]:visible").first();
		await expect(cell).toBeVisible();
		await cell.scrollIntoViewIfNeeded();
		await cell.hover();

		await expect(visibleReadout).toContainText("×", { timeout: 1_500 });
		await expect(visibleReadout).toContainText("(n=");

		await page.mouse.move(10, 10);
		await expect(visibleReadout).toContainText(defaultHint, { timeout: 1_500 });

		await assertUxInvariants(page, {
			label: `/insights?view=synergy (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(
			page,
			`/insights?view=synergy (${testInfo.project.name})`,
			[["main"]],
		);
	});
});
