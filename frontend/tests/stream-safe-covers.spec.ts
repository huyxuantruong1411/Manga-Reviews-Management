import { expect, type Page, type Route, test } from "@playwright/test";

const SAFE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600"><rect width="400" height="600" fill="#5b3b8c"/><rect y="300" width="400" height="300" fill="#2f9e66"/></svg>`;
const SAFE_DATA_URL = `data:image/svg+xml;utf8,${encodeURIComponent(SAFE_SVG)}`;

const LEAK_MINIO_URL =
	"http://localhost:9000/manga-library/covers/porn-leak.jpg?X-Amz-Signature=LEAKSIG";
const SAFE_MINIO_URL =
	"http://localhost:9000/manga-library/covers/safe-ok.jpg?X-Amz-Signature=SAFESIG";
const LEAK_DEX_URL = "https://uploads.mangadex.org/covers/ext-nsfw-id/nsfw.jpg";
const SAFE_COVER_PROXY_PATH =
	"/api/covers/safe?ref=azpjb3ZlcnMvcG9ybi1sZWFrLmpwZw&level=3&style=cutout";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

async function setupStreamMocks(
	page: Page,
	initialEnabled = true,
	onCoverImageRequest?: (url: URL) => void,
) {
	let enabled = initialEnabled;

	await page.route(
		(url) => url.pathname === "/api/covers/safe",
		(route) =>
			route.fulfill({
				status: 200,
				contentType: "image/svg+xml",
				headers: { ...CORS_HEADERS, "Cache-Control": "private, no-cache" },
				body: SAFE_SVG,
			}),
	);

	await page.route("http://localhost:9000/manga-library/**", (route) =>
		route.fulfill({
			status: 200,
			contentType: "image/svg+xml",
			headers: CORS_HEADERS,
			body: SAFE_SVG,
		}),
	);

	await page.route(
		(url) =>
			url.pathname.startsWith("/api/") && url.pathname !== "/api/covers/safe",
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/stream-mode") {
				if (req.method() === "PUT") {
					const body = req.postDataJSON() as { enabled: boolean };
					enabled = Boolean(body.enabled);
				}
				return reply(route, {
					enabled,
					configured: true,
					levels: { suggestive: 0, erotica: 2, pornographic: 3, unknown: 3 },
					tag_ids: [],
					tag_groups: [],
					tag_level: 3,
					style: "cutout",
					mute_skin: false,
				});
			}

			if (path.includes("/cover-image")) {
				onCoverImageRequest?.(url);
				return route.fulfill({
					status: 200,
					contentType: "image/svg+xml",
					headers: { ...CORS_HEADERS, "Cache-Control": "no-store" },
					body: SAFE_SVG,
				});
			}

			if (path === "/api/downloads/base-path") {
				return reply(route, { base_path: "D:\\Downloads\\Manga" });
			}
			if (path === "/api/downloads/tasks") {
				return reply(route, []);
			}
			if (path === "/api/tags" || path === "/api/tags/") {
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

			if (path === "/api/manga" || path === "/api/manga/") {
				return reply(route, {
					total: 2,
					skip: 0,
					limit: 20,
					items: [
						{
							_id: "m-porn",
							mangadex_id: "dex-porn",
							title: "Sensitive Fixture Title",
							author: "Test Author",
							artist: "Test Author",
							year: "2024",
							status: "ongoing",
							read_status: "reading",
							personal_rating: 8,
							content_rating: "pornographic",
							tag_ids: [],
							cover_url: enabled ? SAFE_COVER_PROXY_PATH : LEAK_MINIO_URL,
							cover_censored: enabled,
							added_at: "2026-01-01T00:00:00Z",
							updated_at: "2026-01-01T00:00:00Z",
						},
						{
							_id: "m-safe",
							mangadex_id: "dex-safe",
							title: "Safe Fixture Title",
							author: "Test Author",
							artist: "Test Author",
							year: "2024",
							status: "completed",
							read_status: "completed",
							personal_rating: 9,
							content_rating: "safe",
							tag_ids: [],
							cover_url: SAFE_MINIO_URL,
							added_at: "2026-01-01T00:00:00Z",
							updated_at: "2026-01-01T00:00:00Z",
						},
					],
				});
			}

			if (path === "/api/manga/m-porn") {
				return reply(route, {
					_id: "m-porn",
					mangadex_id: "dex-porn",
					title: "Sensitive Fixture Title",
					alt_titles: [],
					description: "Fixture",
					author: "Test Author",
					artist: "Test Author",
					year: "2024",
					status: "ongoing",
					read_status: "reading",
					personal_rating: 8,
					content_rating: "pornographic",
					tag_ids: [],
					links: [],
					cover_url: enabled ? SAFE_COVER_PROXY_PATH : LEAK_MINIO_URL,
					cover_censored: enabled,
					added_at: "2026-01-01T00:00:00Z",
					updated_at: "2026-01-01T00:00:00Z",
				});
			}

			if (path === "/api/manga/m-porn/covers") {
				return reply(route, [
					{
						_id: "cov-1",
						manga_id: "m-porn",
						mangadex_manga_id: "dex-porn",
						mangadex_cover_id: "cov-1",
						volume: "1",
						description: "Vol 1",
						locale: "ja",
						file_name: "vol1.jpg",
						minio_key: "cover-arts/dex-porn/vol1.jpg",
						source_url: SAFE_DATA_URL,
						cover_url: enabled ? SAFE_COVER_PROXY_PATH : LEAK_MINIO_URL,
						cover_censored: enabled,
						created_at: "2026-01-01T00:00:00Z",
					},
				]);
			}

			if (path === "/api/manga/m-porn/recommendations") {
				return reply(route, [
					{
						mangadex_id: "ext-nsfw-id",
						score: 0.88,
						title: "Raw Unvetted External Rec",
						author: "Unknown",
						artist: "Unknown",
						cover_url: LEAK_DEX_URL,
						content_rating: "erotica",
						status: "ongoing",
						year: "2025",
						local_manga_id: null,
					},
					{
						mangadex_id: "local-safe-id",
						score: 0.91,
						title: "Safe In Library Rec",
						author: "Test Author",
						artist: "Test Author",
						cover_url: SAFE_MINIO_URL,
						content_rating: "safe",
						status: "completed",
						year: "2023",
						local_manga_id: "m-safe",
						local_read_status: "completed",
					},
				]);
			}

			if (path === "/api/creators/Test%20Author/works") {
				return reply(route, {
					creator: {
						_id: "c1",
						name: "Test Author",
						slug: "test-author",
					},
					works: [
						{
							_id: "m-porn",
							mangadex_id: "dex-porn",
							title: "Sensitive Fixture Title",
							cover_url: enabled ? SAFE_COVER_PROXY_PATH : LEAK_MINIO_URL,
							cover_censored: enabled,
							content_rating: "pornographic",
							tag_ids: [],
							status: "ongoing",
							read_status: "reading",
							year: "2024",
						},
					],
				});
			}

			if (path === "/api/creators/Test%20Author/tierlists") {
				return reply(route, [
					{
						_id: "tl-1",
						creator_name: "Test Author",
						title: "Stream Board",
						category_tag: "Tổng hợp",
						is_default: true,
						revision: 1,
						ranked_count: 1,
						tier_count: 1,
						created_at: "2026-01-01T00:00:00Z",
						updated_at: "2026-01-01T00:00:00Z",
					},
				]);
			}

			if (path === "/api/tierlists/tl-1") {
				return reply(route, {
					_id: "tl-1",
					creator_name: "Test Author",
					creator_name_normalized: "test author",
					title: "Stream Board",
					category_tag: "Tổng hợp",
					is_default: true,
					revision: 1,
					settings: {
						card_aspect: "portrait",
						card_size: "normal",
						show_title: true,
						show_rating: true,
						show_role_badge: false,
						role_filter: "all",
						excluded_manga_ids: [],
					},
					tiers: [
						{
							row_id: "tier-s",
							label: "S",
							color_key: "crimson",
							item_count: 1,
							average_rating: 8,
							items: [
								{
									manga_id: "m-porn",
									title: "Sensitive Fixture Title",
									cover_url: enabled ? SAFE_COVER_PROXY_PATH : LEAK_MINIO_URL,
									default_cover_url: enabled
										? SAFE_COVER_PROXY_PATH
										: LEAK_MINIO_URL,
									cover_censored: enabled,
									content_rating: "pornographic",
									tag_ids: ["t-nsfw"],
									personal_rating: 8,
									read_status: "reading",
									creator_role: "both",
									is_newly_discovered: false,
								},
							],
						},
					],
					unranked_pool: [],
					excluded_pool: [],
					analytics: {
						total_creator_mangas: 1,
						ranked_count: 1,
						unranked_count: 0,
						excluded_count: 0,
						completion_pct: 100,
						overall_ranked_avg_rating: 8,
					},
					created_at: "2026-01-01T00:00:00Z",
					updated_at: "2026-01-01T00:00:00Z",
				});
			}

			if (path.endsWith("/stats") || path.endsWith("/storage")) {
				return reply(route, {});
			}
			return reply(route, []);
		},
	);

	return {
		getEnabled: () => enabled,
		setEnabled: (v: boolean) => {
			enabled = v;
		},
	};
}

async function assertNoLeakedCoverSrcs(page: Page) {
	const srcs = await page.evaluate(() =>
		Array.from(document.querySelectorAll("img")).map(
			(img) => img.getAttribute("src") || "",
		),
	);
	for (const src of srcs) {
		expect(src).not.toContain("LEAKSIG");
		expect(src).not.toContain("uploads.mangadex.org/covers/ext-nsfw-id");
	}
}

test.describe("Stream-Safe Covers (I6 & I7)", () => {
	test("hides original sensitive URLs, shows title overlay, removes Reveal, and allows safe cover zoom with Escape", async ({
		page,
	}) => {
		await setupStreamMocks(page, true);

		// 1. Manga List: click censored cover -> opens lightbox with safe URL only, Escape closes
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByTestId("stream-mode-header-toggle")).toBeVisible();
		await expect(page.getByTestId("stream-mode-header-toggle")).toHaveAttribute(
			"aria-label",
			/BẬT/i,
		);
		await expect(
			page.getByText("Sensitive Fixture Title").first(),
		).toBeVisible();
		await assertNoLeakedCoverSrcs(page);
		await expect(page.getByTitle("Reveal cover art")).toHaveCount(0);
		await expect(
			page.getByTestId("censored-title-overlay").first(),
		).toBeVisible();

		const listCensoredImg = page
			.locator('img[src*="/api/covers/safe"]')
			.first();
		await listCensoredImg.click({ force: true });
		const listLightbox = page.getByTestId("manga-list-cover-lightbox");
		await expect(listLightbox).toBeVisible();
		await expect(listLightbox.locator("img")).toHaveAttribute(
			"src",
			/\/api\/covers\/safe/,
		);
		await assertNoLeakedCoverSrcs(page);
		await page.keyboard.press("Escape");
		await expect(listLightbox).toHaveCount(0);

		// 2. Manga Detail hero cover + Cover Art Gallery + Recommendations
		await page.goto("/manga/m-porn?tab=art", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByText("Sensitive Fixture Title").first(),
		).toBeVisible();
		await assertNoLeakedCoverSrcs(page);
		await expect(page.getByTitle("Reveal cover art")).toHaveCount(0);

		const heroCensoredImg = page
			.locator('img[src*="/api/covers/safe"]')
			.first();
		await heroCensoredImg.click({ force: true });
		const heroLightbox = page.getByTestId("hero-cover-lightbox");
		await expect(heroLightbox).toBeVisible();
		await expect(heroLightbox.locator("img")).toHaveAttribute(
			"src",
			/\/api\/covers\/safe/,
		);
		await assertNoLeakedCoverSrcs(page);
		await page.keyboard.press("Escape");
		await expect(heroLightbox).toHaveCount(0);

		const volCard = page.getByRole("button", { name: /Vol\. 1/i });
		if (await volCard.count()) {
			await volCard.first().click();
			const galleryLightbox = page.getByTestId("cover-art-lightbox");
			await expect(galleryLightbox).toBeVisible();
			await expect(galleryLightbox.locator("img")).toHaveAttribute(
				"src",
				/\/api\/covers\/safe/,
			);
			await assertNoLeakedCoverSrcs(page);
			await page.keyboard.press("Escape");
			await expect(galleryLightbox).toHaveCount(0);
		}

		await page.goto("/manga/m-porn?tab=recommendations", {
			waitUntil: "domcontentloaded",
		});
		await page.waitForTimeout(200);
		await assertNoLeakedCoverSrcs(page);

		// 3. Author Detail safe zoom + Escape + Tierlist
		await page.goto("/author/Test%20Author", { waitUntil: "domcontentloaded" });
		await page.waitForTimeout(200);
		await assertNoLeakedCoverSrcs(page);

		const authorCensoredImg = page
			.locator('img[src*="/api/covers/safe"]')
			.first();
		await authorCensoredImg.click({ force: true });
		const authorLightbox = page.getByTestId("author-cover-lightbox");
		await expect(authorLightbox).toBeVisible();
		await expect(authorLightbox.locator("img")).toHaveAttribute(
			"src",
			/\/api\/covers\/safe/,
		);
		await assertNoLeakedCoverSrcs(page);
		await page.keyboard.press("Escape");
		await expect(authorLightbox).toHaveCount(0);

		await page.goto("/author/Test%20Author?tab=tierlist", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Stream Board").first()).toBeVisible();
		await assertNoLeakedCoverSrcs(page);
	});

	test("safe tierlist PNG export requests cover-image with safe=1", async ({
		page,
	}) => {
		const requestedCoverImages: URL[] = [];
		await setupStreamMocks(page, true, (url) => {
			requestedCoverImages.push(url);
		});

		await page.goto("/author/Test%20Author?tab=tierlist", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Stream Board").first()).toBeVisible();

		await page.getByRole("button", { name: /Xuất bảng/i }).click();
		await page.getByRole("button", { name: /Xuất ảnh PNG/i }).click();

		await expect
			.poll(() => requestedCoverImages.length, { timeout: 5000 })
			.toBeGreaterThan(0);
		for (const url of requestedCoverImages) {
			expect(url.searchParams.get("safe")).toBe("1");
		}
	});

	test("toggling stream mode reloads both current and background tabs via BroadcastChannel", async ({
		context,
	}) => {
		let sharedEnabled = false;
		const configurePage = async (p: Page) => {
			await p.route(
				(url) => url.pathname.startsWith("/api/"),
				async (route) => {
					const req = route.request();
					if (req.method() === "OPTIONS") {
						return route.fulfill({ status: 204, headers: CORS_HEADERS });
					}
					const path = new URL(req.url()).pathname;
					if (path === "/api/stream-mode") {
						if (req.method() === "PUT") {
							sharedEnabled = Boolean(
								(req.postDataJSON() as { enabled: boolean }).enabled,
							);
						}
						return reply(route, {
							enabled: sharedEnabled,
							configured: true,
							levels: {
								suggestive: 0,
								erotica: 2,
								pornographic: 3,
								unknown: 3,
							},
							tag_ids: [],
							tag_groups: [],
							tag_level: 3,
							style: "cutout",
							mute_skin: false,
						});
					}
					if (path === "/api/downloads/base-path") {
						return reply(route, { base_path: "D:\\Downloads\\Manga" });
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
					if (path === "/api/manga" || path === "/api/manga/") {
						return reply(route, { total: 0, items: [], skip: 0, limit: 20 });
					}
					return reply(route, []);
				},
			);
		};

		const pageA = await context.newPage();
		const pageB = await context.newPage();
		await configurePage(pageA);
		await configurePage(pageB);

		await pageA.goto("/", { waitUntil: "domcontentloaded" });
		await pageB.goto("/", { waitUntil: "domcontentloaded" });
		await expect(
			pageA.getByTestId("stream-mode-header-toggle"),
		).toHaveAttribute("aria-label", /Bật Chế độ stream/i);
		await expect(
			pageB.getByTestId("stream-mode-header-toggle"),
		).toHaveAttribute("aria-label", /Bật Chế độ stream/i);

		const reloadA = pageA.waitForEvent("load");
		const reloadB = pageB.waitForEvent("load");
		await pageA.getByTestId("stream-mode-header-toggle").click();
		await Promise.all([reloadA, reloadB]);

		await expect(
			pageA.getByTestId("stream-mode-header-toggle"),
		).toHaveAttribute("aria-label", /BẬT/i);
		await expect(
			pageB.getByTestId("stream-mode-header-toggle"),
		).toHaveAttribute("aria-label", /BẬT/i);
	});

	test("shows tag-level override warning and syncs preview level in Settings", async ({
		page,
	}) => {
		let savedPayload: Record<string, unknown> | null = null;
		const safeCoverUrl =
			"http://localhost:9000/manga-library/covers/safe-sample.jpg?X-Amz-Signature=SAFESIG";

		await page.route(
			(url) => url.pathname === "/api/covers/safe",
			(route) =>
				route.fulfill({
					status: 200,
					contentType: "image/svg+xml",
					headers: { ...CORS_HEADERS, "Cache-Control": "private, no-cache" },
					body: SAFE_SVG,
				}),
		);

		await page.route("http://localhost:9000/manga-library/**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "image/svg+xml",
				headers: CORS_HEADERS,
				body: SAFE_SVG,
			}),
		);

		await page.route(
			(url) =>
				url.pathname.startsWith("/api/") && url.pathname !== "/api/covers/safe",
			async (route) => {
				const req = route.request();
				if (req.method() === "OPTIONS") {
					return route.fulfill({ status: 204, headers: CORS_HEADERS });
				}
				const path = new URL(req.url()).pathname;
				if (path === "/api/stream-mode") {
					if (req.method() === "PUT") {
						savedPayload = req.postDataJSON() as Record<string, unknown>;
						return reply(route, { ...savedPayload, configured: true });
					}
					return reply(route, {
						enabled: true,
						configured: true,
						levels: {
							suggestive: 0,
							erotica: 0,
							pornographic: 1,
							unknown: 1,
						},
						tag_ids: [],
						tag_groups: ["nsfw"],
						tag_level: 3,
						style: "cutout",
						mute_skin: false,
					});
				}
				if (path === "/api/tags" || path === "/api/tags/") {
					return reply(route, [
						{ _id: "t-nsfw", name: { en: "Gore" }, group: "NSFW" },
					]);
				}
				if (path === "/api/manga" || path === "/api/manga/") {
					return reply(route, {
						total: 1,
						skip: 0,
						limit: 20,
						items: [
							{
								_id: "m-safe",
								title: "Safe Sample",
								content_rating: "safe",
								minio_cover_key: "covers/safe-sample.jpg",
								cover_url: safeCoverUrl,
								tag_ids: [],
							},
						],
					});
				}
				if (path === "/api/downloads/base-path") {
					return reply(route, { base_path: "D:\\Downloads\\Manga" });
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
				return reply(route, []);
			},
		);

		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await page.getByRole("tab", { name: /Hiển thị & Livestream/i }).click();

		// Tag-level override warning must appear because tag_groups=["nsfw"] at level 3 (95%) overrides lower rating levels
		const warning = page.getByTestId("tag-level-override-warning");
		await expect(warning).toBeVisible();
		await expect(warning).toContainText(/NSFW/i);
		await expect(warning).toContainText(/95%/i);

		const summary = page.getByTestId("effective-level-summary");
		await expect(summary).toBeVisible();
		await expect(summary).toContainText(/NSFW/i);
		await expect(summary).toContainText(/95%/i);

		// Preview starts synced to effective strength 95
		const previewImg = page.locator('img[alt="Xem thử"]');
		await expect(previewImg).toHaveAttribute("src", /strength=95/);

		// Lower strength via preset 35% -> preview immediately updates to strength=35 and warning narrows (no longer overrides Pornographic at 55%)
		await page.getByTestId("preset-strength-35").click();
		await expect(previewImg).toHaveAttribute("src", /strength=35/);
		await expect(summary).toContainText(/35%/i);

		// Save sends tag_strength: 35
		await page
			.getByRole("button", { name: /Lưu cấu hình Chế độ stream/i })
			.click();
		await expect
			.poll(
				() => (savedPayload as { tag_strength?: number } | null)?.tag_strength,
				{
					timeout: 5000,
				},
			)
			.toBe(35);
	});

	test("quick presets 35% · Nhẹ and 0% · Tắt mờ sync rating strengths, tag_strength, and preview", async ({
		page,
	}) => {
		let savedPayload: {
			tag_strength?: number;
			strengths?: Record<string, number>;
		} | null = null;
		const getSavedPayload = () => savedPayload;
		const safeCoverUrl =
			"http://localhost:9000/manga-library/covers/safe-sample.jpg?X-Amz-Signature=SAFESIG";

		await page.route(
			(url) => url.pathname === "/api/covers/safe",
			(route) =>
				route.fulfill({
					status: 200,
					contentType: "image/svg+xml",
					headers: { ...CORS_HEADERS, "Cache-Control": "private, no-cache" },
					body: SAFE_SVG,
				}),
		);

		await page.route("http://localhost:9000/manga-library/**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "image/svg+xml",
				headers: CORS_HEADERS,
				body: SAFE_SVG,
			}),
		);

		await page.route(
			(url) =>
				url.pathname.startsWith("/api/") && url.pathname !== "/api/covers/safe",
			async (route) => {
				const req = route.request();
				if (req.method() === "OPTIONS") {
					return route.fulfill({ status: 204, headers: CORS_HEADERS });
				}
				const path = new URL(req.url()).pathname;
				if (path === "/api/stream-mode") {
					if (req.method() === "PUT") {
						savedPayload = req.postDataJSON() as {
							tag_strength?: number;
							strengths?: Record<string, number>;
						};
						return reply(route, { ...savedPayload, configured: true });
					}
					return reply(route, {
						enabled: true,
						configured: true,
						levels: {
							suggestive: 0,
							erotica: 2,
							pornographic: 3,
							unknown: 3,
						},
						strengths: {
							suggestive: 0,
							erotica: 80,
							pornographic: 95,
							unknown: 95,
						},
						tag_ids: [],
						tag_groups: ["nsfw"],
						tag_level: 3,
						tag_strength: 95,
						style: "cutout",
						mute_skin: true,
					});
				}
				if (path === "/api/tags" || path === "/api/tags/") {
					return reply(route, [
						{ _id: "t-nsfw", name: { en: "Gore" }, group: "NSFW" },
					]);
				}
				if (path === "/api/manga" || path === "/api/manga/") {
					return reply(route, {
						total: 1,
						skip: 0,
						limit: 20,
						items: [
							{
								_id: "m-safe",
								title: "Safe Sample",
								content_rating: "safe",
								minio_cover_key: "covers/safe-sample.jpg",
								cover_url: safeCoverUrl,
								tag_ids: [],
							},
						],
					});
				}
				if (path === "/api/downloads/base-path") {
					return reply(route, { base_path: "D:\\Downloads\\Manga" });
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
				return reply(route, []);
			},
		);

		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await page.getByRole("tab", { name: /Hiển thị & Livestream/i }).click();

		const summary = page.getByTestId("effective-level-summary");
		await expect(summary).toContainText(/Trung hoà da đang BẬT/i);
		await expect(summary).toContainText(/95%/i);

		const previewImg = page.locator('img[alt="Xem thử"]');
		await expect(previewImg).toHaveAttribute("src", /strength=95/);

		const presetLight = page.getByTestId("preset-strength-35");
		await presetLight.click();
		await expect(presetLight).toHaveAttribute("aria-pressed", "true");
		await expect(previewImg).toHaveAttribute("src", /strength=35/);
		await expect(summary).toContainText(/35%/i);

		const presetZero = page.getByTestId("preset-strength-0");
		await presetZero.click();
		await expect(presetZero).toHaveAttribute("aria-pressed", "true");
		await expect(previewImg).toHaveAttribute("src", /safe-sample\.jpg/);

		await page
			.getByRole("button", { name: /Lưu cấu hình Chế độ stream/i })
			.click();
		await expect
			.poll(() => getSavedPayload()?.tag_strength, { timeout: 5000 })
			.toBe(0);
		expect(getSavedPayload()?.strengths).toEqual({
			suggestive: 0,
			erotica: 0,
			pornographic: 0,
			unknown: 0,
		});
	});

	test("GlobalSettingsDialog master strength slider saves via PUT /api/stream-mode and reloads covers", async ({
		page,
	}) => {
		let currentRules = {
			enabled: true,
			configured: true,
			levels: {
				suggestive: 0,
				erotica: 0,
				pornographic: 0,
				unknown: 0,
			},
			strengths: {
				suggestive: 0,
				erotica: 0,
				pornographic: 0,
				unknown: 0,
			},
			tag_ids: [] as string[],
			tag_groups: ["nsfw"],
			tag_level: 1,
			tag_strength: 20,
			style: "cutout",
			mute_skin: true,
		};
		let putCount = 0;

		await page.route(
			(url) => url.pathname === "/api/covers/safe",
			(route) =>
				route.fulfill({
					status: 200,
					contentType: "image/svg+xml",
					headers: { ...CORS_HEADERS, "Cache-Control": "private, no-cache" },
					body: SAFE_SVG,
				}),
		);

		await page.route("http://localhost:9000/manga-library/**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "image/svg+xml",
				headers: CORS_HEADERS,
				body: SAFE_SVG,
			}),
		);

		await page.route(
			(url) =>
				url.pathname.startsWith("/api/") && url.pathname !== "/api/covers/safe",
			async (route) => {
				const req = route.request();
				if (req.method() === "OPTIONS") {
					return route.fulfill({ status: 204, headers: CORS_HEADERS });
				}
				const path = new URL(req.url()).pathname;
				if (path === "/api/stream-mode") {
					if (req.method() === "PUT") {
						putCount += 1;
						currentRules = {
							...(req.postDataJSON() as typeof currentRules),
							configured: true,
						};
					}
					return reply(route, currentRules);
				}
				if (path === "/api/tags" || path === "/api/tags/") {
					return reply(route, [
						{ _id: "t-nsfw", name: { en: "Mature" }, group: "NSFW" },
					]);
				}
				if (path === "/api/manga" || path === "/api/manga/") {
					const coverUrl = `/api/covers/safe?ref=azpjb3ZlcnMvcG9ybi1sZWFrLmpwZw&level=${currentRules.tag_level}&strength=${currentRules.tag_strength}&style=${currentRules.style}${currentRules.mute_skin ? "&skin=1" : ""}`;
					return reply(route, {
						total: 1,
						skip: 0,
						limit: 20,
						items: [
							{
								_id: "m-nsfw",
								mangadex_id: "dex-nsfw",
								title: "NSFW Fixture Title",
								author: "Test Author",
								artist: "Test Author",
								year: "2024",
								status: "ongoing",
								read_status: "reading",
								personal_rating: 8,
								content_rating: "pornographic",
								tag_ids: ["t-nsfw"],
								cover_url: coverUrl,
								cover_censored: true,
								added_at: "2026-01-01T00:00:00Z",
								updated_at: "2026-01-01T00:00:00Z",
							},
						],
					});
				}
				if (path === "/api/downloads/base-path") {
					return reply(route, { base_path: "D:\\Downloads\\Manga" });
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
				return reply(route, []);
			},
		);

		await page.goto("/", { waitUntil: "domcontentloaded" });
		const firstCover = page.locator('img[src*="/api/covers/safe"]').first();
		await expect(firstCover).toHaveAttribute("src", /strength=20/);

		await page.getByRole("button", { name: "Global Settings" }).click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		const masterSlider = page.getByTestId("global-master-strength");
		await expect(masterSlider).toBeVisible();

		// Assert zero horizontal overflow inside dialog & single-row presets on desktop
		const overflowOk = await dialog.evaluate(
			(el) => el.scrollWidth <= el.clientWidth + 2,
		);
		expect(overflowOk).toBe(true);
		const viewport = page.viewportSize();
		if (viewport && viewport.width >= 1024) {
			const presetTops = await page
				.locator('[data-testid="stream-level-presets"] button')
				.evaluateAll((els) =>
					els.map((e) => Math.round(e.getBoundingClientRect().top)),
				);
			expect(presetTops.length).toBe(5);
			expect(
				Math.max(...presetTops) - Math.min(...presetTops),
			).toBeLessThanOrEqual(2);
		}

		await page.getByTestId("preset-strength-35").click();
		const reloadPromise = page.waitForEvent("load");
		await page.getByRole("button", { name: /Lưu cài đặt/i }).click();
		await reloadPromise;

		expect(putCount).toBe(1);
		expect(currentRules.tag_strength).toBe(35);
		await expect(
			page.locator('img[src*="/api/covers/safe"]').first(),
		).toHaveAttribute("src", /strength=35/);
	});
});
