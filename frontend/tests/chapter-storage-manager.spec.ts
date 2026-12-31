import {
	expect,
	type Locator,
	type Page,
	type Route,
	test,
} from "@playwright/test";
import { runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='320'%3E%3Crect width='100%25' height='100%25' fill='%2327272a'/%3E%3Ctext x='50%25' y='50%25' fill='%23f4f4f5' font-size='16' text-anchor='middle' dy='.3em'%3ECover%3C/text%3E%3C/svg%3E";

const PAGE_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='560'%3E%3Crect width='100%25' height='100%25' fill='%231e293b'/%3E%3Ctext x='50%25' y='50%25' fill='%23e2e8f0' font-size='22' text-anchor='middle' dy='.3em'%3EPage%3C/text%3E%3C/svg%3E";

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

interface MockChapter {
	id: string;
	manga_id: string;
	chapter_number: string;
	chapter_numeric: number;
	volume: string | null;
	title: string;
	language: string;
	scanlation_group: string | null;
	source: string;
	pages: unknown[];
	page_count: number;
	uploader?: string | null;
	publish_at?: string | null;
}

async function setupMangaWithChapters(page: Page, chapters: MockChapter[]) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;

			if (path === "/api/manga/m-chap-1") {
				return reply(route, {
					_id: "m-chap-1",
					id: "m-chap-1",
					title: "Roshutsukyou no Tsuyu",
					alt_titles: [],
					author: "Author",
					artist: "Artist",
					authors: ["Author"],
					artists: ["Artist"],
					read_status: "reading",
					publish_status: "ongoing",
					tag_ids: [],
					links: [],
					chapters_count: chapters.length,
					cover_url: COVER_SVG,
				});
			}
			if (path === "/api/manga/m-chap-1/chapters") {
				return reply(route, { chapters });
			}
			if (path.startsWith("/api/chapters/")) {
				const chapId = path.replace("/api/chapters/", "");
				const chap = chapters.find((c) => c.id === chapId);
				return reply(route, {
					...chap,
					pages: [
						{
							page_number: 1,
							filename: "001.jpg",
							object_key: `${chapId}/001.jpg`,
							file_size: 245760,
							width: 1200,
							height: 1680,
							url: PAGE_SVG,
						},
						{
							page_number: 2,
							filename: "002.jpg",
							object_key: `${chapId}/002.jpg`,
							file_size: 198656,
							width: 1200,
							height: 1680,
							url: PAGE_SVG,
						},
					],
				});
			}
			if (
				path === "/api/manga/m-chap-1/reviews" ||
				path === "/api/manga/m-chap-1/history" ||
				path === "/api/tags" ||
				path === "/api/tags/" ||
				path === "/api/downloads/tasks"
			) {
				return reply(route, []);
			}
			if (path === "/api/manga/m-chap-1/reading-progress") {
				return reply(route, {});
			}
			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: false });
			}
			if (path === "/api/activity/snapshot") {
				return reply(route, {
					active_jobs: [],
					recent_events: [],
					worker: { alive: false },
				});
			}
			return reply(route, {});
		},
	);
}

async function assertNoButtonTruncation(container: Locator) {
	const results = await container.evaluate((root) => {
		const violations: string[] = [];
		const buttons = Array.from(root.querySelectorAll("button")).filter(
			(btn) => {
				const style = getComputedStyle(btn);
				const rect = btn.getBoundingClientRect();
				return (
					style.display !== "none" &&
					style.visibility !== "hidden" &&
					rect.width > 0 &&
					rect.height > 0
				);
			},
		);

		for (const btn of buttons) {
			const label = (
				btn.textContent ||
				btn.getAttribute("aria-label") ||
				""
			).trim();
			if (btn.scrollWidth > btn.clientWidth + 1) {
				violations.push(
					`button "${label}": scrollWidth=${btn.scrollWidth} > clientWidth=${btn.clientWidth}`,
				);
			}
			const spans = Array.from(btn.querySelectorAll("span"));
			for (const span of spans) {
				if (span.classList.contains("sr-only")) continue;
				if (span.scrollWidth > span.clientWidth + 1) {
					violations.push(
						`span "${span.textContent?.trim()}" inside "${label}": scrollWidth=${span.scrollWidth} > clientWidth=${span.clientWidth}`,
					);
				}
			}
		}
		return violations;
	});
	expect(
		results,
		`Button text truncation detected:\n${results.join("\n")}`,
	).toEqual([]);
}

test.describe("ChapterStorageManager UX & zero-truncation", () => {
	test("1-chapter scenario renders cleanly without truncation, No Volume noise, double-globe, or pagination (Dark & Light)", async ({
		page,
	}) => {
		const singleChapter: MockChapter[] = [
			{
				id: "ch-1",
				manga_id: "m-chap-1",
				chapter_number: "1",
				chapter_numeric: 1,
				volume: null,
				title: "Opening Chapter",
				language: "en",
				scanlation_group: null,
				source: "mangadex",
				pages: [],
				page_count: 9,
			},
		];

		for (const theme of ["dark", "light"] as const) {
			await page.addInitScript((t) => {
				localStorage.setItem("theme", t);
				localStorage.setItem("manga_palette", "editorial");
				localStorage.setItem("chapter_storage_view_mode", "grid");
			}, theme);

			await setupMangaWithChapters(page, singleChapter);
			await page.goto("/manga/m-chap-1?tab=chapters", {
				waitUntil: "domcontentloaded",
			});

			const manager = page.getByTestId("chapter-storage-manager");
			await expect(manager).toBeVisible();
			await expect(manager.getByText("Chapter 1")).toBeVisible();
			await expect(manager.getByText("9 trang", { exact: true })).toBeVisible();
			await expect(manager.getByText("No Volume")).toHaveCount(0);

			const langTrigger = manager.getByRole("combobox", {
				name: "Lọc theo ngôn ngữ",
			});
			await expect(langTrigger).toBeVisible();
			expect(await langTrigger.textContent()).not.toContain("🌐");

			await expect(page.getByTestId("chapter-pagination")).toHaveCount(0);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth + 1,
				),
			).toBe(true);
			await assertNoButtonTruncation(manager);
			await runAxeWcagCheck(
				page,
				`ChapterStorageManager 1-ch grid (${theme})`,
				[['[data-testid="chapter-storage-manager"]']],
			);

			// Switch to List mode
			await manager.getByRole("button", { name: "List", exact: true }).click();
			await expect(manager.getByTestId("chapter-list")).toBeVisible();
			await expect(manager.getByTestId("chapter-row")).toHaveCount(1);
			await assertNoButtonTruncation(manager);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth + 1,
				),
			).toBe(true);
			await runAxeWcagCheck(
				page,
				`ChapterStorageManager 1-ch list (${theme})`,
				[['[data-testid="chapter-storage-manager"]']],
			);

			// Switch to Compact ("Gọn") mode
			await manager.getByRole("button", { name: "Gọn", exact: true }).click();
			await expect(manager.getByTestId("chapter-compact-list")).toBeVisible();
			await expect(manager.getByTestId("chapter-compact-row")).toHaveCount(1);
			await assertNoButtonTruncation(manager);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth + 1,
				),
			).toBe(true);
			await runAxeWcagCheck(
				page,
				`ChapterStorageManager 1-ch compact (${theme})`,
				[['[data-testid="chapter-storage-manager"]']],
			);
		}
	});

	test("List mode uses aligned proportional columns without empty middle void, and Compact is strictly denser", async ({
		page,
	}) => {
		const tenChapters: MockChapter[] = [
			"Flower Blooming Season",
			"Namapuchi",
			"Obscenity",
			"BANNED TREASURE",
			"Fever",
			"Shortest Distance Lover",
			"CLUB SWeet 1",
			"CLUB SWeet 2",
			"CLUB SWeet 3",
			"Bonus",
		].map((title, idx) => ({
			id: `ch-${idx + 1}`,
			manga_id: "m-chap-1",
			chapter_number: idx === 9 ? "9.5" : String(idx + 1),
			chapter_numeric: idx === 9 ? 9.5 : idx + 1,
			volume: "1",
			title,
			language: "en",
			scanlation_group: null,
			source: "mangadex",
			pages: [],
			page_count: 6 + idx * 2,
		}));

		for (const theme of ["dark", "light"] as const) {
			await page.addInitScript((t) => {
				localStorage.setItem("theme", t);
				localStorage.setItem("manga_palette", "editorial");
				localStorage.setItem("chapter_storage_view_mode", "list");
			}, theme);

			await setupMangaWithChapters(page, tenChapters);
			await page.goto("/manga/m-chap-1?tab=chapters", {
				waitUntil: "domcontentloaded",
			});

			const manager = page.getByTestId("chapter-storage-manager");
			await expect(manager.getByTestId("chapter-list")).toBeVisible();
			const rows = manager.getByTestId("chapter-row");
			await expect(rows).toHaveCount(10);

			const isDesktop = (page.viewportSize()?.width ?? 1440) >= 768;
			let listRowHeight = 0;

			if (isDesktop) {
				await expect(manager.getByTestId("chapter-list-header")).toBeVisible();

				const row0 = rows.nth(0);
				const row9 = rows.nth(9);
				const row0Box = await row0.boundingBox();
				expect(row0Box).not.toBeNull();
				listRowHeight = row0Box?.height ?? 0;

				for (const col of ["chapter", "pages", "meta", "actions"]) {
					const b0 = await row0
						.locator(`[data-col="${col}"]:visible`)
						.boundingBox();
					const b9 = await row9
						.locator(`[data-col="${col}"]:visible`)
						.boundingBox();
					expect(b0).not.toBeNull();
					expect(b9).not.toBeNull();
					if (b0 && b9) {
						expect(Math.abs(b0.x - b9.x)).toBeLessThanOrEqual(2);
					}
				}

				// Meta column must start well past 45% of row width (no empty middle canyon)
				const metaBox = await row0
					.locator('[data-col="meta"]:visible')
					.boundingBox();
				if (row0Box && metaBox) {
					expect(metaBox.x).toBeGreaterThan(row0Box.x + row0Box.width * 0.45);
				}
			} else {
				const row0Box = await rows.nth(0).boundingBox();
				listRowHeight = row0Box?.height ?? 0;
			}

			await assertNoButtonTruncation(manager);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= window.innerWidth + 1,
				),
			).toBe(true);
			await runAxeWcagCheck(
				page,
				`ChapterStorageManager 10-ch list (${theme})`,
				[['[data-testid="chapter-storage-manager"]']],
			);

			// Switch to Compact ("Gọn") and assert strictly shorter rows
			await manager.getByRole("button", { name: "Gọn", exact: true }).click();
			const compactRows = manager.getByTestId("chapter-compact-row");
			await expect(compactRows).toHaveCount(10);
			const compactBox = await compactRows.nth(0).boundingBox();
			expect(compactBox).not.toBeNull();
			if (compactBox) {
				expect(compactBox.height).toBeLessThan(listRowHeight);
			}
			await assertNoButtonTruncation(manager);
			await runAxeWcagCheck(
				page,
				`ChapterStorageManager 10-ch compact (${theme})`,
				[['[data-testid="chapter-storage-manager"]']],
			);
		}
	});

	test("multi-chapter, multi-volume view supports pagination, sort, search, batch bar, and Pages Explorer modes", async ({
		page,
	}) => {
		const chapters: MockChapter[] = Array.from({ length: 18 }, (_, i) => {
			const num = i + 1;
			return {
				id: `ch-${num}`,
				manga_id: "m-chap-1",
				chapter_number: String(num),
				chapter_numeric: num,
				volume: num <= 9 ? "1" : "2",
				title: `A very descriptive chapter title number ${num}`,
				language: "en",
				scanlation_group: num % 2 === 0 ? "Example Scanlation Group" : null,
				source: num % 3 === 0 ? "mangafire" : "mangadex",
				pages: [],
				page_count: 18 + (num % 5),
			};
		});

		await page.addInitScript(() => {
			localStorage.setItem("theme", "dark");
			localStorage.setItem("manga_palette", "editorial");
			localStorage.setItem("chapter_storage_view_mode", "grid");
			localStorage.setItem("chapter_storage_page_size", "24");
			localStorage.setItem("chapter_storage_sort_order", "asc");
			localStorage.setItem("chapter_pages_view_mode", "grid");
		});

		await setupMangaWithChapters(page, chapters);
		await page.goto("/manga/m-chap-1?tab=chapters", {
			waitUntil: "domcontentloaded",
		});

		const manager = page.getByTestId("chapter-storage-manager");
		await expect(manager.getByTestId("chapter-card")).toHaveCount(18);
		await expect(page.getByTestId("chapter-pagination")).toHaveCount(1);
		await assertNoButtonTruncation(manager);

		await expect(manager.getByTestId("chapter-card").first()).toContainText(
			"Chapter 1",
		);
		await manager.getByRole("button", { name: /Cũ → Mới/ }).click();
		await expect(manager.getByTestId("chapter-card").first()).toContainText(
			"Chapter 18",
		);

		await manager.getByRole("button", { name: "Chọn Chapter 18" }).click();
		const batchBar = page.getByTestId("chapter-batch-bar");
		await expect(batchBar).toBeVisible();
		await expect(batchBar).toContainText("Đã chọn 1 / 18 chương");
		await assertNoButtonTruncation(manager);
		await runAxeWcagCheck(
			page,
			"ChapterStorageManager multi-volume + batch bar (dark)",
			[['[data-testid="chapter-storage-manager"]']],
		);

		// Search filters down to Chapter 12
		await manager.getByPlaceholder("Tìm số chap, tiêu đề...").fill("12");
		await expect(manager.getByTestId("chapter-card")).toHaveCount(1);
		await expect(manager.getByTestId("chapter-card").first()).toContainText(
			"Chapter 12",
		);

		// Open Pages Explorer on Chapter 12 and switch Grid -> Chi tiết (list)
		await manager
			.getByTestId("chapter-card")
			.first()
			.getByRole("button", { name: "Xem ảnh" })
			.click();
		const explorer = page.getByTestId("chapter-pages-explorer");
		await expect(explorer).toBeVisible();
		await expect(explorer.getByTestId("chapter-pages-grid")).toBeVisible();
		await explorer
			.getByRole("button", { name: "Chi tiết", exact: true })
			.click();
		await expect(explorer.getByTestId("chapter-pages-list")).toBeVisible();
		await expect(explorer.getByTestId("chapter-page-row")).toHaveCount(2);
		await assertNoButtonTruncation(explorer);
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth + 1,
			),
		).toBe(true);
	});
});
