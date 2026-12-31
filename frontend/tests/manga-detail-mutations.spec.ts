import { expect, type Page, type Route, test } from "@playwright/test";
import { runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='320'%3E%3Crect width='100%25' height='100%25' fill='%2327272a'/%3E%3Ctext x='50%25' y='50%25' fill='%23f4f4f5' font-size='16' text-anchor='middle' dy='.3em'%3ECover%3C/text%3E%3C/svg%3E";

const TAG_ACTION_ID = "507f1f77bcf86cd799439011";
const TAG_DRAMA_ID = "507f1f77bcf86cd799439022";
const TAG_MATURE_ID = "507f1f77bcf86cd799439033";
const TAG_SUGGESTIVE_ID = "507f1f77bcf86cd799439044";
const TAG_DOUJINSHI_ID = "507f1f77bcf86cd799439055";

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

async function setupDetailMocks(
	page: Page,
	options: {
		omitCoverOnPut?: boolean;
		extraTagIds?: string[];
		contentRating?: string;
		streamModeEnabled?: boolean;
		links?: Array<{ title: string; url: string; type?: string }>;
		getDownloads?: () => Array<Record<string, unknown>>;
	} = {},
) {
	const putPayloads: Array<Record<string, unknown> | null> = [];

	let mangaState: Record<string, unknown> = {
		_id: "m-mut-1",
		id: "m-mut-1",
		title: "Mousou Sister Test",
		alt_titles: ["ja|Original Title"],
		author: "Uemura Natsuki",
		artist: "Totoki",
		description: "Synopsis for regression test.",
		year: "2025",
		status: "completed",
		read_status: "unread",
		personal_rating: null,
		content_rating: options.contentRating ?? "safe",
		publication_demographic: "shounen",
		original_language: "ja",
		volumes: 2,
		chapters: 14,
		tag_ids: [TAG_ACTION_ID, ...(options.extraTagIds ?? [])],
		links: options.links ?? [],
		cover_url: COVER_SVG,
		updated_at: "2026-12-30T10:00:00Z",
	};

	const historyState: Array<Record<string, unknown>> = [
		{
			_id: "log-tag-1",
			action: "update_metadata",
			field: "tag_ids",
			old_value: [TAG_DRAMA_ID],
			new_value: [TAG_ACTION_ID],
			timestamp: "2026-12-30T09:00:00Z",
		},
	];

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/manga/m-mut-1") {
				if (req.method() === "PUT") {
					// Strictly emulate FastAPI PUT /api/manga/{id}:
					// ignores non-"metadata" form fields and returns unchanged manga with HTTP 200.
					const parsed = parseMetadataFormField(req);
					putPayloads.push(parsed);
					if (parsed) {
						mangaState = {
							...mangaState,
							...parsed,
							updated_at: new Date().toISOString(),
						};
					}
					const responseBody = options.omitCoverOnPut
						? { ...mangaState, cover_url: null }
						: mangaState;
					return reply(route, responseBody);
				}
				return reply(route, mangaState);
			}
			if (path === "/api/manga/m-mut-1/reviews") return reply(route, []);
			if (path === "/api/manga/m-mut-1/history") {
				return reply(route, historyState);
			}
			if (path === "/api/manga/m-mut-1/chapters") {
				return reply(route, { chapters: [] });
			}
			if (path === "/api/manga/m-mut-1/reading-progress") {
				return reply(route, {});
			}
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, [
					{
						_id: TAG_ACTION_ID,
						name: { en: "Action" },
						group: "genre",
						color: "#2563eb",
					},
					{
						_id: TAG_DRAMA_ID,
						name: { en: "Drama" },
						group: "genre",
						color: "#7c3aed",
					},
					{
						_id: TAG_MATURE_ID,
						name: { en: "Mature" },
						group: "format",
						color: "#ef4444",
					},
					{
						_id: TAG_SUGGESTIVE_ID,
						name: { en: "Suggestive" },
						group: "format",
						color: "#eab308",
					},
					{
						_id: TAG_DOUJINSHI_ID,
						name: { en: "Doujinshi" },
						group: "format",
						color: "#7c3aed",
					},
				]);
			}
			if (path === "/api/downloads/tasks") {
				return reply(route, options.getDownloads ? options.getDownloads() : []);
			}
			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: false });
			}
			if (path === "/api/stream-mode") {
				return reply(route, {
					enabled: Boolean(options.streamModeEnabled),
					hide_rating: false,
					configured: true,
				});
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

test.describe("MangaDetail PUT /api/manga FormData contract & modal regressions", () => {
	test("updates read status and rating via multipart metadata JSON while preserving cover_url", async ({
		page,
	}) => {
		const { putPayloads } = await setupDetailMocks(page, {
			omitCoverOnPut: true,
		});
		await page.goto("/manga/m-mut-1", { waitUntil: "domcontentloaded" });

		await expect(
			page.getByRole("heading", { name: "Mousou Sister Test" }),
		).toBeVisible();

		const statusSelect = page.locator(
			'select[title="Click to change read status"]',
		);
		await expect(statusSelect).toHaveValue("unread");
		await statusSelect.selectOption("reading");
		await expect(statusSelect).toHaveValue("reading");
		await expect(page.getByText("Đã cập nhật trạng thái đọc.")).toBeVisible();
		expect(putPayloads[0]?.read_status).toBe("reading");

		const ratingTrigger = page.getByTestId("manga-rating-picker");
		await expect(ratingTrigger).toContainText("Chấm điểm");
		await ratingTrigger.click();
		const ratingPopover = page.getByTestId("rating-picker-popover");
		await expect(ratingPopover).toBeVisible();
		await ratingPopover.locator('[data-rating-option="8.5"]').click();
		await expect(ratingPopover).toHaveCount(0);
		await expect(ratingTrigger).toContainText("8.5");
		await expect(ratingTrigger).toContainText("Rất cuốn");
		await expect(page.getByText("Đã cập nhật điểm đánh giá.")).toBeVisible();
		expect(putPayloads[1]?.personal_rating).toBe(8.5);

		// Cover must stay intact even when PUT response omits cover_url
		const heroCover = page.locator('div[data-vt-cover="true"] img');
		await expect(heroCover).toHaveAttribute("src", /data:image\/svg\+xml/);
	});

	test("Edit Metadata modal has dialog role, closes on Escape, saves metadata JSON, and alt titles use lang|title", async ({
		page,
	}) => {
		const { putPayloads } = await setupDetailMocks(page);
		await page.goto("/manga/m-mut-1", { waitUntil: "domcontentloaded" });

		await expect(
			page.getByRole("heading", { name: "Mousou Sister Test" }),
		).toBeVisible();

		// Open Edit Metadata modal and verify Escape closes it once the dropdown menu finishes closing
		await page.getByRole("button", { name: "Thêm" }).click();
		await page.getByRole("menuitem", { name: "Sửa metadata" }).click();
		const editDialog = page.getByTestId("edit-metadata-modal");
		await expect(editDialog).toHaveAttribute("role", "dialog");
		await expect(editDialog).toHaveAttribute("aria-modal", "true");
		await expect(page.getByRole("menu")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(editDialog).toHaveCount(0);

		// Re-open, edit title & chapters, save
		await page.getByRole("button", { name: "Thêm" }).click();
		await page.getByRole("menuitem", { name: "Sửa metadata" }).click();
		await expect(editDialog).toBeVisible();
		await editDialog
			.getByPlaceholder("Enter official manga title...")
			.fill("Mousou Sister Updated");
		await editDialog.getByPlaceholder("e.g. 104").fill("15");
		await editDialog.getByRole("button", { name: "Save Changes" }).click();
		await expect(
			page.getByRole("heading", { name: "Mousou Sister Updated" }),
		).toBeVisible();
		expect(putPayloads[0]?.title).toBe("Mousou Sister Updated");
		expect(putPayloads[0]?.chapters).toBe(15);

		// Add alternative title and verify vi|title format
		await page.getByRole("button", { name: "Edit", exact: true }).click();
		await page
			.getByPlaceholder("Enter alternative title...")
			.fill("Chị Gái Mộng Mơ");
		await page.getByRole("button", { name: "Add", exact: true }).click();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(page.getByText("Chị Gái Mộng Mơ")).toBeVisible();
		await expect(page.getByText("VI", { exact: true })).toBeVisible();
		expect(putPayloads[1]?.alt_titles).toContain("vi|Chị Gái Mộng Mơ");
	});

	test("LogsActivityTab resolves tag_ids to readable tag names instead of Tag(xxxx)", async ({
		page,
	}) => {
		await setupDetailMocks(page);
		await page.goto("/manga/m-mut-1?tab=logs", {
			waitUntil: "domcontentloaded",
		});

		const logPanel = page.getByRole("tabpanel", {
			name: /Nhật ký & Hoạt động/,
		});
		await expect(logPanel.getByText("Drama")).toBeVisible();
		await expect(logPanel.getByText("Action")).toBeVisible();
		await expect(logPanel.getByText(/Tag\(/)).toHaveCount(0);
	});

	test("Format tag badges and tracker chips maintain WCAG AA contrast in dark mode", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ mode: "dark", palette: "editorial" }),
			);
		});
		await setupDetailMocks(page, {
			extraTagIds: [TAG_MATURE_ID, TAG_SUGGESTIVE_ID, TAG_DOUJINSHI_ID],
			links: [
				{
					title: "Anime-Planet",
					url: "https://www.anime-planet.com/manga/test",
					type: "tracker",
				},
			],
		});
		await page.goto("/manga/m-mut-1", { waitUntil: "domcontentloaded" });

		const getContrast = async (locator: ReturnType<Page["getByText"]>) =>
			locator.evaluate((el) => {
				const parse = (raw: string) => {
					const m = raw.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
					if (!m) return null;
					return [Number(m[1]), Number(m[2]), Number(m[3])] as const;
				};
				const lin = (c: number) => {
					const s = c / 255;
					return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
				};
				const lum = (rgb: readonly [number, number, number]) =>
					0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
				const style = getComputedStyle(el);
				const fg = parse(style.color);
				const bg = parse(style.backgroundColor);
				if (!fg || !bg) {
					return {
						color: style.color,
						backgroundColor: style.backgroundColor,
						ratio: 0,
					};
				}
				const l1 = lum(fg);
				const l2 = lum(bg);
				return {
					color: style.color,
					backgroundColor: style.backgroundColor,
					ratio: (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05),
				};
			});

		const mature = page.getByText("Mature", { exact: true });
		await expect(mature).toBeVisible();
		const matureStyle = await getContrast(mature);
		expect(matureStyle.color).toBe("rgb(255, 255, 255)");
		expect(matureStyle.ratio).toBeGreaterThanOrEqual(4.5);

		const suggestive = page.getByText("Suggestive", { exact: true });
		await expect(suggestive).toBeVisible();
		const suggestiveStyle = await getContrast(suggestive);
		expect(suggestiveStyle.color).toBe("rgb(17, 24, 39)");
		expect(suggestiveStyle.ratio).toBeGreaterThanOrEqual(7.0);

		const doujinshi = page.getByText("Doujinshi", { exact: true });
		await expect(doujinshi).toBeVisible();
		const doujinshiStyle = await getContrast(doujinshi);
		expect(doujinshiStyle.color).toBe("rgb(255, 255, 255)");
		expect(doujinshiStyle.backgroundColor).toBe("rgb(124, 58, 237)");

		await runAxeWcagCheck(page, "manga-detail-tags-dark", [["main"]]);
	});

	test("DropdownMenu items show pointer cursor and DownloadWidget does not overlap SteamNotification", async ({
		page,
	}) => {
		let completeDownload = false;
		await setupDetailMocks(page, {
			getDownloads: () => {
				return [
					{
						_id: "dl-1",
						manga_id: "m-mut-1",
						manga_title: "Shoujo no Himegoto",
						status: completeDownload ? "completed" : "downloading",
						progress: completeDownload ? 1 : 0.65,
						total_chapters: 10,
						completed_chapters: completeDownload ? 10 : 6,
					},
					{
						_id: "dl-2",
						manga_id: "m-mut-1",
						manga_title: "Active Download 2",
						status: "downloading",
						progress: 0.3,
						total_chapters: 5,
						completed_chapters: 1,
					},
				];
			},
		});
		await page.goto("/manga/m-mut-1", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByRole("heading", { name: "Mousou Sister Test" }),
		).toBeVisible();

		// 1. Verify every enabled DropdownMenu item in "Thêm" shows cursor: pointer
		await page.getByRole("button", { name: "Thêm" }).click();
		const menuItems = page.locator(
			'[role="menuitem"]:not([data-disabled]):not([aria-disabled="true"])',
		);
		expect(await menuItems.count()).toBeGreaterThanOrEqual(4);
		const itemCursors = await menuItems.evaluateAll((els) =>
			els.map((el) => ({
				text: el.textContent?.trim(),
				cursor: getComputedStyle(el).cursor,
			})),
		);
		for (const item of itemCursors) {
			expect(
				item.cursor,
				`Expected pointer cursor for menuitem "${item.text}"`,
			).toBe("pointer");
		}
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);

		// 2. Verify ThemeToggle menuitemradio items show cursor: pointer
		await page.getByRole("button", { name: "Đổi giao diện" }).click();
		const radioItems = page.locator(
			'[role="menuitemradio"]:not([data-disabled]):not([aria-disabled="true"])',
		);
		expect(await radioItems.count()).toBeGreaterThanOrEqual(8);
		const radioCursors = await radioItems.evaluateAll((els) =>
			els.map((el) => ({
				text: el.textContent?.trim(),
				cursor: getComputedStyle(el).cursor,
			})),
		);
		for (const item of radioCursors) {
			expect(
				item.cursor,
				`Expected pointer cursor for menuitemradio "${item.text}"`,
			).toBe("pointer");
		}
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toHaveCount(0);

		// 3. Open DownloadWidget, refresh tasks to trigger completion SteamNotification, assert zero overlap
		await page.getByRole("button", { name: "Mở danh sách tải xuống" }).click();
		const widget = page.getByTestId("download-widget");
		await expect(widget).toBeVisible();
		await expect(page.getByText("Active Downloads")).toBeVisible();
		completeDownload = true;
		await page.getByRole("button", { name: "Làm mới danh sách tải" }).click();

		const steamToast = page.getByTestId("steam-notification");
		await expect(steamToast).toBeVisible({ timeout: 5000 });
		// Wait briefly for entrance motion to settle
		await page.waitForTimeout(350);

		const widgetBox = await widget.boundingBox();
		const toastBox = await steamToast.boundingBox();
		expect(widgetBox && toastBox).toBeTruthy();
		if (widgetBox && toastBox) {
			const intersects =
				widgetBox.x < toastBox.x + toastBox.width &&
				widgetBox.x + widgetBox.width > toastBox.x &&
				widgetBox.y < toastBox.y + toastBox.height &&
				widgetBox.y + widgetBox.height > toastBox.y;
			expect(intersects).toBe(false);
		}
	});

	test("switches between classic, mangadex, cinematic, and compact display layouts with WCAG AA & Stream-Safe compliance", async ({
		page,
	}) => {
		await setupDetailMocks(page, {
			extraTagIds: [TAG_MATURE_ID],
		});
		await page.goto("/manga/m-mut-1", { waitUntil: "domcontentloaded" });
		await expect(page.locator('[data-hero-layout="classic"]')).toBeVisible();

		// Switch to MangaDex Banner via ThemeToggle dropdown & verify persistence
		await page.getByRole("button", { name: "Đổi giao diện" }).click();
		await page.getByRole("menuitemradio", { name: "MangaDex Banner" }).click();
		await expect(page.locator('[data-hero-layout="mangadex"]')).toBeVisible();
		await expect(page.locator('[data-hero-backdrop-img="true"]')).toHaveCount(
			1,
		);
		await expect
			.poll(() =>
				page.evaluate(() => document.documentElement.dataset.layout ?? ""),
			)
			.toBe("mangadex");

		await page.reload({ waitUntil: "domcontentloaded" });
		await expect(page.locator('[data-hero-layout="mangadex"]')).toBeVisible();

		// Verify MangaDex Banner WCAG AA + zero overflow in both Light and Dark mode
		for (const mode of ["light", "dark"] as const) {
			await page.evaluate((m) => {
				document.documentElement.classList.toggle("dark", m === "dark");
			}, mode);
			await page.waitForTimeout(100);
			const noOverflow = await page.evaluate(
				() => document.documentElement.scrollWidth <= window.innerWidth + 1,
			);
			expect(noOverflow, `overflow in mangadex (${mode})`).toBe(true);
			await runAxeWcagCheck(page, `hero-mangadex-${mode}`, [["main"]]);
		}

		// Switch to Cinematic and Compact via GlobalSettingsDialog
		await page.getByRole("button", { name: "Cài đặt nhanh" }).click();
		const settingsDialog = page.getByRole("dialog");
		await expect(settingsDialog).toBeVisible();
		await settingsDialog.getByRole("button", { name: "Tạp chí" }).click();
		await page.keyboard.press("Escape");
		await expect(settingsDialog).toBeHidden();
		await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);
		await expect(page.locator('[data-hero-layout="cinematic"]')).toBeVisible();
		await runAxeWcagCheck(page, "hero-cinematic", [["main"]]);

		await page.getByRole("button", { name: "Cài đặt nhanh" }).click();
		const compactSettingsDialog = page.getByRole("dialog");
		await expect(compactSettingsDialog).toBeVisible();
		await compactSettingsDialog
			.getByRole("button", { name: "Gọn nhẹ" })
			.click();
		await page.keyboard.press("Escape");
		await expect(compactSettingsDialog).toBeHidden();
		await expect(page.locator('[data-slot="dialog-overlay"]')).toHaveCount(0);
		await expect(page.locator('[data-hero-layout="compact"]')).toBeVisible();
		const compactNoOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth <= window.innerWidth + 1,
		);
		expect(compactNoOverflow).toBe(true);
		await runAxeWcagCheck(page, "hero-compact", [["main"]]);
	});

	test("blocks raw cover backdrop image when Stream Mode placeholder applies", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ mode: "dark", layout: "mangadex" }),
			);
		});
		await setupDetailMocks(page, {
			contentRating: "erotica",
			streamModeEnabled: true,
		});
		await page.goto("/manga/m-mut-1", { waitUntil: "domcontentloaded" });
		await expect(page.locator('[data-hero-layout="mangadex"]')).toBeVisible();
		await expect(page.locator('[data-hero-backdrop="true"]')).toBeVisible();
		await expect(page.locator('[data-hero-backdrop-img="true"]')).toHaveCount(
			0,
		);
	});
});
