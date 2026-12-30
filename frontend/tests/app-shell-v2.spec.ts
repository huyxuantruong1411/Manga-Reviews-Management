import { expect, type Page, type Route, test } from "@playwright/test";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

async function setupShellMocks(page: Page) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/downloads/base-path") {
				if (req.method() === "PUT") {
					const body = req.postDataJSON() as { base_path?: string };
					return reply(route, { base_path: body.base_path ?? "D:\\Manga" });
				}
				return reply(route, { base_path: "D:\\Downloads\\Manga" });
			}
			if (path === "/api/downloads/tasks") {
				return reply(route, []);
			}
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, [
					{
						_id: "t1",
						name: { en: "Action", vi: "Hành động" },
						group: "genre",
					},
				]);
			}
			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: true });
			}
			if (path === "/api/activity/snapshot") {
				return reply(route, {
					active_jobs: [],
					recent_events: [],
					worker: { alive: false },
				});
			}
			if (path === "/api/manga") {
				const search = (url.searchParams.get("search") || "").toLowerCase();
				if (search.includes("berserk") || search.includes("kenpuu")) {
					return reply(route, {
						items: [
							{
								id: "m-berserk",
								_id: "m-berserk",
								title: "Berserk",
								author: "Kentaro Miura",
								read_status: "reading",
							},
						],
						total: 1,
						page: 1,
						limit: 6,
					});
				}
				return reply(route, { items: [], total: 0, page: 1, limit: 20 });
			}
			if (path === "/api/manga/m-berserk") {
				return reply(route, {
					id: "m-berserk",
					_id: "m-berserk",
					title: "Berserk",
					alt_titles: [],
					author: "Kentaro Miura",
					artist: "Kentaro Miura",
					authors: ["Kentaro Miura"],
					artists: ["Kentaro Miura"],
					tags: ["Action"],
					tag_ids: [],
					links: [],
					read_status: "reading",
					publish_status: "ongoing",
					chapters_count: 0,
				});
			}
			if (
				path === "/api/manga/m-berserk/reviews" ||
				path === "/api/manga/m-berserk/history"
			) {
				return reply(route, []);
			}
			if (path === "/api/manga/m-berserk/chapters") {
				return reply(route, { chapters: [] });
			}
			return reply(route, {});
		},
	);
}

test.describe("App Shell v2, Command Palette, Settings & Design System", () => {
	test("renders grouped sidebar, dynamic breadcrumbs, Command Palette (Ctrl+K), and quick settings modal", async ({
		page,
	}, testInfo) => {
		await setupShellMocks(page);
		await page.goto("/settings", { waitUntil: "domcontentloaded" });

		await expect(
			page.getByRole("heading", { name: "Cài Đặt Hệ Thống" }),
		).toBeVisible();

		// Guard against circular CSS font-family bug / broken webfont loading
		const fontAudit = await page.evaluate(async () => {
			await document.fonts.ready;
			const bodyStyle = getComputedStyle(document.body);
			const h1 = document.querySelector("h1");
			const h1Style = h1 ? getComputedStyle(h1) : null;
			const loadedFamilies = Array.from(document.fonts)
				.filter((f) => f.status === "loaded")
				.map((f) => f.family.replace(/^["']|["']$/g, ""));
			return {
				bodyFont: bodyStyle.fontFamily,
				bodySize: Number.parseFloat(bodyStyle.fontSize),
				h1Font: h1Style?.fontFamily ?? "",
				loadedFamilies: Array.from(new Set(loadedFamilies)),
			};
		});
		expect(fontAudit.bodyFont).toContain("Be Vietnam Pro");
		expect(fontAudit.bodyFont).not.toContain("var(");
		expect(fontAudit.h1Font).toContain("Plus Jakarta Sans Variable");
		expect(fontAudit.bodySize).toBeGreaterThanOrEqual(15);
		expect(fontAudit.loadedFamilies).toContain("Be Vietnam Pro");
		expect(fontAudit.loadedFamilies).toContain("Plus Jakarta Sans Variable");

		// Dynamic header must NOT show static "Dashboard"
		await expect(page.locator("header")).not.toContainText("Dashboard");
		await expect(page.locator("header")).toContainText("Cài Đặt");

		// Grouped sidebar navigation visible on desktop
		if (testInfo.project.name === "desktop-chrome") {
			const nav = page.locator("nav[aria-label='Điều hướng chính']");
			await expect(nav).toContainText("Thư viện");
			await expect(nav).toContainText("Đọc & Ngôn ngữ");
			await expect(nav).toContainText("Dữ liệu & Đồng bộ");
			await expect(nav).toContainText("Phân tích");
			await expect(nav).toContainText("Hệ thống");
			await expect(
				nav.getByRole("link", { name: "Phòng đặc trưng" }),
			).toBeVisible();
		}

		// Open Command Palette via header button and search live manga
		await page
			.getByRole("button", { name: "Tìm kiếm và lệnh nhanh (Ctrl+K)" })
			.click();
		const cmdInput = page.getByPlaceholder(/Tìm manga, chuyển trang/i);
		await expect(cmdInput).toBeVisible();
		await cmdInput.fill("Berserk");
		await expect(page.getByText("Berserk", { exact: true })).toBeVisible({
			timeout: 5000,
		});
		await page.keyboard.press("Escape");

		// Open Quick Global Settings dialog & verify Semantic toggle + link
		await page.getByRole("button", { name: "Cài đặt nhanh" }).click();
		await expect(page.locator("#global-semantic-toggle")).toBeChecked();
		await expect(
			page.getByRole("link", { name: /Mở Cài đặt chi tiết Phòng đặc trưng/ }),
		).toBeVisible();
		await page.keyboard.press("Escape");

		// UX geometry + WCAG AA on /settings (light & dark)
		await assertUxInvariants(page, {
			label: `/settings (${testInfo.project.name})`,
		});
		await runAxeWcagCheck(page, `/settings (${testInfo.project.name})`, [
			["main"],
		]);
	});

	test("passes UX invariants and WCAG AA on /design-system and 404 page in light and dark themes", async ({
		page,
	}, testInfo) => {
		await setupShellMocks(page);

		for (const routePath of ["/design-system", "/route-khong-ton-tai-404"]) {
			await page.goto(routePath, { waitUntil: "domcontentloaded" });
			await page.waitForTimeout(200);

			await assertUxInvariants(page, {
				label: `${routePath} light (${testInfo.project.name})`,
			});
			await runAxeWcagCheck(
				page,
				`${routePath} light (${testInfo.project.name})`,
				[["main"]],
			);

			// Toggle to dark mode via menu & re-audit
			await page.getByRole("button", { name: "Đổi giao diện" }).click();
			await page.getByRole("menuitemradio", { name: "Tối" }).click();
			await page.waitForTimeout(150);
			await assertUxInvariants(page, {
				label: `${routePath} dark (${testInfo.project.name})`,
			});
			await runAxeWcagCheck(
				page,
				`${routePath} dark (${testInfo.project.name})`,
				[["main"]],
			);

			// Toggle back to light for next route
			await page.getByRole("button", { name: "Đổi giao diện" }).click();
			await page.getByRole("menuitemradio", { name: "Sáng" }).click();
		}
	});

	test("redirects /manga/:id/:tab to ?tab= preserving query params and syncs breadcrumb (T0.3)", async ({
		page,
	}) => {
		let detailRequests = 0;
		await setupShellMocks(page);
		await page.route("**/api/manga/m-berserk", async (route) => {
			if (new URL(route.request().url()).pathname === "/api/manga/m-berserk") {
				detailRequests += 1;
			}
			await route.fallback();
		});

		await page.goto("/manga/m-berserk/reviews?foo=bar", {
			waitUntil: "domcontentloaded",
		});
		await expect(page).toHaveURL(/\/manga\/m-berserk\?foo=bar&tab=reviews$/);
		await expect(page.locator("header")).toContainText("Đánh giá");
		await expect(
			page.getByRole("button", { name: "Viết bài Review mới" }),
		).toBeVisible();
		const initialDetailRequests = detailRequests;

		// Redirect /details to canonical URL without ?tab=
		await page.goto("/manga/m-berserk/details", {
			waitUntil: "domcontentloaded",
		});
		await expect(page).toHaveURL(/\/manga\/m-berserk$/);
		await expect(page.locator("header")).not.toContainText("Tổng quan");
		const chaptersBtn = page.getByRole("tab", { name: /Chapters/i }).first();
		await expect(chaptersBtn).toBeVisible();
		await page.waitForTimeout(150);

		// Switch to Chapters — must not re-fetch manga detail
		const beforeSwitch = detailRequests;
		await chaptersBtn.click();
		await expect(page).toHaveURL(/\/manga\/m-berserk\?tab=chapters$/);
		await expect(page.locator("header")).toContainText("Chương");
		await page.waitForTimeout(150);
		expect(initialDetailRequests).toBeGreaterThanOrEqual(1);
		expect(detailRequests).toBe(beforeSwitch);
	});

	test("shows alt-title server results and matches unaccented Vietnamese commands (T0.5)", async ({
		page,
	}) => {
		await setupShellMocks(page);
		await page.goto("/settings", { waitUntil: "domcontentloaded" });

		await page
			.getByRole("button", { name: "Tìm kiếm và lệnh nhanh (Ctrl+K)" })
			.click();
		const cmdInput = page.getByPlaceholder(/Tìm manga, chuyển trang/i);
		await expect(cmdInput).toBeVisible();

		// Alt-title search returned by server must NOT be filtered out by cmdk
		await cmdInput.fill("Kenpuu");
		await expect(
			page.getByRole("dialog").getByText("Berserk", { exact: true }),
		).toBeVisible({ timeout: 5000 });

		// Unaccented Vietnamese navigation search
		await cmdInput.fill("thu vien");
		await expect(
			page.getByRole("dialog").getByText("Thư viện Manga", { exact: true }),
		).toBeVisible();

		await cmdInput.fill("phong dac trung");
		await expect(
			page.getByRole("dialog").getByText("Phòng đặc trưng", { exact: true }),
		).toBeVisible();
	});

	test("keeps .animate-spin active while suppressing other animations under prefers-reduced-motion (T0.7)", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await setupShellMocks(page);
		await page.goto("/settings", { waitUntil: "domcontentloaded" });

		const metrics = await page.evaluate(() => {
			const spin = document.createElement("div");
			spin.className = "animate-spin";
			const pulse = document.createElement("div");
			pulse.className = "animate-pulse";
			document.body.appendChild(spin);
			document.body.appendChild(pulse);
			const spinStyle = getComputedStyle(spin);
			const pulseStyle = getComputedStyle(pulse);
			const result = {
				spinDuration: spinStyle.animationDuration,
				spinIterations: spinStyle.animationIterationCount,
				pulseDurationSec: Number.parseFloat(pulseStyle.animationDuration),
				pulseIterations: pulseStyle.animationIterationCount,
			};
			spin.remove();
			pulse.remove();
			return result;
		});

		expect(metrics.spinDuration).toBe("1.5s");
		expect(metrics.spinIterations).toBe("infinite");
		expect(metrics.pulseDurationSec).toBeLessThanOrEqual(0.001);
		expect(metrics.pulseIterations).toBe("1");
	});

	test("does not request desktop notification permission on load and enables via Settings switch (T0.8)", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const w = window as unknown as {
				__notifRequestCount: number;
				Notification: unknown;
			};
			w.__notifRequestCount = 0;
			const mockNotification = {
				permission: "default" as NotificationPermission,
				async requestPermission(): Promise<NotificationPermission> {
					w.__notifRequestCount += 1;
					mockNotification.permission = "granted";
					return "granted";
				},
			};
			w.Notification = mockNotification;
		});
		await setupShellMocks(page);
		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByRole("heading", { name: "Cài Đặt Hệ Thống" }),
		).toBeVisible();
		await page.waitForTimeout(300);

		const initialCount = await page.evaluate(
			() =>
				(window as unknown as { __notifRequestCount: number })
					.__notifRequestCount,
		);
		expect(initialCount).toBe(0);

		const toggle = page.locator("#settings-desktop-notifications");
		await expect(toggle).not.toBeChecked();
		await toggle.click();

		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { __notifRequestCount: number })
							.__notifRequestCount,
				),
			)
			.toBe(1);
		await expect(toggle).toBeChecked();
	});
});
