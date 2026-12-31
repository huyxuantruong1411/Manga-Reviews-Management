import { expect, type Page, type Route, test } from "@playwright/test";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const COVER_SVG_1 =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='360'%3E%3Crect width='100%25' height='100%25' fill='%231e293b'/%3E%3Ctext x='50%25' y='50%25' fill='%23f8fafc' font-size='18' text-anchor='middle' dy='.3em'%3ECover%201%3C/text%3E%3C/svg%3E";
const COVER_SVG_2 =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='360'%3E%3Crect width='100%25' height='100%25' fill='%23334155'/%3E%3Ctext x='50%25' y='50%25' fill='%23f8fafc' font-size='18' text-anchor='middle' dy='.3em'%3ECover%202%3C/text%3E%3C/svg%3E";

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

const FIXTURE_TAGS = [
	{ _id: "t-1", name: { en: "Oneshot" }, source: "mangadex", group: "format" },
	{
		_id: "t-2",
		name: { en: "Web Comic" },
		source: "mangadex",
		group: "format",
	},
	{
		_id: "t-3",
		name: { en: "Romance" },
		color: "#ec4899",
		source: "mangadex",
		group: "genre",
	},
	{
		_id: "t-4",
		name: { en: "Drama" },
		color: "#3b82f6",
		source: "mangadex",
		group: "genre",
	},
	{
		_id: "t-5",
		name: { en: "Comedy" },
		color: "#f59e0b",
		source: "mangadex",
		group: "genre",
	},
	{
		_id: "t-6",
		name: { en: "Fantasy" },
		color: "#8b5cf6",
		source: "mangadex",
		group: "genre",
	},
	{
		_id: "t-7",
		name: { en: "Slice of Life" },
		color: "#10b981",
		source: "mangadex",
		group: "genre",
	},
];

function createFixtureMangas() {
	return [
		{
			_id: "m-rich",
			mangadex_id: "dx-rich-1",
			title: "Sousou no Frieren",
			alt_titles: ["en|Frieren: Beyond Journey's End", "ja|葬送のフリーレン"],
			author: "Kanehito Yamada",
			artist: "Tsukasa Abe",
			cover_url: COVER_SVG_1,
			read_status: "reading",
			personal_rating: 9.0,
			tag_ids: ["t-1", "t-2", "t-3", "t-4", "t-5", "t-6", "t-7"],
			year: "2020",
			volumes: 13,
			chapters: 140,
			status: "ongoing",
			publication_demographic: "shounen",
			content_rating: "safe",
			original_language: "ja",
			description:
				"After a ten-year quest to defeat the Demon King, elven mage Frieren begins a new journey to understand humanity and cherish fleeting memories.",
			added_at: "2026-10-01T00:00:00Z",
			updated_at: "2026-12-20T00:00:00Z",
			tracker_metadata: {
				mal_extended: { score: 8.85, ranked: 12 },
			},
		},
		{
			_id: "m-minimal",
			mangadex_id: "dx-min-2",
			title: "Nioi Feti",
			alt_titles: [],
			author: "Poriuretan (ぽりうれたん)",
			artist: "Poriuretan (ぽりうれたん)",
			cover_url: COVER_SVG_2,
			read_status: "completed",
			personal_rating: 7.5,
			tag_ids: ["t-1", "t-2"],
			year: "2021",
			status: "completed",
			content_rating: "erotica",
			original_language: "ja",
			description: "",
			added_at: "2026-11-15T00:00:00Z",
			updated_at: "2026-12-28T00:00:00Z",
			completed_at: "2026-12-28T00:00:00Z",
		},
	];
}

async function setupLibraryMocks(
	page: Page,
	onPut?: (id: string, payload: Record<string, unknown>) => void,
) {
	const items = createFixtureMangas();
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;
			if (path === "/api/stream-mode") {
				return reply(route, { enabled: false, hide_rating: false });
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
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, FIXTURE_TAGS);
			}
			if (
				path === "/api/creators" ||
				path === "/api/creators/" ||
				path === "/api/manga-lists" ||
				path === "/api/downloads/tasks"
			) {
				return reply(route, []);
			}
			if (
				(path === "/api/manga" || path === "/api/manga/") &&
				req.method() === "GET"
			) {
				return reply(route, {
					total: items.length,
					items,
					skip: 0,
					limit: 48,
				});
			}
			const putMatch = path.match(/^\/api\/manga\/([^/]+)$/);
			if (putMatch && req.method() === "PUT") {
				const raw = req.postData() ?? "";
				const match = raw.match(/name="metadata"\r?\n\r?\n([\s\S]*?)\r?\n--/);
				let payload: Record<string, unknown> = {};
				if (match?.[1]) {
					payload = JSON.parse(match[1]) as Record<string, unknown>;
				}
				const target = items.find((m) => m._id === putMatch[1]);
				if (target) {
					Object.assign(target, payload);
				}
				onPut?.(putMatch[1], payload);
				return reply(route, target ?? { _id: putMatch[1], ...payload });
			}
			return reply(route, {});
		},
	);
}

async function applyTheme(page: Page, theme: "dark" | "light") {
	await page.evaluate((t) => {
		const root = document.documentElement;
		root.classList.add("theme-switching");
		root.dataset.palette = "editorial";
		root.classList.toggle("dark", t === "dark");
		root.style.colorScheme = t;
		localStorage.setItem("theme", t);
	}, theme);
	await page.waitForTimeout(120);
	await page.evaluate(() => {
		document.documentElement.classList.remove("theme-switching");
	});
}

async function assertCleanCoversAndNoMalOrFlags(page: Page) {
	// Zero MAL community score rendered anywhere in main
	await expect(page.locator("main")).not.toContainText("MAL ");
	await expect(page.locator("main")).not.toContainText("8.85");
	// Zero country flag SVGs before titles or on covers
	await expect(page.locator('main svg[viewBox="0 0 20 14"]')).toHaveCount(0);
	// Every cover container stays 100% pure (zero button/combobox/svg overlays)
	const coverOverlays = await page.evaluate(() => {
		const containers = Array.from(
			document.querySelectorAll("[data-manga-cover-id]"),
		);
		return containers.reduce((sum, el) => {
			return (
				sum +
				el.querySelectorAll("button, [role='combobox'], select, svg").length
			);
		}, 0);
	});
	expect(coverOverlays).toBe(0);
}

test.describe("Library 3-mode clean redesign (Grid / List / Detailed Card)", () => {
	test("Detailed Card uses 2 balanced columns, keeps covers pure, hides MAL/flags, and moves controls into body", async ({
		page,
	}, testInfo) => {
		await page.addInitScript(() => {
			localStorage.setItem("library_view_mode", "card");
			localStorage.setItem("theme", "dark");
		});
		await setupLibraryMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });

		const cards = page.getByTestId("manga-detailed-card");
		await expect(cards).toHaveCount(2);

		await assertCleanCoversAndNoMalOrFlags(page);

		// Rich manga details: synopsis, 5 tags + "+2", right metadata rail, Chapters button
		const richCard = cards.nth(0);
		await expect(richCard).toContainText("13 Vol · 140 Ch");
		await expect(richCard).toContainText("ten-year quest");
		await expect(richCard).toContainText("+2");
		await expect(richCard).not.toContainText("Frieren: Beyond Journey's End");
		await expect(
			richCard.getByRole("button", { name: "Chapters" }),
		).toBeVisible();
		const richRail = richCard.getByTestId("detailed-card-rail");
		await expect(richRail).toBeVisible();
		await expect(richRail).toContainText("Xuất bản");
		await expect(richRail).toContainText("Năm");
		await expect(richRail).toContainText("Quy mô");
		await expect(richRail).toContainText("Thêm vào");
		await expect(richRail).toContainText("01/10/2026");

		// Minimal manga: deduplicates unified creator, clean empty synopsis note, completion date in rail
		const minCard = cards.nth(1);
		await expect(minCard).toContainText("Tác giả & Họa sĩ:");
		await expect(minCard).toContainText("Chưa có mô tả tóm tắt.");
		await expect(minCard.getByTestId("detailed-card-rail")).toContainText(
			"Hoàn thành",
		);
		await expect(minCard.getByTestId("detailed-card-rail")).toContainText(
			"28/12/2026",
		);

		if (testInfo.project.name === "desktop-chrome") {
			const containerBox = await cards.first().locator("..").boundingBox();
			const box0 = await cards.nth(0).boundingBox();
			const box1 = await cards.nth(1).boundingBox();
			const coverBox = await richCard
				.locator("[data-manga-cover-id]")
				.boundingBox();
			const railBox = await richRail.boundingBox();
			const statusBox = await richCard
				.getByTestId("status-select")
				.boundingBox();

			expect(containerBox).not.toBeNull();
			expect(box0).not.toBeNull();
			expect(box1).not.toBeNull();
			expect(coverBox).not.toBeNull();
			expect(railBox).not.toBeNull();
			expect(statusBox).not.toBeNull();

			if (containerBox && box0 && box1) {
				expect(Math.abs(box0.y - box1.y)).toBeLessThanOrEqual(4);
				expect(box1.x).toBeGreaterThan(box0.x + box0.width - 2);
				expect(box0.width).toBeLessThan(containerBox.width * 0.52);
			}
			// Right rail spans flush to the card's right edge with zero dead void
			if (box0 && railBox) {
				expect(
					Math.abs(railBox.x + railBox.width - (box0.x + box0.width)),
				).toBeLessThanOrEqual(4);
			}
			// Status control sits cleanly OUTSIDE the cover art
			if (coverBox && statusBox) {
				expect(statusBox.x).toBeGreaterThanOrEqual(
					coverBox.x + coverBox.width - 1,
				);
			}

			// Verify 3-zone side-by-side layout at 1920x1080 wide desktop
			await page.setViewportSize({ width: 1920, height: 1080 });
			await page.waitForTimeout(150);
			const wideCardBox = await richCard.boundingBox();
			const wideCoverBox = await richCard
				.locator("[data-manga-cover-id]")
				.boundingBox();
			const wideRailBox = await richRail.boundingBox();
			expect(wideCardBox).not.toBeNull();
			expect(wideCoverBox).not.toBeNull();
			expect(wideRailBox).not.toBeNull();
			if (wideCardBox && wideCoverBox && wideRailBox) {
				expect(wideRailBox.x).toBeGreaterThan(
					wideCoverBox.x + wideCoverBox.width + 120,
				);
				expect(
					Math.abs(
						wideRailBox.x +
							wideRailBox.width -
							(wideCardBox.x + wideCardBox.width),
					),
				).toBeLessThanOrEqual(4);
			}
			await assertUxInvariants(page, {
				label: "Library Card dark (1920x1080)",
			});
			await runAxeWcagCheck(page, "Library Card dark (1920x1080)", [["main"]]);
			await page.setViewportSize({ width: 1440, height: 900 });
		}

		await assertUxInvariants(page, {
			label: `Library Card dark (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(
			page,
			`Library Card dark (${testInfo.project.name})`,
			[["main"]],
		);

		await applyTheme(page, "light");
		await assertUxInvariants(page, {
			label: `Library Card light (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(
			page,
			`Library Card light (${testInfo.project.name})`,
			[["main"]],
		);
	});

	test("List table uses 9 independent aligned columns with zero tags/MAL/flags and pure covers", async ({
		page,
	}, testInfo) => {
		await page.addInitScript(() => {
			localStorage.setItem("library_view_mode", "list");
			localStorage.setItem("theme", "dark");
		});
		await setupLibraryMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });

		if (testInfo.project.name === "desktop-chrome") {
			const table = page.getByTestId("manga-list-table");
			await expect(table).toBeVisible();
			const headers = table.locator("thead th");
			await expect(headers).toHaveCount(9);
			await expect(headers).toHaveText([
				"Bìa",
				"Tên truyện",
				"Tác giả / Họa sĩ",
				"Năm",
				"Xuất bản",
				"Đối tượng",
				"Điểm",
				"Trạng thái đọc",
				"Thao tác",
			]);

			const firstRow = page.getByTestId("manga-list-row").first();
			// No tags, alt titles, or synopsis crammed in List mode
			await expect(firstRow).not.toContainText("Romance");
			await expect(firstRow).not.toContainText("ten-year quest");
			await expect(firstRow).not.toContainText("Frieren: Beyond Journey's End");

			// Clear horizontal separation between Điểm and Trạng thái đọc columns
			const ratingBox = await firstRow
				.getByTestId("library-rating-m-rich")
				.boundingBox();
			const statusBox = await firstRow
				.getByTestId("status-select")
				.boundingBox();
			expect(ratingBox).not.toBeNull();
			expect(statusBox).not.toBeNull();
			if (ratingBox && statusBox) {
				expect(statusBox.x).toBeGreaterThanOrEqual(
					ratingBox.x + ratingBox.width + 8,
				);
			}
		} else {
			await expect(page.getByTestId("manga-list-row-mobile")).toHaveCount(2);
		}

		await assertCleanCoversAndNoMalOrFlags(page);

		await assertUxInvariants(page, {
			label: `Library List dark (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(
			page,
			`Library List dark (${testInfo.project.name})`,
			[["main"]],
		);

		await applyTheme(page, "light");
		await runAxeWcagCheck(
			page,
			`Library List light (${testInfo.project.name})`,
			[["main"]],
		);
	});

	test("Grid poster shelf keeps covers pure with status/rating below and no tags/synopsis/MAL", async ({
		page,
	}, testInfo) => {
		await page.addInitScript(() => {
			localStorage.setItem("library_view_mode", "grid");
			localStorage.setItem("theme", "dark");
		});
		await setupLibraryMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });

		const gridCards = page.getByTestId("manga-grid-card");
		await expect(gridCards).toHaveCount(2);
		await assertCleanCoversAndNoMalOrFlags(page);

		await expect(gridCards.nth(0)).not.toContainText("Romance");
		await expect(gridCards.nth(0)).not.toContainText("ten-year quest");
		await expect(
			gridCards.nth(0).getByRole("button", { name: "Chapters" }),
		).toHaveCount(0);

		await assertUxInvariants(page, {
			label: `Library Grid dark (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(
			page,
			`Library Grid dark (${testInfo.project.name})`,
			[["main"]],
		);

		await applyTheme(page, "light");
		await runAxeWcagCheck(
			page,
			`Library Grid light (${testInfo.project.name})`,
			[["main"]],
		);
	});

	test("Quick status select updates via FormData PUT without navigating away", async ({
		page,
	}) => {
		const puts: Array<{ id: string; payload: Record<string, unknown> }> = [];
		await page.addInitScript(() => {
			localStorage.setItem("library_view_mode", "card");
			localStorage.setItem("theme", "dark");
		});
		await setupLibraryMocks(page, (id, payload) => puts.push({ id, payload }));
		await page.goto("/", { waitUntil: "domcontentloaded" });

		const richCard = page.getByTestId("manga-detailed-card").nth(0);
		await expect(richCard).toBeVisible();

		await richCard.getByTestId("status-select").click();
		await page.getByRole("option", { name: "Hoàn thành" }).click();

		await expect.poll(() => puts.length).toBe(1);
		expect(puts[0]).toEqual({
			id: "m-rich",
			payload: { read_status: "completed" },
		});
		await expect(page).toHaveURL(/\/$/);
	});
});
