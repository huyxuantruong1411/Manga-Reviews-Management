import { expect, type Page, type Route, test } from "@playwright/test";
import { runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

async function setupMocks(page: Page) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;
			if (path === "/api/manga" || path === "/api/manga/") {
				return reply(route, {
					items: [
						{
							_id: "m-theme-1",
							id: "m-theme-1",
							title: "Vagabond",
							author: "Takehiko Inoue",
							artist: "Takehiko Inoue",
							read_status: "reading",
							personal_rating: 9.5,
							tag_ids: [],
							links: [],
							year: "1998",
							cover_url: null,
						},
					],
					total: 1,
				});
			}
			if (path === "/api/manga/m-theme-1") {
				return reply(route, {
					_id: "m-theme-1",
					id: "m-theme-1",
					title: "Vagabond",
					alt_titles: [],
					author: "Takehiko Inoue",
					artist: "Takehiko Inoue",
					description: "A samurai story.",
					read_status: "reading",
					status: "hiatus",
					year: "1998",
					tag_ids: [],
					links: [],
					chapters_count: 0,
				});
			}
			if (
				path === "/api/manga/m-theme-1/reviews" ||
				path === "/api/manga/m-theme-1/history" ||
				path === "/api/tags" ||
				path === "/api/tags/" ||
				path === "/api/downloads/tasks"
			) {
				return reply(route, []);
			}
			if (path === "/api/manga/m-theme-1/chapters") {
				return reply(route, { chapters: [] });
			}
			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: false });
			}
			if (path === "/api/settings") {
				return reply(route, { base_path: "D:/Manga" });
			}
			if (path === "/api/settings/stream-mode") {
				return reply(route, { enabled: false, hide_rating: false });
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

test.describe("Phase 2 appearance, 5 palettes & motion (T2.1-T2.7)", () => {
	test("applies appearance.v1 before paint", async ({ page }) => {
		await setupMocks(page);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "paper",
					layout: "mangadex",
					motion: "subtle",
					singleKeyShortcuts: true,
					readerTransition: "fade",
					effects: false,
				}),
			);
		});
		await page.goto("/", { waitUntil: "domcontentloaded" });
		const attrs = await page.evaluate(() => ({
			isDark: document.documentElement.classList.contains("dark"),
			palette: document.documentElement.dataset.palette,
			layout: document.documentElement.dataset.layout,
			motion: document.documentElement.dataset.motion,
			colorScheme: document.documentElement.style.colorScheme,
			themeColor:
				document
					.querySelector('meta[name="theme-color"]')
					?.getAttribute("content") ?? "",
		}));
		expect(attrs).toEqual({
			isDark: true,
			palette: "paper",
			layout: "mangadex",
			motion: "subtle",
			colorScheme: "dark",
			themeColor: "#262624",
		});
	});

	test("migrates legacy theme key and follows OS prefers-color-scheme live", async ({
		page,
	}) => {
		await setupMocks(page);
		await page.emulateMedia({ colorScheme: "dark" });
		await page.addInitScript(() => {
			localStorage.removeItem("appearance.v1");
			localStorage.setItem("theme", "dark");
		});
		await page.goto("/", { waitUntil: "domcontentloaded" });
		const migrated = await page.evaluate(() =>
			JSON.parse(localStorage.getItem("appearance.v1") || "{}"),
		);
		expect(migrated.mode).toBe("system");

		// Live OS prefers-color-scheme change updates DOM immediately
		await page.emulateMedia({ colorScheme: "light" });
		await expect
			.poll(() =>
				page.evaluate(() =>
					document.documentElement.classList.contains("dark"),
				),
			)
			.toBe(false);
	});

	test("syncs appearance changes across tabs via storage event", async ({
		context,
	}) => {
		const pageA = await context.newPage();
		const pageB = await context.newPage();
		await setupMocks(pageA);
		await setupMocks(pageB);
		await pageA.goto("/", { waitUntil: "domcontentloaded" });
		await pageB.goto("/settings", { waitUntil: "domcontentloaded" });

		await pageB.getByLabel("Sakura").check();
		await expect
			.poll(() =>
				pageA.evaluate(() => document.documentElement.dataset.palette),
			)
			.toBe("sakura");
		await pageA.close();
		await pageB.close();
	});

	test("keeps spinners spinning when motion is off", async ({ page }) => {
		await setupMocks(page);
		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await page
			.getByRole("button", { name: "Tắt", exact: true })
			.first()
			.click();

		const result = await page.evaluate(() => {
			const spinner = document.createElement("div");
			spinner.className = "animate-spin";
			document.body.appendChild(spinner);
			const cs = getComputedStyle(spinner);
			const info = {
				motion: document.documentElement.dataset.motion,
				duration: cs.animationDuration,
				iterations: cs.animationIterationCount,
			};
			spinner.remove();
			return info;
		});
		expect(result.motion).toBe("off");
		expect(result.duration).toBe("1.5s");
		expect(result.iterations).toBe("infinite");
	});

	test("Shift+T theme picker only changes palette on click/Enter, never on hover", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ singleKeyShortcuts: true }),
			);
		});
		await setupMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("editorial");

		// Open theme picker with Shift+T
		await page.keyboard.press("Shift+T");
		const dialog = page.getByRole("dialog", { name: /Tìm kiếm & Lệnh nhanh/i });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("Sakura")).toBeVisible();

		// Hovering Sakura or moving with ArrowDown must NOT auto-select or auto-preview
		const sakuraOption = dialog.getByRole("option", { name: /Sakura/i });
		await sakuraOption.hover();
		await page.keyboard.press("ArrowDown");
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("editorial");
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("editorial");

		// Re-open with Shift+T and commit Sakura with explicit click
		await page.keyboard.press("Shift+T");
		await expect(dialog).toBeVisible();
		await dialog.getByRole("option", { name: /Sakura/i }).click();
		await expect(dialog).toBeHidden();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("sakura");
	});

	test("opens theme picker from ThemeToggle and GlobalSettingsDialog UI controls", async ({
		page,
	}) => {
		await setupMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();

		// 1. ThemeToggle dropdown has a clickable entry point for the quick theme picker
		await page.getByRole("button", { name: "Đổi giao diện" }).click();
		await page
			.getByRole("menuitem", { name: /Bộ chọn giao diện nhanh/i })
			.click();
		const pickerDialog = page.getByRole("dialog", {
			name: /Tìm kiếm & Lệnh nhanh/i,
		});
		await expect(pickerDialog).toBeVisible();
		// Hovering Paper does not auto-select it
		const paperOption = pickerDialog.getByRole("option", { name: /Paper/i });
		await paperOption.hover();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("editorial");
		// Clicking Paper commits it
		await paperOption.click();
		await expect(pickerDialog).toBeHidden();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("paper");

		// 2. GlobalSettingsDialog exposes compact click-to-select palette buttons + quick picker button
		await page.getByRole("button", { name: "Cài đặt nhanh" }).click();
		const settingsDialog = page.getByRole("dialog", {
			name: /Cài đặt nhanh hệ thống/i,
		});
		await expect(settingsDialog).toBeVisible();
		await settingsDialog
			.getByRole("group", { name: "Bộ màu giao diện" })
			.getByRole("button", { name: "Sakura" })
			.click();
		await expect
			.poll(() => page.evaluate(() => document.documentElement.dataset.palette))
			.toBe("sakura");

		// Quick picker button inside GlobalSettingsDialog opens Theme Picker
		await settingsDialog
			.getByRole("button", { name: /Mở bộ chọn nhanh/i })
			.click();
		await expect(pickerDialog).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(pickerDialog).toBeHidden();
	});

	test("passes WCAG AA contrast sweep across all 5 palettes in light and dark modes", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== "desktop-chrome",
			"Contrast sweep runs once on desktop viewport",
		);
		await setupMocks(page);
		await page.goto("/manga/m-theme-1", { waitUntil: "domcontentloaded" });
		await expect(page.getByRole("heading", { name: "Vagabond" })).toBeVisible();

		const palettes = [
			"editorial",
			"paper",
			"sakura",
			"screentone",
			"contrast",
		] as const;
		const modes = ["light", "dark"] as const;

		for (const palette of palettes) {
			for (const mode of modes) {
				await page.evaluate(
					({ p, m }) => {
						const root = document.documentElement;
						root.classList.add("theme-switching");
						root.dataset.palette = p;
						root.classList.toggle("dark", m === "dark");
						root.style.colorScheme = m;
					},
					{ p: palette, m: mode },
				);
				await page.waitForTimeout(100);
				await runAxeWcagCheck(page, `${palette}-${mode}`, [["main"]]);
				await page.evaluate(() => {
					document.documentElement.classList.remove("theme-switching");
				});
			}
		}
	});

	test("commits theme DOM changes synchronously inside startViewTransition across mode/palette/layout and honors subtle vs off", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== "desktop-chrome",
			"View transition spy test runs once on desktop",
		);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "classic",
					motion: "full",
					singleKeyShortcuts: false,
					readerTransition: "slide",
					effects: false,
				}),
			);
			const records: Array<{
				before: { dark: boolean; palette?: string; layout?: string };
				after: { dark: boolean; palette?: string; layout?: string };
			}> = [];
			(window as unknown as { __vtRecords: typeof records }).__vtRecords =
				records;
			const snap = () => ({
				dark: document.documentElement.classList.contains("dark"),
				palette: document.documentElement.dataset.palette,
				layout: document.documentElement.dataset.layout,
			});
			(
				document as unknown as {
					startViewTransition: (cb: () => void) => {
						ready: Promise<void>;
						finished: Promise<void>;
					};
				}
			).startViewTransition = (cb: () => void) => {
				const before = snap();
				cb();
				const after = snap();
				records.push({ before, after });
				return {
					ready: Promise.resolve(),
					finished: Promise.resolve(),
				};
			};
		});

		await setupMocks(page);
		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Chế độ hiển thị").first()).toBeVisible();

		// 1. Mode change in "full" -> dark=true -> false synchronously inside callback
		await page.getByRole("button", { name: "Sáng", exact: true }).click();
		// 2. Palette change in "full" -> editorial -> paper synchronously
		await page.getByLabel(/Paper/i).click();
		// 3. Layout change in "full" -> classic -> mangadex synchronously
		await page.getByLabel(/MangaDex Banner/i).click();

		// 4. Switch to "subtle" and verify View Transition STILL fires
		await page.getByRole("button", { name: "Nhẹ", exact: true }).click();
		await page.getByRole("button", { name: "Tối", exact: true }).click();

		// 5. Switch to "off" and verify View Transition is skipped completely
		await page
			.getByRole("button", { name: "Tắt", exact: true })
			.first()
			.click();
		await page.locator("#palette-editorial").click();

		const records = await page.evaluate(
			() =>
				(
					window as unknown as {
						__vtRecords: Array<{
							before: { dark: boolean; palette?: string; layout?: string };
							after: { dark: boolean; palette?: string; layout?: string };
						}>;
					}
				).__vtRecords,
		);
		expect(records).toHaveLength(4);
		expect(records[0].before.dark).toBe(true);
		expect(records[0].after.dark).toBe(false);
		expect(records[1].before.palette).toBe("editorial");
		expect(records[1].after.palette).toBe("paper");
		expect(records[2].before.layout).toBe("classic");
		expect(records[2].after.layout).toBe("mangadex");
		expect(records[3].before.dark).toBe(false);
		expect(records[3].after.dark).toBe(true);
		await expect(page.locator("html")).toHaveAttribute(
			"data-palette",
			"editorial",
		);
	});

	test("sliding tab and view-mode indicators pass WCAG AA immediately after click in Dark and Light", async ({
		page,
	}) => {
		await setupMocks(page);
		await page.addInitScript(() => {
			localStorage.setItem("library_view_mode", "grid");
		});
		await page.goto("/", { waitUntil: "domcontentloaded" });

		for (const theme of ["dark", "light"] as const) {
			await page.evaluate((t) => {
				const root = document.documentElement;
				root.classList.add("theme-switching");
				root.dataset.palette = "editorial";
				root.dataset.motion = "full";
				root.classList.toggle("dark", t === "dark");
				root.style.colorScheme = t;
				root.classList.remove("theme-switching");
			}, theme);

			await page.getByRole("button", { name: "Hiển thị dạng bảng" }).click();
			await runAxeWcagCheck(page, `Library view switcher -> List (${theme})`, [
				['[aria-label="Chế độ hiển thị thư viện"]'],
			]);
			await page.getByRole("button", { name: "Hiển thị thẻ chi tiết" }).click();
			await runAxeWcagCheck(page, `Library view switcher -> Card (${theme})`, [
				['[aria-label="Chế độ hiển thị thư viện"]'],
			]);
		}

		// SettingsPage Radix tabs underline indicator
		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await page.getByRole("tab", { name: /Hiển thị & Livestream/i }).click();
		await runAxeWcagCheck(page, "SettingsPage tabslist WCAG AA", [
			['[data-slot="tabs-list"]'],
		]);
	});

	test("re-triggers child-record stagger cascade on every library view-mode switch", async ({
		page,
	}) => {
		await setupMocks(page);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "classic",
					motion: "full",
					singleKeyShortcuts: false,
					readerTransition: "slide",
					effects: false,
				}),
			);
			localStorage.setItem("library_view_mode", "grid");
		});
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();

		// Wait for initial load stagger to settle and clear
		await expect
			.poll(() => page.locator(".library-stagger-card").count(), {
				timeout: 2000,
			})
			.toBe(0);

		// Grid -> Table: .library-stagger-row appears then clears
		await page.getByRole("button", { name: "Hiển thị dạng bảng" }).click();
		await expect
			.poll(() => page.locator(".library-stagger-row").count())
			.toBeGreaterThan(0);
		await expect
			.poll(() => page.locator(".library-stagger-row").count(), {
				timeout: 2000,
			})
			.toBe(0);

		// Table -> Detailed Card: .library-stagger-card appears then clears
		await page.getByRole("button", { name: "Hiển thị thẻ chi tiết" }).click();
		await expect
			.poll(() => page.locator(".library-stagger-card").count())
			.toBeGreaterThan(0);
		await expect
			.poll(() => page.locator(".library-stagger-card").count(), {
				timeout: 2000,
			})
			.toBe(0);

		// Detailed Card -> Grid: .library-stagger-card appears then clears
		await page.getByRole("button", { name: "Hiển thị dạng lưới" }).click();
		await expect
			.poll(() => page.locator(".library-stagger-card").count())
			.toBeGreaterThan(0);
		await expect
			.poll(() => page.locator(".library-stagger-card").count(), {
				timeout: 2000,
			})
			.toBe(0);
	});

	test("CommandPalette toggleTheme triggers startViewTransition with synchronous dark flip", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name !== "desktop-chrome",
			"CommandPalette keyboard shortcut spy runs once on desktop",
		);
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "classic",
					motion: "full",
					singleKeyShortcuts: false,
					readerTransition: "slide",
					effects: false,
				}),
			);
			const records: Array<{ beforeDark: boolean; afterDark: boolean }> = [];
			(window as unknown as { __cpVtRecords: typeof records }).__cpVtRecords =
				records;
			(
				document as unknown as {
					startViewTransition: (cb: () => void) => {
						ready: Promise<void>;
						finished: Promise<void>;
					};
				}
			).startViewTransition = (cb: () => void) => {
				const beforeDark = document.documentElement.classList.contains("dark");
				cb();
				const afterDark = document.documentElement.classList.contains("dark");
				records.push({ beforeDark, afterDark });
				return {
					ready: Promise.resolve(),
					finished: Promise.resolve(),
				};
			};
		});
		await setupMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();

		await page.keyboard.press("Control+k");
		const dialog = page.getByRole("dialog", { name: /Tìm kiếm & Lệnh nhanh/i });
		await expect(dialog).toBeVisible();
		await dialog
			.getByRole("option", { name: /Chuyển sang giao diện Sáng/i })
			.click();
		await expect(dialog).toBeHidden();

		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(
							window as unknown as {
								__cpVtRecords: Array<{
									beforeDark: boolean;
									afterDark: boolean;
								}>;
							}
						).__cpVtRecords,
				),
			)
			.toEqual([{ beforeDark: true, afterDark: false }]);
		await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
	});

	test("switches 48-item library smoothly with single-tree table, lazy Radix controls on first click, and rapid switch cancellation", async ({
		page,
	}, testInfo) => {
		const consoleErrors: string[] = [];
		page.on("console", (msg) => {
			if (msg.type() === "error") consoleErrors.push(msg.text());
		});

		const items = Array.from({ length: 48 }, (_, i) => ({
			_id: `m-bulk-${i + 1}`,
			id: `m-bulk-${i + 1}`,
			mangadex_id: `dx-bulk-${i + 1}`,
			title: `Bulk Manga ${i + 1}`,
			author: `Author ${i + 1}`,
			artist: `Author ${i + 1}`,
			read_status: "reading",
			personal_rating: 8.0,
			tag_ids: [],
			links: [],
			year: "2024",
			status: "ongoing",
			cover_url: null,
		}));

		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			async (route) => {
				const req = route.request();
				if (req.method() === "OPTIONS") {
					return route.fulfill({ status: 204, headers: CORS_HEADERS });
				}
				const path = new URL(req.url()).pathname;
				if (path === "/api/manga" || path === "/api/manga/") {
					return reply(route, { items, total: items.length });
				}
				if (path === "/api/tags" || path === "/api/tags/") {
					return reply(route, []);
				}
				if (path === "/api/semantic/settings") {
					return reply(route, { enabled: false });
				}
				if (path === "/api/settings/stream-mode") {
					return reply(route, { enabled: false, hide_rating: false });
				}
				if (path === "/api/downloads/tasks") {
					return reply(route, []);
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

		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({
					mode: "dark",
					palette: "editorial",
					layout: "classic",
					motion: "full",
					singleKeyShortcuts: false,
					readerTransition: "slide",
					effects: false,
				}),
			);
			localStorage.setItem("library_view_mode", "grid");
		});

		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByTestId("manga-grid-card")).toHaveCount(48);

		// Switch Grid -> Table: button updates immediately, single responsive tree mounts
		const listBtn = page.getByRole("button", { name: "Hiển thị dạng bảng" });
		await listBtn.click();
		await expect(listBtn).toHaveAttribute("aria-pressed", "true");

		if (testInfo.project.name === "desktop-chrome") {
			await expect(page.getByTestId("manga-list-table")).toBeVisible();
			await expect(page.getByTestId("manga-list-row")).toHaveCount(48);
			await expect(page.getByTestId("manga-list-row-mobile")).toHaveCount(0);
		} else {
			await expect(page.getByTestId("manga-list-row-mobile")).toHaveCount(48);
			await expect(page.getByTestId("manga-list-row")).toHaveCount(0);
		}

		// Verify lazy-activated ReadStatusQuickSelect & RatingPicker open on FIRST click
		const firstRecord =
			testInfo.project.name === "desktop-chrome"
				? page.getByTestId("manga-list-row").first()
				: page.getByTestId("manga-list-row-mobile").first();

		await firstRecord.getByTestId("status-select").click();
		await expect(page.getByRole("listbox")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("listbox")).toBeHidden();

		const ratingTestId =
			testInfo.project.name === "desktop-chrome"
				? "library-rating-m-bulk-1"
				: "library-rating-mobile-m-bulk-1";
		await firstRecord.getByTestId(ratingTestId).click();
		await expect(page.getByTestId("rating-picker-popover")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("rating-picker-popover")).toBeHidden();

		// Rapid consecutive switches: Table -> Grid -> Detailed Card settles cleanly on Card
		await page.getByRole("button", { name: "Hiển thị dạng lưới" }).click();
		await page.getByRole("button", { name: "Hiển thị thẻ chi tiết" }).click();
		await expect(page.getByTestId("manga-detailed-card")).toHaveCount(48);
		await expect(
			page.getByRole("button", { name: "Hiển thị thẻ chi tiết" }),
		).toHaveAttribute("aria-pressed", "true");
		expect(consoleErrors).toEqual([]);
	});
});
