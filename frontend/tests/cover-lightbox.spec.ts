import { expect, test } from "@playwright/test";

const SAMPLE_COVER_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900"><rect width="600" height="900" fill="#18181b"/><text x="300" y="450" font-size="48" fill="#f97316" text-anchor="middle">VOL COVER</text></svg>',
)}`;

test.describe("Cover Art Gallery & Lightbox UX", () => {
	test.beforeEach(async ({ page }) => {
		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			(route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/api/manga/fixture-manga") {
					return route.fulfill({
						json: {
							_id: "fixture-manga",
							mangadex_id: "082b408a-9a6e-4380-aab6-b96141250746",
							title: "Cover UX Test Manga",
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
							cover_url: SAMPLE_COVER_DATA_URL,
						},
					});
				}
				if (path === "/api/manga/fixture-manga/covers") {
					return route.fulfill({
						json: [
							{
								_id: "cov-1",
								manga_id: "fixture-manga",
								mangadex_manga_id: "082b408a-9a6e-4380-aab6-b96141250746",
								mangadex_cover_id: "cov-1",
								volume: "1",
								description: "First cover",
								locale: "ja",
								file_name: "vol1.jpg",
								minio_key: "cover-arts/test/1.jpg",
								source_url: SAMPLE_COVER_DATA_URL,
								cover_url: SAMPLE_COVER_DATA_URL,
								created_at: "2026-01-01T00:00:00Z",
							},
							{
								_id: "cov-2",
								manga_id: "fixture-manga",
								mangadex_manga_id: "082b408a-9a6e-4380-aab6-b96141250746",
								mangadex_cover_id: "cov-2",
								volume: "2",
								description: "Second cover",
								locale: "ja",
								file_name: "vol2.jpg",
								minio_key: "cover-arts/test/2.jpg",
								source_url: SAMPLE_COVER_DATA_URL,
								cover_url: SAMPLE_COVER_DATA_URL,
								created_at: "2026-02-01T00:00:00Z",
							},
						],
					});
				}
				if (path.endsWith("/stats") || path.endsWith("/storage")) {
					return route.fulfill({ json: {} });
				}
				return route.fulfill({ json: [] });
			},
		);
	});

	test("enlarges lightbox image and closes on outside backdrop click or Escape", async ({
		page,
	}) => {
		await page.goto("/manga/fixture-manga?tab=art", {
			waitUntil: "domcontentloaded",
		});

		const firstCard = page.getByRole("button", { name: /Volume 1/i });
		await expect(firstCard).toBeVisible();
		await firstCard.click();

		const lightbox = page.getByTestId("cover-art-lightbox");
		await expect(lightbox).toBeVisible();

		const lightboxImg = lightbox.locator("img");
		await expect(lightboxImg).toBeVisible();

		// Image should occupy a generous portion of viewport height without overflowing
		const viewport = page.viewportSize();
		const box = await lightboxImg.boundingBox();
		expect(box).not.toBeNull();
		if (box && viewport) {
			expect(box.height).toBeGreaterThan(viewport.height * 0.55);
			expect(box.width).toBeLessThanOrEqual(viewport.width);
		}

		// Clicking the image itself keeps lightbox open
		await lightboxImg.click();
		await expect(lightbox).toBeVisible();

		// Clicking empty space outside the image closes lightbox
		const outsidePoint =
			box && box.x > 24 ? { x: 12, y: 200 } : { x: 24, y: 24 };
		await lightbox.click({ position: outsidePoint });
		await expect(lightbox).toBeHidden();

		// Re-open, step with ArrowRight, and close with Escape
		await firstCard.click();
		await expect(lightbox).toBeVisible();
		await page.keyboard.press("ArrowRight");
		await expect(lightbox.getByText("Volume 2")).toBeVisible();

		await page.keyboard.press("Escape");
		await expect(lightbox).toBeHidden();
	});
});
