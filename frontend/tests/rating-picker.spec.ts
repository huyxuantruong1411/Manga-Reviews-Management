import { expect, type Page, type Route, test } from "@playwright/test";
import { runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='320'%3E%3Crect width='100%25' height='100%25' fill='%2327272a'/%3E%3Ctext x='50%25' y='50%25' fill='%23f4f4f5' font-size='16' text-anchor='middle' dy='.3em'%3ECover%3C/text%3E%3C/svg%3E";

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

function parseMetadataFormField(req: {
	headers: () => Record<string, string>;
	postData: () => string | null;
}): Record<string, unknown> | null {
	const ct = req.headers()["content-type"] || "";
	if (!ct.includes("multipart/form-data")) return null;
	const raw = req.postData() || "";
	const match = raw.match(/name="metadata"\r?\n\r?\n([\s\S]*?)\r?\n--/);
	if (!match) return null;
	return JSON.parse(match[1].trim()) as Record<string, unknown>;
}

async function setupDetailRatingMocks(page: Page) {
	const putPayloads: Array<Record<string, unknown> | null> = [];
	let mangaState: Record<string, unknown> = {
		_id: "m-rate-1",
		id: "m-rate-1",
		title: "Shitabashiri",
		alt_titles: ["ja|Playful Tongue"],
		author: "Masuda Kousuke",
		artist: "Ikeda Akihisa",
		authors: ["Masuda Kousuke"],
		artists: ["Ikeda Akihisa"],
		read_status: "reading",
		publish_status: "completed",
		personal_rating: null,
		tag_ids: [],
		links: [],
		chapters_count: 1,
		cover_url: COVER_SVG,
	};

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;

			if (path === "/api/manga/m-rate-1") {
				if (req.method() === "PUT") {
					const parsed = parseMetadataFormField(req);
					putPayloads.push(parsed);
					if (parsed) {
						mangaState = { ...mangaState, ...parsed };
					}
					return reply(route, mangaState);
				}
				return reply(route, mangaState);
			}
			if (
				path === "/api/manga/m-rate-1/reviews" ||
				path === "/api/manga/m-rate-1/history" ||
				path === "/api/tags" ||
				path === "/api/tags/" ||
				path === "/api/downloads/tasks"
			) {
				return reply(route, []);
			}
			if (path === "/api/manga/m-rate-1/chapters") {
				return reply(route, { chapters: [] });
			}
			if (path === "/api/manga/m-rate-1/reading-progress") {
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

	return { putPayloads };
}

async function setupLibraryRatingMocks(page: Page) {
	let item: Record<string, unknown> = {
		_id: "m-1",
		id: "m-1",
		title: "Library Rated Manga",
		alt_titles: [],
		author: "Test Author",
		artist: "Test Artist",
		read_status: "reading",
		status: "ongoing",
		year: "2024",
		personal_rating: null,
		tag_ids: [],
		content_rating: "safe",
		cover_url: COVER_SVG,
		mangadex_id: "dx-1",
	};

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;

			if (path === "/api/manga/" || path === "/api/manga") {
				return reply(route, {
					items: [item],
					total: 1,
					page: 1,
					limit: 24,
					total_pages: 1,
				});
			}
			if (path === "/api/manga/m-1" && req.method() === "PUT") {
				const parsed = parseMetadataFormField(req);
				if (parsed) item = { ...item, ...parsed };
				return reply(route, item);
			}
			if (
				path === "/api/tags" ||
				path === "/api/tags/" ||
				path === "/api/downloads/tasks"
			) {
				return reply(route, []);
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

test.describe("RatingPicker UX & accessibility", () => {
	test("MangaDetail RatingPicker supports live hover preview, half-point selection, clear rating, and WCAG AA (Dark & Light)", async ({
		page,
	}) => {
		for (const theme of ["dark", "light"] as const) {
			await page.addInitScript((t) => {
				localStorage.setItem("theme", t);
				localStorage.setItem("manga_palette", "editorial");
				localStorage.setItem(
					"appearance.v1",
					JSON.stringify({
						mode: t,
						palette: "editorial",
						layout: "classic",
						motion: "off",
						singleKeyShortcuts: false,
						readerTransition: "none",
						effects: false,
					}),
				);
			}, theme);

			const { putPayloads } = await setupDetailRatingMocks(page);
			await page.goto("/manga/m-rate-1", { waitUntil: "domcontentloaded" });

			const trigger = page.getByTestId("manga-rating-picker");
			await expect(trigger).toBeVisible();
			await expect(trigger).toContainText("Chấm điểm");

			await trigger.click();
			const popover = page.getByTestId("rating-picker-popover");
			await expect(popover).toBeVisible();

			// Ranked MangaDex-style rows & live preview
			await expect(popover.getByTestId("rating-live-preview")).toContainText(
				"Chưa chấm",
			);
			await expect(popover.getByText("Tuyệt tác")).toBeVisible();
			await expect(popover.getByText("Không thể xem")).toBeVisible();

			// Hovering 8.5 updates live preview
			await popover.locator('[data-rating-option="8.5"]').hover();
			await expect(popover.getByTestId("rating-live-preview")).toContainText(
				"8.5",
			);
			await expect(popover.getByTestId("rating-live-preview")).toContainText(
				"Rất cuốn",
			);

			// WCAG 2.1 AA inside popover
			await runAxeWcagCheck(page, `RatingPicker popover (${theme})`, [
				['[data-testid="rating-picker-popover"]'],
			]);

			// Select 8.5
			await popover.locator('[data-rating-option="8.5"]').click();
			await expect(popover).toHaveCount(0);
			await expect(trigger).toContainText("8.5");
			await expect(trigger).toContainText("Rất cuốn");
			expect(putPayloads[0]?.personal_rating).toBe(8.5);

			// Clear rating
			await trigger.click();
			await expect(popover).toBeVisible();
			await popover.getByRole("button", { name: "Xóa điểm" }).click();
			await expect(popover).toHaveCount(0);
			await expect(trigger).toContainText("Chấm điểm");
			expect(putPayloads[1]?.personal_rating).toBeNull();
		}
	});

	test("MangaDex banner hero-banner variant passes WCAG AA and Library Grid RatingPicker does not navigate", async ({
		page,
	}) => {
		// 1. MangaDex hero-banner variant
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "mangadex",
					motion: "off",
					singleKeyShortcuts: false,
					readerTransition: "none",
					effects: false,
				}),
			);
		});
		await setupDetailRatingMocks(page);
		await page.goto("/manga/m-rate-1", { waitUntil: "domcontentloaded" });

		const heroTrigger = page.getByTestId("manga-rating-picker");
		await expect(heroTrigger).toBeVisible();
		await heroTrigger.click();
		await page
			.getByTestId("rating-picker-popover")
			.locator('[data-rating-option="9.5"]')
			.click();
		await expect(heroTrigger).toContainText("9.5");
		await runAxeWcagCheck(page, "MangaDex hero-banner RatingPicker", [
			['[data-testid="manga-rating-picker"]'],
		]);

		// 2. Library Grid cover-overlay picker must NOT navigate when clicked
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await page.addInitScript(() => {
			localStorage.setItem("library_view_mode", "grid");
		});
		await setupLibraryRatingMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });

		const cardPicker = page.getByTestId("library-rating-m-1");
		await expect(cardPicker).toBeVisible();
		await cardPicker.click();
		const popover = page.getByTestId("rating-picker-popover");
		await expect(popover).toBeVisible();
		await popover.locator('[data-rating-option="9.5"]').click();
		await expect(popover).toHaveCount(0);
		await expect(cardPicker).toContainText("9.5");
		await expect(page).toHaveURL(/\/(\?.*)?$/);
	});
});
