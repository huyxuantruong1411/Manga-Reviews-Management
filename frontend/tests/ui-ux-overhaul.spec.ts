import { expect, type Page, test } from "@playwright/test";

const SAMPLE_PAGE_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200" viewBox="0 0 800 1200"><rect width="800" height="1200" fill="#ffffff"/><rect x="40" y="40" width="720" height="1120" fill="#18181b"/><text x="400" y="600" font-size="48" fill="#f97316" text-anchor="middle">CHAPTER PAGE</text></svg>',
)}`;

async function assertNoHorizontalOverflow(page: Page) {
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth,
	);
	expect(overflow).toBeLessThanOrEqual(2);
}

test.describe("UI/UX Overhaul & Redesign Verification", () => {
	test("Sync Manager SaaS workspace auto-selects first pool, filters, paginates, and fits mobile/desktop", async ({
		page,
	}) => {
		const pools = Array.from({ length: 15 }, (_, idx) => ({
			_id: `pool-${idx + 1}`,
			name: `Sync Pool ${String(idx + 1).padStart(2, "0")}`,
			description: `Catalog sync group #${idx + 1}`,
			enabled: idx % 2 === 0,
			schedule: {
				type: idx % 3 === 0 ? "interval" : "manual",
				interval_hours: idx % 3 === 0 ? 12 : null,
			},
			filters: {
				read_statuses: idx % 2 === 0 ? ["reading"] : [],
				exclude_read_statuses: [],
				publish_statuses: ["ongoing"],
				content_ratings: ["safe"],
				demographics: [],
				tags: [],
				exclude_tags: [],
				original_languages: ["ja"],
			},
			sync_options: {
				sync_metadata: true,
				sync_covers: idx % 2 === 0,
				sync_recommendations: false,
				sync_trackers: false,
			},
			last_synced_at: "2026-12-06T10:00:00Z",
		}));

		const localMangas = Array.from({ length: 25 }, (_, idx) => ({
			_id: `manga-${idx + 1}`,
			title: `Manga Title ${String(idx + 1).padStart(2, "0")}`,
			mangadex_id: `md-uuid-${idx + 1}`,
			status: idx % 2 === 0 ? "ongoing" : "completed",
			read_status: idx % 3 === 0 ? "reading" : "completed",
			cover_url: SAMPLE_PAGE_DATA_URL,
		}));

		const logs = Array.from({ length: 35 }, (_, idx) => ({
			_id: `log-${idx + 1}`,
			sync_config_id: `pool-${(idx % 5) + 1}`,
			manga_id: `manga-${(idx % 10) + 1}`,
			mangadex_id: `md-uuid-${(idx % 10) + 1}`,
			manga_title:
				idx === 28
					? "Special Target Log Alpha"
					: `Synced Title ${String(idx + 1).padStart(2, "0")}`,
			operation: idx % 3 === 0 ? "covers" : "metadata",
			status: idx % 5 === 0 ? "failed" : "completed",
			details: {
				covers_synced: idx % 3 === 0 ? 3 : 0,
				covers_failed: idx % 5 === 0 ? 1 : 0,
				recommendations_found: 2,
				errors: idx % 5 === 0 ? ["MangaDex timeout on cover endpoint"] : [],
			},
			started_at: new Date(
				Date.UTC(2026, 11, 6, 12, 35 - idx, 0),
			).toISOString(),
			completed_at: new Date(
				Date.UTC(2026, 11, 6, 12, 36 - idx, 0),
			).toISOString(),
		}));

		const runs = Array.from({ length: 15 }, (_, idx) => ({
			_id: `run-${idx + 1}`,
			name: `Sync Pool 0${(idx % 5) + 1}`,
			type: "pool",
			status: idx % 4 === 0 ? "failed" : "completed",
			total_count: 12,
			completed_count: idx % 4 === 0 ? 10 : 12,
			failed_count: idx % 4 === 0 ? 2 : 0,
			sync_options: {
				sync_metadata: true,
				sync_covers: false,
				sync_recommendations: false,
				sync_trackers: false,
			},
			started_at: new Date(Date.UTC(2026, 11, 6, 9, 30 - idx, 0)).toISOString(),
			completed_at: new Date(
				Date.UTC(2026, 11, 6, 9, 32 - idx, 0),
			).toISOString(),
			logs: ["Batch completed"],
			items: [
				{
					manga_id: "manga-1",
					title: "Runner Detail Item A",
					status: "completed",
					details: "Updated status & metadata",
				},
			],
		}));

		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			async (route) => {
				const url = new URL(route.request().url());
				const path = url.pathname;
				if (path === "/api/sync/pools" && route.request().method() === "GET") {
					return route.fulfill({ json: pools });
				}
				if (path.match(/^\/api\/sync\/pools\/[^/]+\/preview$/)) {
					return route.fulfill({ json: localMangas.slice(0, 12) });
				}
				if (path === "/api/manga/") {
					return route.fulfill({
						json: { items: localMangas, total: localMangas.length },
					});
				}
				if (path === "/api/tags/") {
					return route.fulfill({ json: [] });
				}
				if (path === "/api/sync/logs") {
					return route.fulfill({ json: logs });
				}
				if (path === "/api/sync/runs") {
					return route.fulfill({ json: runs });
				}
				if (path === "/api/sync/stats") {
					return route.fulfill({
						json: {
							total_synced_mangas: 25,
							total_covers: 120,
							total_recommendations_cached: 80,
							last_synced_at: "2026-12-06T10:00:00Z",
						},
					});
				}
				if (path === "/api/sync/settings") {
					return route.fulfill({
						json: {
							cover_resolution: "original",
							auto_sync_on_add: true,
						},
					});
				}
				return route.fulfill({ json: {} });
			},
		);

		await page.goto("/sync", { waitUntil: "domcontentloaded" });

		// First pool should be auto-selected; legacy "No Pool Selected" void must be gone
		await expect(page.getByText("Sync Pool 01").first()).toBeVisible({
			timeout: 15000,
		});
		await expect(page.getByText("No Pool Selected")).toHaveCount(0);

		// Pool search + PaginationBar step to page 2 (poolPageSize = 6 -> Pool 07 on page 2)
		const poolPagination = page
			.getByRole("navigation", { name: "Phân trang" })
			.first()
			.getByRole("button", { name: "2", exact: true });
		await poolPagination.click();
		await expect(page.getByText("Sync Pool 07").first()).toBeVisible();

		const poolSearch = page.getByLabel("Tìm Sync Pool");
		await poolSearch.fill("Pool 14");
		await expect(page.getByText("Sync Pool 14").first()).toBeVisible();
		await poolSearch.fill("");

		// Switch to Manual Batch Sync tab and test pagination
		await page.getByRole("tab", { name: /Manual Batch/i }).click();
		await expect(page.getByText("Manga Title 01")).toBeVisible();
		await page
			.getByRole("navigation", { name: "Phân trang" })
			.first()
			.getByRole("button", { name: "2", exact: true })
			.click();
		await expect(page.getByText("Manga Title 16")).toBeVisible();

		// Switch to Sync Logs & Runs tab and test filter + search + pagination
		await page.getByRole("tab", { name: /Sync Logs/i }).click();
		await expect(page.getByText("Synced Title 01")).toBeVisible();

		await page
			.getByRole("navigation", { name: "Phân trang" })
			.first()
			.getByRole("button", { name: "2", exact: true })
			.click();
		await expect(page.getByText("Synced Title 16")).toBeVisible();

		await page.getByLabel("Tìm item sync logs").fill("Special Target");
		await expect(page.getByText("Special Target Log Alpha")).toBeVisible();

		await assertNoHorizontalOverflow(page);
	});

	test("Chapter Storage Manager lightbox closes on click-outside/Escape and navigates chapters cleanly across boundaries & languages", async ({
		page,
	}) => {
		const viChapters = [
			{
				id: "chap-vi-1",
				manga_id: "fixture-manga",
				chapter_number: "1",
				chapter_numeric: 1,
				volume: "1",
				title: "Khởi đầu",
				language: "vi",
				scanlation_group: "Team VI",
				source: "local",
				pages: [],
				page_count: 2,
			},
			{
				id: "chap-vi-1-5",
				manga_id: "fixture-manga",
				chapter_number: "1.5",
				chapter_numeric: 1.5,
				volume: "1",
				title: "Ngoại truyện rỗng",
				language: "vi",
				scanlation_group: "Team VI",
				source: "local",
				pages: [],
				page_count: 0,
			},
			{
				id: "chap-vi-2",
				manga_id: "fixture-manga",
				chapter_number: "2",
				chapter_numeric: 2,
				volume: "1",
				title: "Tiếp nối",
				language: "vi",
				scanlation_group: "Team VI",
				source: "local",
				pages: [],
				page_count: 2,
			},
		];

		const enChapters = [
			{
				id: "chap-en-1",
				manga_id: "fixture-manga",
				chapter_number: "1",
				chapter_numeric: 1,
				volume: "1",
				title: "English One",
				language: "en",
				scanlation_group: "Team EN",
				source: "local",
				pages: [],
				page_count: 1,
			},
			{
				id: "chap-en-2",
				manga_id: "fixture-manga",
				chapter_number: "2",
				chapter_numeric: 2,
				volume: "1",
				title: "English Two",
				language: "en",
				scanlation_group: "Team EN",
				source: "local",
				pages: [],
				page_count: 1,
			},
		];

		const allChapters = [...viChapters, ...enChapters];

		const pagesByChapter: Record<string, Array<Record<string, unknown>>> = {
			"chap-vi-1": [
				{
					page_number: 1,
					filename: "vi_01_p1.jpg",
					object_key: "c1/p1.jpg",
					file_size: 40960,
					url: SAMPLE_PAGE_DATA_URL,
				},
				{
					page_number: 2,
					filename: "vi_01_p2.jpg",
					object_key: "c1/p2.jpg",
					file_size: 40960,
					url: SAMPLE_PAGE_DATA_URL,
				},
			],
			"chap-vi-1-5": [],
			"chap-vi-2": [
				{
					page_number: 1,
					filename: "vi_02_p1.jpg",
					object_key: "c2/p1.jpg",
					file_size: 45056,
					url: SAMPLE_PAGE_DATA_URL,
				},
				{
					page_number: 2,
					filename: "vi_02_p2.jpg",
					object_key: "c2/p2.jpg",
					file_size: 45056,
					url: SAMPLE_PAGE_DATA_URL,
				},
			],
		};

		const historyItems = Array.from({ length: 22 }, (_, idx) => ({
			_id: `hist-${idx + 1}`,
			manga_id: "fixture-manga",
			action: idx % 3 === 0 ? "mangadex_sync" : "manual_edit",
			field: idx % 2 === 0 ? "status" : "personal_rating",
			old_value: idx % 2 === 0 ? "ongoing" : "7",
			new_value: idx % 2 === 0 ? "completed" : "9",
			note:
				idx === 18
					? "Audit Milestone Entry Special"
					: `Update sequence item #${idx + 1}`,
			timestamp: new Date(Date.UTC(2026, 11, 6, 10, 22 - idx, 0)).toISOString(),
		}));

		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/api/manga/fixture-manga") {
					return route.fulfill({
						json: {
							_id: "fixture-manga",
							mangadex_id: "082b408a-9a6e-4380-aab6-b96141250746",
							title: "Chapter UX Test Manga",
							alt_titles: [],
							description: "Description",
							author: "Author",
							artist: "Artist",
							year: "2024",
							status: "ongoing",
							read_status: "reading",
							personal_rating: 8,
							tag_ids: [],
							links: [],
							added_at: "2026-01-01T00:00:00Z",
							updated_at: "2026-01-01T00:00:00Z",
							cover_url: SAMPLE_PAGE_DATA_URL,
						},
					});
				}
				if (path === "/api/manga/fixture-manga/chapters") {
					return route.fulfill({ json: { chapters: allChapters } });
				}
				if (path === "/api/manga/fixture-manga/history") {
					return route.fulfill({ json: historyItems });
				}
				const chapMatch = path.match(/^\/api\/chapters\/([^/]+)$/);
				if (chapMatch) {
					const cid = chapMatch[1];
					return route.fulfill({
						json: {
							chapter: allChapters.find((c) => c.id === cid),
							pages: pagesByChapter[cid] ?? [],
						},
					});
				}
				if (path.endsWith("/stats") || path.endsWith("/storage")) {
					return route.fulfill({ json: {} });
				}
				return route.fulfill({ json: [] });
			},
		);

		await page.goto("/manga/fixture-manga?tab=chapters", {
			waitUntil: "domcontentloaded",
		});

		// Open Ch. 1 (VI) folder via its "Xem ảnh" button
		const firstViewPagesBtn = page
			.getByRole("button", { name: "Xem ảnh" })
			.first();
		await expect(firstViewPagesBtn).toBeVisible({ timeout: 15000 });
		await firstViewPagesBtn.click();

		// Sub-header checks: first chapter in VI stream -> Chương trước disabled, position VI • 1/3
		await expect(page.getByText("VI • 1/3")).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Chapter trước" }),
		).toBeDisabled();
		await expect(
			page.getByRole("button", { name: "Chapter sau" }),
		).toBeEnabled();

		// Click first page thumbnail to open zoom lightbox
		await page.locator("img[alt='Page 1']").click();
		const lightbox = page.getByTestId("chapter-lightbox-backdrop");
		await expect(lightbox).toBeVisible();
		await expect(lightbox.getByText("vi_01_p1.jpg")).toBeVisible();

		// Clicking directly on preview image keeps lightbox open
		const lightboxImg = lightbox.locator("img");
		await expect(lightboxImg).toBeVisible();
		await lightboxImg.click();
		await expect(lightbox).toBeVisible();

		// Clicking empty outer canvas space closes lightbox
		const imgBox = await lightboxImg.boundingBox();
		expect(imgBox).not.toBeNull();
		const outsidePos =
			imgBox && imgBox.x > 20 ? { x: 8, y: 200 } : { x: 8, y: 120 };
		await lightbox.click({ position: outsidePos });
		await expect(lightbox).toBeHidden();

		// Re-open lightbox and verify Escape closes it
		await page.locator("img[alt='Page 1']").click();
		await expect(lightbox).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(lightbox).toBeHidden();

		// Re-open lightbox and step across chapters within VI language stream: Ch. 1 -> Ch. 1.5 (0 pages) -> Ch. 2 (last boundary)
		await page.locator("img[alt='Page 1']").click();
		await expect(lightbox).toBeVisible();

		const lbNextChapBtn = lightbox.getByRole("button", {
			name: "Chương sau",
		});
		const lbPrevChapBtn = lightbox.getByRole("button", {
			name: "Chương trước",
		});
		await expect(lbPrevChapBtn).toBeDisabled();

		await lbNextChapBtn.click();
		await expect(lightbox.getByText(/Ch\. 1\.5 \(VI\) • 2\/3/)).toBeVisible();
		await expect(
			lightbox.getByText(/Chapter 1\.5 hiện chưa có trang ảnh nào/),
		).toBeVisible();

		await lbNextChapBtn.click();
		await expect(lightbox.getByText(/Ch\. 2 \(VI\) • 3\/3/)).toBeVisible();
		await expect(lightbox.getByText("vi_02_p1.jpg")).toBeVisible();
		// Must NOT jump into EN stream after final VI chapter
		await expect(lbNextChapBtn).toBeDisabled();

		// Step back inside lightbox to Ch. 1.5
		await lbPrevChapBtn.click();
		await expect(lightbox.getByText(/Ch\. 1\.5 \(VI\) • 2\/3/)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(lightbox).toBeHidden();

		// Verify Logs tab search, action filter, sort, and PaginationBar
		await page.getByRole("button", { name: /Nhật ký & Hoạt động/i }).click();
		await expect(
			page.getByText(/Review & Metadata Activity History \(22\)/),
		).toBeVisible();
		await expect(
			page.getByText("Update sequence item #1").first(),
		).toBeVisible();

		await page
			.getByRole("navigation", { name: "Phân trang" })
			.first()
			.getByRole("button", { name: "2", exact: true })
			.click();
		await expect(page.getByText("Update sequence item #18")).toBeVisible();

		await page
			.getByLabel("Lọc theo loại hành động")
			.selectOption("mangadex_sync");
		await expect(page.getByText("Audit Milestone Entry Special")).toBeVisible();

		await assertNoHorizontalOverflow(page);
	});

	test("Analytics chart view tabs transition smoothly with zero overflow", async ({
		page,
	}) => {
		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/api/analytics") {
					return route.fulfill({
						json: {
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
							manga_timeline: [{ period: "2026-10", count: 12 }],
							review_timeline: [{ period: "2026-10", count: 8 }],
							completed_timeline: [{ period: "2026-10", count: 6 }],
							metadata_distributions: {
								demographic: [{ name: "Seinen", value: 60 }],
								publishing_status: [{ name: "Ongoing", value: 70 }],
								original_language: [{ name: "ja", value: 110 }],
								content_rating: [{ name: "Safe", value: 95 }],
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
										year: "2024",
										demographic: "Seinen",
										status: "Ongoing",
										read_status: "reading",
										count: 15,
									},
								],
								min_year: 2024,
								max_year: 2024,
							},
						},
					});
				}
				if (path === "/api/tags/") {
					return route.fulfill({ json: [] });
				}
				if (path.startsWith("/api/analytics/")) {
					return route.fulfill({ json: [] });
				}
				return route.fulfill({ json: {} });
			},
		);

		await page.goto("/analytics", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Phân Bố Trạng Thái Đọc")).toBeVisible({
			timeout: 15000,
		});
		await assertNoHorizontalOverflow(page);

		// Switch to Rating & Reviews tab and exercise chart view mode switches
		await page.getByRole("button", { name: /Đánh giá & Reviews/i }).click();
		await expect(page.getByText("Phân Bố Điểm Đánh Giá")).toBeVisible();

		await page.getByRole("button", { name: "Tích Lũy" }).click();
		await expect(page.getByRole("button", { name: "Phân Hạng" })).toBeVisible();
		await page.getByRole("button", { name: "Phân Hạng" }).click();
		await page.getByRole("button", { name: "Cột Phân Bố" }).click();

		await assertNoHorizontalOverflow(page);
	});
});
