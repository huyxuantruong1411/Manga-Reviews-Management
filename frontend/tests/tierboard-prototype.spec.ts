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
		const container = document.querySelector(`[data-proto-row-items="${rid}"]`);
		if (!container) return [];
		return Array.from(container.querySelectorAll("[data-proto-card]")).map(
			(el) => el.getAttribute("data-proto-card") || "",
		);
	}, rowId);
}

test.describe("WP0 Tierboard @dnd-kit/react 0.5.4 Prototype", () => {
	test("renders 200/300 cards with zero errors and passes UX invariants", async ({
		page,
	}, testInfo) => {
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await setupProtoMocks(page);

		await page.goto("/tierboard-prototype", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByRole("heading", { name: /Prototype kéo thả Tierlist/i }),
		).toBeVisible();
		await expect(page.locator("[data-proto-card]")).toHaveCount(200);

		await assertUxInvariants(page, {
			label: `/tierboard-prototype 200 (${testInfo.project.name})`,
		});

		await page.getByRole("button", { name: "300", exact: true }).click();
		await expect(page.locator("[data-proto-card]")).toHaveCount(300);
		expect(errors).toEqual([]);
	});

	test("mid-row drag shifts neighbors before mouseup, anti-jitter holds steady, Escape cancels, empty row & label drop work, and multi-select group drag lands contiguously", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name === "mobile-chrome",
			"Desktop mouse DnD assertions",
		);
		await setupProtoMocks(page);
		await page.goto("/tierboard-prototype", { waitUntil: "domcontentloaded" });
		await expect(page.locator("[data-proto-card]")).toHaveCount(200);
		await page.waitForTimeout(250);

		const beforeS = await getRowIds(page, "S");
		expect(beforeS.length).toBe(24);
		const card0Id = beforeS[0];
		const card2Id = beforeS[2];

		// 1. Mid-row drag: drag card 0 right past card 2
		const box0 = await page
			.locator(`[data-proto-card="${card0Id}"]`)
			.boundingBox();
		const box2 = await page
			.locator(`[data-proto-card="${card2Id}"]`)
			.boundingBox();
		expect(box0).not.toBeNull();
		expect(box2).not.toBeNull();
		if (!box0 || !box2) return;

		await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2);
		await page.mouse.down();
		await page.mouse.move(
			box2.x + box2.width * 0.75,
			box2.y + box2.height / 2,
			{
				steps: 14,
			},
		);
		await page.waitForTimeout(260);

		// Verify live reorder / neighbor shift BEFORE mouseup
		const midDragS = await getRowIds(page, "S");
		expect(midDragS.indexOf(card0Id)).toBeGreaterThan(0);

		// Anti-jitter check: hold stationary for 10 frames and verify neighbor x doesn't oscillate
		const xSamples: number[] = [];
		for (let i = 0; i < 10; i += 1) {
			const b = await page
				.locator(`[data-proto-card="${card2Id}"]`)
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

		await expect(page.getByTestId("proto-commits")).toHaveText("Commits: 1");
		const afterS = await getRowIds(page, "S");
		expect(afterS.indexOf(card0Id)).toBeGreaterThan(0);

		// 2. Escape cancel restores snapshot and does NOT increment Commits
		const snapBeforeCancel = await getRowIds(page, "S");
		const firstNow = await page
			.locator(`[data-proto-card="${snapBeforeCancel[0]}"]`)
			.boundingBox();
		const rowCBox = await page.locator('[data-proto-row="C"]').boundingBox();
		expect(firstNow && rowCBox).toBeTruthy();
		if (firstNow && rowCBox) {
			await page.mouse.move(
				firstNow.x + firstNow.width / 2,
				firstNow.y + firstNow.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(
				rowCBox.x + rowCBox.width / 2,
				rowCBox.y + rowCBox.height / 2,
				{ steps: 12 },
			);
			await page.waitForTimeout(180);
			await page.keyboard.press("Escape");
			await page.mouse.up();
			await page.waitForTimeout(200);
		}
		await expect(page.getByTestId("proto-commits")).toHaveText("Commits: 1");
		expect(await getRowIds(page, "S")).toEqual(snapBeforeCancel);
		expect(await getRowIds(page, "C")).toEqual([]);

		// 3. Drop onto empty row C appends cleanly (scroll row B & C into view above sticky pool)
		await page.locator('[data-proto-row="C"]').scrollIntoViewIfNeeded();
		await page.waitForTimeout(150);
		const beforeB = await getRowIds(page, "B");
		const dragToCId = beforeB[0];
		const dragToCBox = await page
			.locator(`[data-proto-card="${dragToCId}"]`)
			.boundingBox();
		const cDropBox = await page.locator('[data-proto-row="C"]').boundingBox();
		expect(dragToCBox && cDropBox).toBeTruthy();
		if (dragToCBox && cDropBox) {
			await page.mouse.move(
				dragToCBox.x + dragToCBox.width / 2,
				dragToCBox.y + dragToCBox.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(
				cDropBox.x + cDropBox.width / 2,
				cDropBox.y + cDropBox.height / 2,
				{ steps: 14 },
			);
			await page.waitForTimeout(200);
			await page.mouse.up();
			await page.waitForTimeout(240);
		}
		await expect(page.getByTestId("proto-commits")).toHaveText("Commits: 2");
		expect(await getRowIds(page, "C")).toEqual([dragToCId]);

		// 4. Multi-select (Click + Ctrl+Click) + drag group into row C lands contiguously
		const currentB = await getRowIds(page, "B");
		const pick1 = currentB[0];
		const pick2 = currentB[2];
		await page.locator(`[data-proto-card="${pick1}"]`).click();
		await page
			.locator(`[data-proto-card="${pick2}"]`)
			.click({ modifiers: ["Control"] });
		await expect(page.locator(`[data-proto-card="${pick1}"]`)).toHaveAttribute(
			"data-selected",
			"true",
		);
		await expect(page.locator(`[data-proto-card="${pick2}"]`)).toHaveAttribute(
			"data-selected",
			"true",
		);

		const pick1Box = await page
			.locator(`[data-proto-card="${pick1}"]`)
			.boundingBox();
		const cDropBox2 = await page.locator('[data-proto-row="C"]').boundingBox();
		if (pick1Box && cDropBox2) {
			await page.mouse.move(
				pick1Box.x + pick1Box.width / 2,
				pick1Box.y + pick1Box.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(
				cDropBox2.x + cDropBox2.width * 0.65,
				cDropBox2.y + cDropBox2.height / 2,
				{ steps: 14 },
			);
			await page.waitForTimeout(200);
			await page.mouse.up();
			await page.waitForTimeout(240);
		}
		const finalC = await getRowIds(page, "C");
		expect(finalC).toContain(pick1);
		expect(finalC).toContain(pick2);
		expect(finalC.indexOf(pick2) - finalC.indexOf(pick1)).toBe(1);
		await expect(page.getByTestId("proto-commits")).toHaveText("Commits: 3");
	});
});
