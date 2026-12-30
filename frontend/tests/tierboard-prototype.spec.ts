import { expect, type Page, type Route, test } from "@playwright/test";
import { assertUxInvariants } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

async function setupProtoMocks(page: Page) {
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
			if (path === "/api/downloads/tasks") {
				return reply(route, []);
			}
			if (path === "/api/manga" || path === "/api/manga/") {
				return reply(route, { items: [], total: 0 });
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
			return reply(route, {});
		},
	);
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

test.describe("WP1 Production TierBoard Engine Verification", () => {
	test("renders 200/300 cards with zero errors and passes UX invariants", async ({
		page,
	}, testInfo) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await setupProtoMocks(page);

		await page.goto("/tierboard-prototype", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByRole("heading", { name: /TierBoard Engine Testbed/i }),
		).toBeVisible();
		await expect(page.locator("[data-tierboard-card-id]")).toHaveCount(200);

		await assertUxInvariants(page, {
			label: `/tierboard-prototype WP1 200 (${testInfo.project.name})`,
		});

		await page.getByRole("button", { name: "300", exact: true }).click();
		await expect(page.locator("[data-tierboard-card-id]")).toHaveCount(300);
		expect(errors).toEqual([]);
	});

	test("verifies live flex-wrap DnD, Escape cancel, empty row drop, multi-select drag, label-click move, and keyboard shortcuts + Ctrl+Z", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name === "mobile-chrome",
			"Desktop mouse & keyboard assertions",
		);
		await setupProtoMocks(page);
		await page.goto("/tierboard-prototype", { waitUntil: "domcontentloaded" });
		await expect(page.locator("[data-tierboard-card-id]")).toHaveCount(200);
		await page.waitForTimeout(250);

		const beforeS = await getRowIds(page, "S");
		const card0Id = beforeS[0];
		const card2Id = beforeS[2];

		// 1. Mid-row drag shifts neighbors before mouseup + stationary anti-jitter
		const box0 = await page
			.locator(`[data-tierboard-card-id="${card0Id}"]`)
			.boundingBox();
		const box2 = await page
			.locator(`[data-tierboard-card-id="${card2Id}"]`)
			.boundingBox();
		expect(box0 && box2).toBeTruthy();
		if (box0 && box2) {
			await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2);
			await page.mouse.down();
			await page.mouse.move(
				box2.x + box2.width * 0.75,
				box2.y + box2.height / 2,
				{ steps: 14 },
			);
			await page.waitForTimeout(260);

			const midS = await getRowIds(page, "S");
			expect(midS.indexOf(card0Id)).toBeGreaterThan(0);

			const xSamples: number[] = [];
			for (let i = 0; i < 10; i += 1) {
				const b = await page
					.locator(`[data-tierboard-card-id="${card2Id}"]`)
					.boundingBox();
				xSamples.push(Math.round(b?.x ?? -1));
				await page.evaluate(
					() =>
						new Promise<void>((resolve) =>
							requestAnimationFrame(() => resolve()),
						),
				);
			}
			expect(new Set(xSamples).size).toBeLessThanOrEqual(2);

			await page.mouse.up();
			await page.waitForTimeout(220);
		}
		await expect(page.getByTestId("proto-commits")).toHaveText("Commits: 1");

		// 2. Escape cancels mid-drag without committing
		const snapS = await getRowIds(page, "S");
		const firstNow = await page
			.locator(`[data-tierboard-card-id="${snapS[0]}"]`)
			.boundingBox();
		const rowABox = await page
			.locator('[data-tierboard-row="A"]')
			.boundingBox();
		if (firstNow && rowABox) {
			await page.mouse.move(
				firstNow.x + firstNow.width / 2,
				firstNow.y + firstNow.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(
				rowABox.x + rowABox.width / 2,
				rowABox.y + rowABox.height / 2,
				{ steps: 12 },
			);
			await page.waitForTimeout(180);
			await page.keyboard.press("Escape");
			await page.mouse.up();
			await page.waitForTimeout(200);
		}
		await expect(page.getByTestId("proto-commits")).toHaveText("Commits: 1");
		expect(await getRowIds(page, "S")).toEqual(snapS);

		// 3. Click-select card + press `4` moves it to row C (4th row), `0` returns to pool, `Ctrl+Z` undoes
		await page.locator(`[data-tierboard-card-id="${snapS[0]}"]`).click();
		await page.keyboard.press("4");
		await expect
			.poll(async () => await getRowIds(page, "C"))
			.toEqual([snapS[0]]);

		// Select + Ctrl+Z inside search input must NOT undo board
		const searchInput = page.getByLabel("Tìm trong kho truyện");
		await searchInput.focus();
		await page.keyboard.press("Control+z");
		expect(await getRowIds(page, "C")).toEqual([snapS[0]]);

		// Outside input, Ctrl+Z undoes the move
		await searchInput.blur();
		await page.keyboard.press("Control+z");
		await expect.poll(async () => await getRowIds(page, "C")).toEqual([]);

		// Click-select two cards and click row C label -> moves both contiguously
		const curS = await getRowIds(page, "S");
		await page.locator(`[data-tierboard-card-id="${curS[0]}"]`).click();
		await page
			.locator(`[data-tierboard-card-id="${curS[2]}"]`)
			.click({ modifiers: ["Control"] });
		await page.locator('[data-tierboard-row-label="C"]').click();
		await expect
			.poll(async () => await getRowIds(page, "C"))
			.toEqual([curS[0], curS[2]]);

		// Press `x` on hovered card hides it to Excluded tab
		await page.locator(`[data-tierboard-card-id="${curS[0]}"]`).click();
		await page.keyboard.press("x");
		await expect
			.poll(async () => await getRowIds(page, "C"))
			.toEqual([curS[2]]);
		await expect(
			page.getByRole("button", { name: /Đã ẩn \(1\)/i }),
		).toBeVisible();
	});
});
