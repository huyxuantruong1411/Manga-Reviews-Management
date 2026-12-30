import { expect, type Page, type Route, test } from "@playwright/test";
import { TINY_PNG_DATA_URL } from "./fixtures/semantic/mockData";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

interface MockItem {
	manga_id: string;
	title: string;
	cover_url: string;
	default_cover_url: string;
	personal_rating: number;
	read_status: string;
	year: string;
	content_rating: string;
	tag_ids: string[];
	creator_role: "author" | "artist" | "both";
	is_newly_discovered: boolean;
}

const ITEMS: MockItem[] = [
	{
		manga_id: "m1",
		title: "Alpha Work",
		cover_url: TINY_PNG_DATA_URL,
		default_cover_url: TINY_PNG_DATA_URL,
		personal_rating: 9.5,
		read_status: "completed",
		year: "2020",
		content_rating: "safe",
		tag_ids: [],
		creator_role: "both",
		is_newly_discovered: false,
	},
	{
		manga_id: "m2",
		title: "Beta Work",
		cover_url: TINY_PNG_DATA_URL,
		default_cover_url: TINY_PNG_DATA_URL,
		personal_rating: 9.0,
		read_status: "completed",
		year: "2021",
		content_rating: "safe",
		tag_ids: [],
		creator_role: "author",
		is_newly_discovered: false,
	},
	{
		manga_id: "m3",
		title: "Gamma Work",
		cover_url: TINY_PNG_DATA_URL,
		default_cover_url: TINY_PNG_DATA_URL,
		personal_rating: 8.5,
		read_status: "reading",
		year: "2022",
		content_rating: "safe",
		tag_ids: [],
		creator_role: "artist",
		is_newly_discovered: false,
	},
	{
		manga_id: "m4",
		title: "Delta Pool Work",
		cover_url: TINY_PNG_DATA_URL,
		default_cover_url: TINY_PNG_DATA_URL,
		personal_rating: 7.5,
		read_status: "unread",
		year: "2023",
		content_rating: "safe",
		tag_ids: [],
		creator_role: "both",
		is_newly_discovered: false,
	},
];

function createServerState() {
	let revision = 1;
	let sIds = ["m1", "m2", "m3"];
	let aIds: string[] = [];
	let excludedIds: string[] = [];
	const itemMap = new Map(ITEMS.map((i) => [i.manga_id, i]));
	let forceConflictNext = false;
	const putPayloads: Array<Record<string, unknown>> = [];

	const buildDetail = () => {
		const rankedSet = new Set([...sIds, ...aIds]);
		const exSet = new Set(excludedIds);
		const pool = ITEMS.filter(
			(i) => !rankedSet.has(i.manga_id) && !exSet.has(i.manga_id),
		);
		const excluded = ITEMS.filter((i) => exSet.has(i.manga_id));
		return {
			_id: "tl-wp2-1",
			creator_name: "Demo Author",
			creator_name_normalized: "demo author",
			title: "Main Board",
			description: null,
			category_tag: "Tổng hợp",
			is_default: true,
			revision,
			settings: {
				card_aspect: "portrait",
				card_size: "normal",
				show_title: true,
				show_rating: true,
				show_role_badge: false,
				role_filter: "all",
				excluded_manga_ids: [...excludedIds],
			},
			tiers: [
				{
					row_id: "tier-s",
					label: "S",
					color_key: "crimson",
					description: null,
					items: sIds.map((id) => itemMap.get(id)!),
					item_count: sIds.length,
					average_rating: 9.0,
				},
				{
					row_id: "tier-a",
					label: "A",
					color_key: "amber",
					description: null,
					items: aIds.map((id) => itemMap.get(id)!),
					item_count: aIds.length,
					average_rating: null,
				},
			],
			unranked_pool: pool,
			excluded_pool: excluded,
			analytics: {
				total_creator_mangas: ITEMS.length,
				ranked_count: sIds.length + aIds.length,
				unranked_count: pool.length,
				excluded_count: excluded.length,
				completion_pct: Math.round(
					((sIds.length + aIds.length) / ITEMS.length) * 100,
				),
				overall_ranked_avg_rating: 9.0,
			},
			created_at: "2026-01-01T00:00:00Z",
			updated_at: "2026-01-01T00:00:00Z",
		};
	};

	const mount = async (page: Page) => {
		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			async (route) => {
				const req = route.request();
				if (req.method() === "OPTIONS") {
					return route.fulfill({ status: 204, headers: CORS_HEADERS });
				}
				const path = new URL(req.url()).pathname;

				if (path === "/api/semantic/settings") {
					return reply(route, { enabled: false });
				}
				if (
					path === "/api/downloads/tasks" ||
					path === "/api/tags/" ||
					path === "/api/tags"
				) {
					return reply(route, []);
				}
				if (path === "/api/stream-mode") {
					return reply(route, { enabled: false, configured: false });
				}
				if (path === "/api/activity/snapshot") {
					return reply(route, {
						active_jobs: [],
						recent_events: [],
						worker: { alive: false },
					});
				}
				if (path.startsWith("/api/creators/Demo%20Author/tierlists")) {
					return reply(route, [
						{
							_id: "tl-wp2-1",
							creator_name: "Demo Author",
							title: "Main Board",
							category_tag: "Tổng hợp",
							is_default: true,
							revision,
							ranked_count: sIds.length + aIds.length,
							tier_count: 2,
							created_at: "2026-01-01T00:00:00Z",
							updated_at: "2026-01-01T00:00:00Z",
						},
					]);
				}
				if (path === "/api/creators/Demo%20Author") {
					return reply(route, {
						name: "Demo Author",
						creator_id: "c-demo",
						slug: "demo-author",
					});
				}
				if (path === "/api/manga" || path === "/api/manga/") {
					return reply(route, { items: [], total: 0 });
				}
				if (path === "/api/tierlists/tl-wp2-1") {
					if (req.method() === "PUT") {
						const body = req.postDataJSON() as {
							expected_revision?: number;
							tiers?: Array<{
								row_id: string;
								items: Array<{ manga_id: string }>;
							}>;
							settings?: { excluded_manga_ids?: string[] };
						};
						putPayloads.push(body);
						if (forceConflictNext) {
							forceConflictNext = false;
							revision += 1;
							return reply(route, { detail: "Revision conflict" }, 409);
						}
						const sRow = body.tiers?.find((t) => t.row_id === "tier-s");
						const aRow = body.tiers?.find((t) => t.row_id === "tier-a");
						sIds = sRow ? sRow.items.map((i) => i.manga_id) : sIds;
						aIds = aRow ? aRow.items.map((i) => i.manga_id) : aIds;
						excludedIds = body.settings?.excluded_manga_ids ?? excludedIds;
						revision += 1;
						return reply(route, buildDetail());
					}
					return reply(route, buildDetail());
				}
				if (path === "/api/tierlists/tl-wp2-1/auto-seed") {
					sIds = ["m1", "m2"];
					aIds = ["m3", "m4"];
					revision += 1;
					return reply(route, buildDetail());
				}
				return reply(route, {});
			},
		);
	};

	return {
		mount,
		putPayloads,
		triggerNextConflict: () => {
			forceConflictNext = true;
		},
		getS: () => [...sIds],
	};
}

async function getRowIds(page: Page, rowId: string): Promise<string[]> {
	return page.evaluate((rid) => {
		const container = document.querySelector(
			`[data-tierboard-row-items="${rid}"]`,
		);
		if (!container) return [];
		return Array.from(
			container.querySelectorAll("[data-tierboard-card-id]"),
		).map((el) => el.getAttribute("data-tierboard-card-id") || "");
	}, rowId);
}

test.describe("WP2 CreatorTierlistWorkspace with TierBoard Engine & Autosave", () => {
	test("opens existing creator tierlist, drags m1 past m3, autosaves, persists across reload, and handles 409 conflict", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name === "mobile-chrome",
			"Desktop mouse drag & reload verification",
		);
		const srv = createServerState();
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ singleKeyShortcuts: true }),
			);
		});
		await srv.mount(page);

		await page.goto("/author/Demo%20Author?tab=tierlist", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.locator('[data-tierboard-card-id="m1"]')).toBeVisible();
		await page.evaluate(() => {
			document
				.querySelector('[data-tierboard-row="tier-s"]')
				?.scrollIntoView({ block: "center" });
		});
		await page.waitForTimeout(200);
		expect(await getRowIds(page, "tier-s")).toEqual(["m1", "m2", "m3"]);

		// Drag m1 past m3 so m3 shifts before mouseup
		const box1 = await page
			.locator('[data-tierboard-card-id="m1"]')
			.boundingBox();
		const box3 = await page
			.locator('[data-tierboard-card-id="m3"]')
			.boundingBox();
		expect(box1 && box3).toBeTruthy();
		if (box1 && box3) {
			await page.mouse.move(box1.x + box1.width / 2, box1.y + box1.height / 2);
			await page.mouse.down();
			await page.mouse.move(
				box3.x + box3.width * 0.8,
				box3.y + box3.height / 2,
				{ steps: 14 },
			);
			await page.waitForTimeout(240);
			const mid = await getRowIds(page, "tier-s");
			expect(mid.indexOf("m1")).toBeGreaterThan(0);
			await page.mouse.up();
		}

		// Wait for autosave PUT request to fire after debounce and settle
		await expect
			.poll(() => srv.putPayloads.length, { timeout: 5000 })
			.toBeGreaterThanOrEqual(1);
		await expect(page.getByTestId("tierlist-save-status")).toContainText(
			/Đã lưu/,
			{ timeout: 5000 },
		);
		const savedOrder = srv.getS();
		expect(savedOrder.indexOf("m1")).toBeGreaterThan(0);

		// Reload and confirm persisted order
		await page.reload({ waitUntil: "domcontentloaded" });
		await expect(page.locator('[data-tierboard-card-id="m1"]')).toBeVisible();
		expect(await getRowIds(page, "tier-s")).toEqual(savedOrder);

		// Trigger 409 conflict on next save via keyboard move
		srv.triggerNextConflict();
		await page.locator('[data-tierboard-card-id="m1"]').click();
		await page.keyboard.press("2");
		await expect(
			page.getByRole("alertdialog").getByText("Xung đột phiên bản (409)"),
		).toBeVisible({ timeout: 5000 });
		await page.getByRole("button", { name: "Ghi đè bằng bản của tôi" }).click();
		await expect(page.getByTestId("tierlist-save-status")).toContainText(
			/Đã lưu/,
			{ timeout: 5000 },
		);
	});

	test("passes UX invariants and WCAG AA on creator tierlist workspace", async ({
		page,
	}, testInfo) => {
		const srv = createServerState();
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ singleKeyShortcuts: true }),
			);
		});
		await srv.mount(page);

		await page.goto("/author/Demo%20Author?tab=tierlist", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.locator('[data-tierboard-card-id="m1"]')).toBeVisible();
		await page.waitForTimeout(200);

		await assertUxInvariants(page, {
			label: `Creator Tierlist WP2 (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(
			page,
			`Creator Tierlist WP2 (${testInfo.project.name})`,
			[["[data-tierboard-row]"]],
		);
	});
});
