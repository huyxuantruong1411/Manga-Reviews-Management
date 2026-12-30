import { expect, type Page, type Route, test } from "@playwright/test";
import {
	formatLocalIsoDate,
	resolvePeriodPreset,
} from "../src/lib/periodRange";
import type { TierboardDetail } from "../src/types/tierboard";
import { TINY_PNG_DATA_URL } from "./fixtures/semantic/mockData";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

const TAGS = [
	{ _id: "t-act", name: { en: "Action", vi: "Hành động" }, group: "genre" },
	{ _id: "t-fan", name: { en: "Fantasy", vi: "Giả tưởng" }, group: "genre" },
];

const SAFE_COVER_URL = "/api/covers/safe?manga_id=m2&key=covers%2Fm2.jpg&v=3";

function makeBaseBoard(overrides?: Partial<TierboardDetail>): TierboardDetail {
	return {
		_id: "tb-1",
		title: "Tier list 2026",
		description: null,
		filter: {
			period: {
				preset: "this_year",
				date_from: "2026-01-01",
				date_to: "2026-12-31",
				timezone: "Asia/Saigon",
			},
			activities: ["completed"],
			include_tags: [],
			include_tag_mode: "any",
			exclude_tags: [],
			content_ratings: [],
			demographics: [],
			original_languages: [],
			publication_statuses: [],
			year_start: null,
			year_end: null,
			rating_min: null,
			rating_max: null,
			include_list_ids: [],
			exclude_list_ids: [],
		},
		revision: 1,
		settings: {
			card_aspect: "portrait",
			card_size: "normal",
			show_title: false,
			show_rating: false,
		},
		tiers: [
			{
				row_id: "tier-s",
				label: "S",
				color_key: "crimson",
				items: [],
				item_count: 0,
				average_rating: null,
			},
			{
				row_id: "tier-a",
				label: "A",
				color_key: "amber",
				items: [],
				item_count: 0,
				average_rating: null,
			},
		],
		unranked_pool: [
			{
				manga_id: "m1",
				title: "Alpha Work",
				cover_url: TINY_PNG_DATA_URL,
				default_cover_url: TINY_PNG_DATA_URL,
				personal_rating: 9.5,
				read_status: "completed",
				year: "2026",
				content_rating: "safe",
				tag_ids: ["t-act"],
				creator_role: "both",
				is_newly_discovered: false,
				last_read_at: "2026-05-01T00:00:00Z",
			},
			{
				manga_id: "m2",
				title: "Sensitive Work",
				cover_url: SAFE_COVER_URL,
				default_cover_url: SAFE_COVER_URL,
				cover_censored: true,
				personal_rating: 8.5,
				read_status: "completed",
				year: "2026",
				content_rating: "erotica",
				tag_ids: ["t-fan"],
				creator_role: "both",
				is_newly_discovered: false,
				last_read_at: "2026-04-01T00:00:00Z",
			},
		],
		excluded_pool: [],
		analytics: {
			total_members: 2,
			ranked_count: 0,
			unranked_count: 2,
			excluded_count: 0,
			completion_pct: 0,
			overall_ranked_avg_rating: null,
		},
		last_synced_at: "2026-05-01T00:00:00Z",
		created_at: "2026-05-01T00:00:00Z",
		updated_at: "2026-05-01T00:00:00Z",
		...overrides,
	};
}

async function setupCommonMocks(
	page: Page,
	options?: { streamEnabled?: boolean },
) {
	const streamEnabled = Boolean(options?.streamEnabled);
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, TAGS);
			}
			if (path === "/api/stream-mode") {
				return reply(route, {
					enabled: streamEnabled,
					default_blur_level: streamEnabled ? 3 : 0,
					style: "cutout",
					blur_erotica: streamEnabled,
					blur_pornographic: streamEnabled,
					blur_suggestive: false,
					blur_unknown: false,
					hide_rating: false,
					blocked_tag_ids: [],
					blocked_tag_groups: [],
					tag_rules: {},
					levels: streamEnabled ? { erotica: 3, pornographic: 4 } : {},
				});
			}
			if (path === "/api/covers/safe") {
				const buf = Buffer.from(TINY_PNG_DATA_URL.split(",")[1], "base64");
				return route.fulfill({
					status: 200,
					headers: { ...CORS_HEADERS, "Content-Type": "image/png" },
					body: buf,
				});
			}
			if (
				path === "/api/tierlists/manga/m1/cover-image" ||
				path === "/api/tierlists/manga/m2/cover-image"
			) {
				const buf = Buffer.from(TINY_PNG_DATA_URL.split(",")[1], "base64");
				return route.fulfill({
					status: 200,
					headers: { ...CORS_HEADERS, "Content-Type": "image/png" },
					body: buf,
				});
			}
			if (path === "/api/downloads/tasks") return reply(route, []);
			if (path === "/api/semantic/settings")
				return reply(route, { enabled: false });
			if (path === "/api/activity/snapshot") {
				return reply(route, {
					active_jobs: [],
					recent_events: [],
					worker: { alive: false },
				});
			}
			if (path === "/api/manga-lists") return reply(route, []);
			return reply(route, {});
		},
	);
}

test.describe("periodRange local calendar math", () => {
	test("handles year boundaries, leap Feb 29, non-leap Feb 28, and Monday week start", () => {
		// Sunday Jan 4, 2026 -> this_week starts Monday Dec 29, 2025
		const sun = new Date(2026, 0, 4, 23, 59, 0);
		expect(resolvePeriodPreset("this_week", sun, "Asia/Saigon")).toMatchObject({
			date_from: "2025-12-29",
			date_to: "2026-01-04",
		});

		// Leap year Feb 2024
		const leap = new Date(2024, 1, 15, 0, 5, 0);
		expect(
			resolvePeriodPreset("this_month", leap, "Asia/Saigon"),
		).toMatchObject({ date_from: "2024-02-01", date_to: "2024-02-29" });

		// Non-leap Feb 2026
		const nonLeap = new Date(2026, 1, 10, 0, 5, 0);
		expect(
			resolvePeriodPreset("this_month", nonLeap, "Asia/Saigon"),
		).toMatchObject({ date_from: "2026-02-01", date_to: "2026-02-28" });

		// H1 / H2 / all_time / local formatting
		expect(
			resolvePeriodPreset("first_half", nonLeap, "Asia/Saigon"),
		).toMatchObject({ date_from: "2026-01-01", date_to: "2026-06-30" });
		expect(
			resolvePeriodPreset("second_half", nonLeap, "Asia/Saigon"),
		).toMatchObject({ date_from: "2026-07-01", date_to: "2026-12-31" });
		expect(
			resolvePeriodPreset("all_time", nonLeap, "Asia/Saigon"),
		).toMatchObject({ date_from: null, date_to: null });
		expect(formatLocalIsoDate(new Date(2026, 0, 1, 0, 0, 0))).toBe(
			"2026-01-01",
		);
	});
});

test.describe("Static Manga Lists UI (WP5)", () => {
	test("creates list and resolves pasted text with ambiguous candidate requiring explicit selection", async ({
		page,
	}, testInfo) => {
		await setupCommonMocks(page);
		let addedIds: string[] = [];
		const listDoc = {
			_id: "list-1",
			name: "Top 2026",
			description: null,
			items: [] as unknown[],
			item_count: 0,
			revision: 1,
			created_at: "2026-05-01T00:00:00Z",
			updated_at: "2026-05-01T00:00:00Z",
		};

		await page.route("**/api/manga-lists", async (route) => {
			if (route.request().method() === "POST") {
				return reply(route, listDoc, 201);
			}
			return reply(route, [{ ...listDoc, cover_previews: [] }]);
		});
		await page.route("**/api/manga-lists/list-1", (route) =>
			reply(route, listDoc),
		);
		await page.route("**/api/manga-lists/resolve", (route) =>
			reply(route, {
				matched: [
					{
						manga_id: "m1",
						title: "Alpha Work",
						cover_url: TINY_PNG_DATA_URL,
						tag_ids: [],
					},
				],
				ambiguous: [
					{
						raw: "Shadow",
						candidates: [
							{ manga_id: "m3", title: "Shadow Alpha", tag_ids: [] },
							{ manga_id: "m4", title: "Shadow Beta", tag_ids: [] },
						],
					},
				],
				not_found: ["Missing XYZ"],
				duplicate_inputs: ["Alpha Dup"],
			}),
		);
		await page.route("**/api/manga-lists/list-1/items", async (route) => {
			const body = route.request().postDataJSON() as { manga_ids: string[] };
			addedIds = body.manga_ids;
			return reply(route, {
				added: addedIds.length,
				skipped_duplicates: 0,
				missing: [],
				revision: 2,
				item_count: addedIds.length,
			});
		});

		await page.goto("/lists", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Top 2026")).toBeVisible();
		await runAxeWcagCheck(page, `/lists (${testInfo.project.name})`, [
			["main"],
		]);

		await page.getByRole("link", { name: "Mở danh sách", exact: true }).click();
		await page
			.getByRole("button", { name: /Thêm truyện/i })
			.first()
			.click();
		await page.getByRole("tab", { name: /Nhập \/ File/i }).click();
		await page.locator("#imp-paste").fill("Alpha\nShadow\nMissing XYZ");
		await page.getByRole("button", { name: "Xem trước đối chiếu" }).click();

		await expect(page.getByText("Đã khớp (1)")).toBeVisible();
		await expect(page.getByText("Mơ hồ — cần bạn chọn (1)")).toBeVisible();
		await expect(page.getByText("Không tìm thấy (1)")).toBeVisible();

		// Ambiguous candidate must NOT be preselected
		const candBtn = page.getByRole("button", { name: "Shadow Beta" });
		await expect(candBtn).toBeVisible();
		await page.getByRole("button", { name: "Xác nhận thêm" }).click();
		await expect.poll(() => addedIds).toEqual(["m1"]);

		// Now pick ambiguous candidate explicitly on second open
		await page
			.getByRole("button", { name: /Thêm truyện/i })
			.first()
			.click();
		await page.getByRole("tab", { name: /Nhập \/ File/i }).click();
		await page.locator("#imp-paste").fill("Shadow");
		await page.getByRole("button", { name: "Xem trước đối chiếu" }).click();
		await page.getByRole("button", { name: "Shadow Beta" }).click();
		await page.getByRole("button", { name: "Xác nhận thêm" }).click();
		await expect.poll(() => addedIds).toEqual(["m1", "m4"]);
	});
});

test.describe("Tierlist Studio acceptance scenarios (WP6 & WP7)", () => {
	test("Scenario 1 & 4: filter preview, exclude cover, stream-safe overlay & PNG, drag/quick rank autosave", async ({
		page,
	}, testInfo) => {
		await setupCommonMocks(page, { streamEnabled: true });

		let boardState = makeBaseBoard();
		const putPayloads: Array<Record<string, unknown>> = [];
		const exportSafeUrls: string[] = [];

		await page.route("**/api/tierlists/manga/*/cover-image*", (route) => {
			exportSafeUrls.push(route.request().url());
			const buf = Buffer.from(TINY_PNG_DATA_URL.split(",")[1], "base64");
			return route.fulfill({
				status: 200,
				headers: { ...CORS_HEADERS, "Content-Type": "image/png" },
				body: buf,
			});
		});

		await page.route("**/api/tierboards/pool-preview", (route) =>
			reply(route, {
				total: 2,
				items: boardState.unranked_pool,
				undated_completed_count: 3,
			}),
		);

		await page.route("**/api/tierboards", async (route) => {
			if (route.request().method() === "POST") {
				const body = route.request().postDataJSON() as {
					title: string;
					excluded_ids: string[];
				};
				const exSet = new Set(body.excluded_ids || []);
				const all = makeBaseBoard().unranked_pool;
				boardState = makeBaseBoard({
					title: body.title,
					unranked_pool: all.filter((i) => !exSet.has(i.manga_id)),
					excluded_pool: all.filter((i) => exSet.has(i.manga_id)),
				});
				return reply(route, boardState, 201);
			}
			return reply(route, []);
		});

		await page.route("**/api/tierboards/tb-1", async (route) => {
			if (route.request().method() === "PUT") {
				const body = route.request().postDataJSON() as Record<string, unknown>;
				putPayloads.push(body);
				boardState = { ...boardState, revision: boardState.revision + 1 };
				return reply(route, boardState);
			}
			return reply(route, boardState);
		});

		await page.goto("/tierlists/new", { waitUntil: "domcontentloaded" });
		await expect(page.getByText(/2 truyện sẽ đưa vào bảng/)).toBeVisible();
		await expect(
			page.getByText(/truyện Completed chưa có ngày hoàn thành/),
		).toBeVisible();

		// Stream-safe cover active on preview
		const sensImg = page.locator('[data-preview-card="m2"] img');
		await expect(sensImg).toHaveAttribute("src", /\/api\/covers\/safe/);

		await assertUxInvariants(page, {
			label: `/tierlists/new (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(page, `/tierlists/new (${testInfo.project.name})`, [
			["main"],
		]);

		// Click m2 to exclude before creating, then create
		await page.locator('[data-preview-card="m2"]').click();
		await expect(page.getByText(/1 truyện sẽ đưa vào bảng/)).toBeVisible();
		await page.getByRole("button", { name: "Tạo bảng xếp hạng" }).click();
		await expect(page).toHaveURL(/\/tierlists\/tb-1$/);

		// Rank m1 into row S (drag on desktop, Quick Rank key "1" on mobile)
		if (testInfo.project.name === "desktop-chrome") {
			const rowS = page.locator('[data-tierboard-row="tier-s"]');
			await rowS.scrollIntoViewIfNeeded();
			const card = page.locator('[data-tierboard-card-view="m1"]').first();
			const cardBox = await card.boundingBox();
			const rowBox = await rowS.boundingBox();
			expect(cardBox).not.toBeNull();
			expect(rowBox).not.toBeNull();
			if (!cardBox || !rowBox) return;

			await page.mouse.move(
				cardBox.x + cardBox.width / 2,
				cardBox.y + cardBox.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(
				rowBox.x + rowBox.width / 2,
				rowBox.y + rowBox.height / 2,
				{ steps: 12 },
			);
			await page.mouse.up();
		} else {
			await page.getByRole("button", { name: "Xếp nhanh" }).click();
			await page.keyboard.press("1");
			await page.keyboard.press("Escape");
		}

		await expect
			.poll(() => putPayloads.length, { timeout: 5000 })
			.toBeGreaterThanOrEqual(1);
		const lastPut = putPayloads[putPayloads.length - 1] as {
			excluded_ids: string[];
			tiers: Array<{ row_id: string; items: Array<{ manga_id: string }> }>;
		};
		expect(lastPut.excluded_ids).toEqual(["m2"]);
		expect(lastPut.tiers[0].items.map((i) => i.manga_id)).toEqual(["m1"]);

		// Export PNG triggers safe=1 cover fetch
		await page.getByRole("button", { name: /Xuất bảng/i }).click();
		await page.getByRole("button", { name: /Xuất ảnh PNG sắc nét/i }).click();
		await expect
			.poll(() => exportSafeUrls.some((u) => u.includes("safe=1")), {
				timeout: 5000,
			})
			.toBe(true);

		await runAxeWcagCheck(page, `/tierlists/tb-1 (${testInfo.project.name})`, [
			["main"],
		]);
	});

	test("Scenario 4b: active drag overlay keeps stream-safe cover URL", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== "desktop-chrome",
			"Pointer drag test runs on desktop",
		);
		await setupCommonMocks(page, { streamEnabled: true });
		const boardState = makeBaseBoard();
		await page.route("**/api/tierboards/tb-1", (route) =>
			reply(route, boardState),
		);

		await page.goto("/tierlists/tb-1", { waitUntil: "domcontentloaded" });
		const m2Card = page.locator('[data-tierboard-card-view="m2"]').first();
		await expect(m2Card.locator("img")).toHaveAttribute(
			"src",
			/\/api\/covers\/safe/,
		);
		const box = await m2Card.boundingBox();
		expect(box).not.toBeNull();
		if (!box) return;

		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width / 2 + 40, box.y - 60, {
			steps: 8,
		});
		const overlayImg = page
			.locator(
				'[data-dnd-overlay="true"] img, [data-tierboard-card-view="m2"] img',
			)
			.last();
		await expect(overlayImg).toHaveAttribute("src", /\/api\/covers\/safe/);
		await page.keyboard.press("Escape");
		await page.mouse.up();
	});

	test("Scenario 2 & 3: duplicate report on import and safe filter sync", async ({
		page,
	}) => {
		await setupCommonMocks(page);

		const m1 = makeBaseBoard().unranked_pool[0];
		const m2 = makeBaseBoard().unranked_pool[1];
		const m3 = { ...m1, manga_id: "m3", title: "Manual Import Work" };
		const m4 = { ...m1, manga_id: "m4", title: "New Filter Match" };

		let boardState = makeBaseBoard({
			tiers: [
				{
					row_id: "tier-s",
					label: "S",
					color_key: "crimson",
					items: [m1],
					item_count: 1,
					average_rating: 9.5,
				},
				{
					row_id: "tier-a",
					label: "A",
					color_key: "amber",
					items: [],
					item_count: 0,
					average_rating: null,
				},
			],
			unranked_pool: [],
			excluded_pool: [m2],
			analytics: {
				total_members: 1,
				ranked_count: 1,
				unranked_count: 0,
				excluded_count: 1,
				completion_pct: 100,
			},
		});

		await page.route("**/api/tierboards/tb-1", (route) =>
			reply(route, boardState),
		);
		await page.route("**/api/manga/**", (route) =>
			reply(route, {
				items: [{ _id: "m3", title: "Manual Import Work" }],
				total: 1,
			}),
		);
		await page.route("**/api/tierboards/tb-1/import-preview", (route) =>
			reply(route, {
				new: [m3],
				already: [{ item: m1, row_id: "tier-s", row_label: "S" }],
				excluded: [m2],
				missing: [],
			}),
		);
		await page.route("**/api/tierboards/tb-1/import", (route) => {
			boardState = {
				...boardState,
				revision: boardState.revision + 1,
				unranked_pool: [m3],
			};
			return reply(route, boardState);
		});
		await page.route("**/api/tierboards/tb-1/sync-preview", (route) =>
			reply(route, {
				to_add: [m4],
				no_longer_matching: [],
				undated_completed_count: 0,
			}),
		);
		await page.route("**/api/tierboards/tb-1/sync", (route) => {
			boardState = {
				...boardState,
				revision: boardState.revision + 1,
				unranked_pool: [m3, m4],
			};
			return reply(route, boardState);
		});

		await page.goto("/tierlists/tb-1", { waitUntil: "domcontentloaded" });
		await expect(page.locator('[data-tierboard-row="tier-s"]')).toContainText(
			"1",
		);

		// Scenario 2: Import duplicate report
		await page.getByRole("button", { name: "Thêm truyện" }).click();
		await page.getByRole("button", { name: /Manual Import Work/i }).click();
		await page.getByRole("button", { name: "Kiểm tra trùng lặp" }).click();
		await expect(page.getByText(/Mới \(1\)/)).toBeVisible();
		await expect(page.getByText(/Đang ở hàng S/)).toBeVisible();
		await expect(page.getByText(/Đang ẩn \(1\)/)).toBeVisible();
		await page.getByRole("button", { name: /Xác nhận \(1 mới\)/ }).click();

		// Scenario 3: Sync adds m4 while keeping m1 in S and m3 in pool
		await page.getByRole("button", { name: "Đồng bộ" }).click();
		await expect(page.getByText("New Filter Match")).toBeVisible();
		await expect(
			page.getByText("Tất cả truyện từ bộ lọc đều vẫn khớp."),
		).toBeVisible();
		await page.getByRole("button", { name: "Áp dụng đồng bộ" }).click();
		await expect(page.getByText("1/3 đã xếp")).toBeVisible();
	});
});
