import { expect, type Page, type Route, test } from "@playwright/test";
import {
	CAPABILITIES_MOCK,
	TINY_PNG_DATA_URL,
} from "./fixtures/semantic/mockData";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

interface HitlCall {
	url: string;
	body: Record<string, unknown> | null;
}

async function setupHitlMocks(page: Page, calls: HitlCall[]) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: true });
			}
			if (path === "/api/semantic/capabilities") {
				return reply(route, CAPABILITIES_MOCK);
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
			if (path === "/api/semantic/qa/summary") {
				return reply(route, {
					tier_counts: { T2_HITL: 1 },
					publish_counts: { held: 1 },
					hitl: {
						open: 1,
						resolved: 0,
						rejected: 0,
						max_open: 50,
						queue_overflow: false,
						queue_overflow_count: 0,
					},
					drift: {
						max_psi: 0.05,
						publish_locked: false,
						lock_reason: null,
					},
					operational_metrics: {
						held_backlog: { open: 1, limit: 50, ratio: 0.02 },
						contradiction_rate: 0,
						calibration_coverage: 1,
						human_agreement_rate: 1,
					},
				});
			}
			if (path === "/api/semantic/qa/hitl") {
				return reply(route, {
					items: [
						{
							item_id: "hitl-1",
							page_uid: "uid-hitl-001",
							manga_id: "m1",
							chapter_id: "ch1",
							stage_key: "txt.dialogue",
							status: "open",
							priority: 1,
							reason: "low_confidence",
							qa_gate_tier: "T2_HITL",
							contradictions: [],
							claims: [],
							speaker_links: [],
							created_at: "2026-12-29T00:00:00Z",
						},
					],
					total: 1,
					open_count: 1,
					max_open: 50,
					queue_overflow: false,
					reasons_available: [{ reason: "low_confidence", count: 1 }],
				});
			}
			if (path === "/api/semantic/qa/calibration") {
				return reply(route, { tables: [], total: 0 });
			}
			if (path === "/api/semantic/qa/drift") {
				return reply(route, {
					snapshots: [],
					total: 0,
					publish_locked: false,
				});
			}
			if (
				path.startsWith("/api/semantic/qa/hitl/") &&
				(path.endsWith("/resolve") || path.endsWith("/undo"))
			) {
				let parsed: Record<string, unknown> | null = null;
				try {
					parsed = req.postDataJSON() as Record<string, unknown>;
				} catch {
					parsed = null;
				}
				calls.push({ url: path, body: parsed });
				return reply(route, {
					item_id: "hitl-1",
					page_uid: "uid-hitl-001",
					manga_id: "m1",
					chapter_id: "ch1",
					stage_key: "txt.dialogue",
					status: "resolved",
					priority: 1,
					reason: "low_confidence",
					contradictions: [],
					claims: [],
					speaker_links: [],
				});
			}
			return reply(route, {});
		},
	);
}

async function setupReaderMocks(page: Page) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/manga/m1") {
				return reply(route, {
					_id: "m1",
					id: "m1",
					title: "Keyboard Test Manga",
					author: "Test Author",
					tags: [],
					tag_ids: [],
				});
			}
			if (path === "/api/manga/m1/chapters") {
				return reply(route, {
					chapters: [
						{
							id: "ch1",
							manga_id: "m1",
							chapter_number: "1",
							chapter_numeric: 1,
							title: "Chapter 1",
							language: "en",
							pages_count: 2,
						},
					],
				});
			}
			if (path === "/api/chapters/ch1") {
				return reply(route, {
					id: "ch1",
					manga_id: "m1",
					chapter_number: "1",
					chapter_numeric: 1,
					title: "Chapter 1",
					language: "en",
					pages: [
						{ index: 1, url: TINY_PNG_DATA_URL, filename: "01.png" },
						{ index: 2, url: TINY_PNG_DATA_URL, filename: "02.png" },
					],
				});
			}
			if (path.includes("/reading-progress")) {
				return reply(route, { ok: true });
			}
			if (path === "/api/semantic/settings") {
				return reply(route, { enabled: false });
			}
			return reply(route, {});
		},
	);
}

async function enableSingleKeyShortcuts(page: Page) {
	await page.addInitScript(() => {
		localStorage.setItem(
			"appearance.v1",
			JSON.stringify({ singleKeyShortcuts: true }),
		);
	});
}

test.describe("T0.1 Keyboard shortcut safety guards", () => {
	test("HITL ignores Ctrl+R, Ctrl+A, Ctrl+E, Ctrl+U modifier combos", async ({
		page,
	}) => {
		const calls: HitlCall[] = [];
		await setupHitlMocks(page, calls);
		await page.goto("/semantic-lab?tab=review&sub=hitl", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("uid-hitl-001").first()).toBeVisible();

		for (const combo of ["r", "a", "e", "u"]) {
			await page.evaluate((key) => {
				window.dispatchEvent(
					new KeyboardEvent("keydown", {
						key,
						ctrlKey: true,
						bubbles: true,
						cancelable: true,
					}),
				);
			}, combo);
		}
		await page.waitForTimeout(200);
		expect(calls).toHaveLength(0);
	});

	test("HITL ignores repeat keydown events when holding 'a'", async ({
		page,
	}) => {
		const calls: HitlCall[] = [];
		await enableSingleKeyShortcuts(page);
		await setupHitlMocks(page, calls);
		await page.goto("/semantic-lab?tab=review&sub=hitl", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("uid-hitl-001").first()).toBeVisible();

		await page.evaluate(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "a",
					repeat: false,
					bubbles: true,
					cancelable: true,
				}),
			);
			for (let i = 0; i < 3; i++) {
				window.dispatchEvent(
					new KeyboardEvent("keydown", {
						key: "a",
						repeat: true,
						bubbles: true,
						cancelable: true,
					}),
				);
			}
		});
		await expect.poll(() => calls.length).toBeGreaterThanOrEqual(1);
		await page.waitForTimeout(150);
		expect(calls).toHaveLength(1);
		expect(calls[0].body?.decision).toBe("accept");
	});

	test("HITL ignores IME composing keydown events", async ({ page }) => {
		const calls: HitlCall[] = [];
		await setupHitlMocks(page, calls);
		await page.goto("/semantic-lab?tab=review&sub=hitl", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("uid-hitl-001").first()).toBeVisible();

		await page.evaluate(() => {
			const e1 = new KeyboardEvent("keydown", {
				key: "a",
				bubbles: true,
				cancelable: true,
			});
			Object.defineProperty(e1, "isComposing", { value: true });
			window.dispatchEvent(e1);

			const e2 = new KeyboardEvent("keydown", {
				key: "r",
				bubbles: true,
				cancelable: true,
			});
			Object.defineProperty(e2, "keyCode", { value: 229 });
			window.dispatchEvent(e2);
		});
		await page.waitForTimeout(200);
		expect(calls).toHaveLength(0);
	});

	test("HITL ignores 'a' while a dialog is open", async ({ page }) => {
		const calls: HitlCall[] = [];
		await setupHitlMocks(page, calls);
		await page.goto("/semantic-lab?tab=review&sub=hitl", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("uid-hitl-001").first()).toBeVisible();

		// Open Command Palette dialog
		await page.keyboard.press("Control+k");
		await expect(page.getByRole("dialog")).toBeVisible();
		await page.evaluate(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "a",
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await page.waitForTimeout(200);
		expect(calls).toHaveLength(0);
	});

	test("HITL still resolves on single plain a / e / r presses", async ({
		page,
	}) => {
		await enableSingleKeyShortcuts(page);
		for (const [key, expected] of [
			["a", "accept"],
			["e", "edit"],
			["r", "reject"],
		] as const) {
			const calls: HitlCall[] = [];
			await setupHitlMocks(page, calls);
			await page.goto("/semantic-lab?tab=review&sub=hitl", {
				waitUntil: "domcontentloaded",
			});
			await expect(page.getByText("uid-hitl-001").first()).toBeVisible();
			await page.evaluate((k) => {
				window.dispatchEvent(
					new KeyboardEvent("keydown", {
						key: k,
						bubbles: true,
						cancelable: true,
					}),
				);
			}, key);
			await expect.poll(() => calls.length).toBe(1);
			expect(calls[0].body?.decision).toBe(expected);
		}
	});

	test("Reader ignores Ctrl+= zoom shortcut but honors plain '='", async ({
		page,
	}) => {
		await enableSingleKeyShortcuts(page);
		await setupReaderMocks(page);
		await page.addInitScript(() => {
			localStorage.setItem("manga_zoom_level", "100");
		});
		await page.goto("/manga/m1/read/ch1", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Chapter 1").first()).toBeVisible();

		await page.evaluate(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "=",
					ctrlKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await page.waitForTimeout(150);
		expect(
			await page.evaluate(() => localStorage.getItem("manga_zoom_level")),
		).toBe("100");

		await page.evaluate(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "=",
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		await expect
			.poll(() => page.evaluate(() => localStorage.getItem("manga_zoom_level")))
			.toBe("110");
	});
});

test.describe("T0.4 Confirm dialog focus trap and restoration", () => {
	test("traps Tab focus inside AlertDialog, starts on Cancel, and restores trigger focus on Esc", async ({
		page,
	}) => {
		await page.route(
			(url) => url.pathname.startsWith("/api/"),
			async (route) => {
				const req = route.request();
				if (req.method() === "OPTIONS") {
					return route.fulfill({ status: 204, headers: CORS_HEADERS });
				}
				const path = new URL(req.url()).pathname;
				if (path === "/api/manga/m-focus") {
					return reply(route, {
						_id: "m-focus",
						id: "m-focus",
						title: "Focus Trap Manga",
						alt_titles: [],
						author: "Author",
						artist: "Artist",
						authors: ["Author"],
						artists: ["Artist"],
						read_status: "reading",
						publish_status: "ongoing",
						tag_ids: [],
						links: [],
						chapters_count: 0,
					});
				}
				if (
					path === "/api/manga/m-focus/reviews" ||
					path === "/api/manga/m-focus/history" ||
					path === "/api/tags" ||
					path === "/api/tags/" ||
					path === "/api/downloads/tasks"
				) {
					return reply(route, []);
				}
				if (path === "/api/manga/m-focus/chapters") {
					return reply(route, { chapters: [] });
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

		await page.goto("/manga/m-focus?tab=reviews", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await page.getByPlaceholder("Review chưa đặt tên").fill("Focus test");

		const backBtn = page.getByRole("button", { name: "Quay lại" });
		await backBtn.click();

		const dialog = page.getByRole("alertdialog");
		await expect(dialog).toBeVisible();

		// Initial focus must be on the safe Cancel button ("Ở lại")
		const cancelBtn = dialog.getByRole("button", { name: "Ở lại" });
		await expect(cancelBtn).toBeFocused();

		// Press Tab 5 times — focus must never escape the dialog
		for (let i = 0; i < 5; i++) {
			await page.keyboard.press("Tab");
			const inside = await page.evaluate(() => {
				const d = document.querySelector('[role="alertdialog"]');
				return Boolean(
					d && document.activeElement && d.contains(document.activeElement),
				);
			});
			expect(inside).toBe(true);
		}

		// Pressing Escape closes dialog and restores focus to the trigger button
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(backBtn).toBeFocused();
	});
});

test.describe("Phase 1 keyboard architecture (T1.1-T1.8)", () => {
	async function setupDetailAndLibraryMocks(page: Page) {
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
								_id: "m-lib-1",
								id: "m-lib-1",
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
							{
								_id: "m-lib-2",
								id: "m-lib-2",
								title: "Berserk",
								author: "Kentaro Miura",
								artist: "Kentaro Miura",
								read_status: "reading",
								personal_rating: 10,
								tag_ids: [],
								links: [],
								year: "1989",
								cover_url: null,
							},
						],
						total: 2,
					});
				}
				if (path === "/api/manga/m-kb") {
					return reply(route, {
						_id: "m-kb",
						id: "m-kb",
						mangadex_id: "dx-kb-1",
						title: "Keyboard Test Manga",
						alt_titles: [],
						author: "Author",
						artist: "Artist",
						authors: ["Author"],
						artists: ["Artist"],
						read_status: "reading",
						status: "ongoing",
						year: "2024",
						tag_ids: [],
						links: [],
						chapters_count: 0,
					});
				}
				if (path === "/api/manga/m-kb/history") {
					return reply(route, [
						{
							_id: "log-1",
							manga_id: "m-kb",
							action: "update",
							field: "title",
							old_value: "Old",
							new_value: "Keyboard Test Manga",
							timestamp: "2026-01-01T00:00:00Z",
						},
					]);
				}
				if (
					path === "/api/manga/m-kb/reviews" ||
					path === "/api/manga/m-kb/covers" ||
					path === "/api/manga/m-kb/recommendations" ||
					path === "/api/manga/dx-kb-1/covers" ||
					path === "/api/manga/dx-kb-1/recommendations" ||
					path === "/api/tags" ||
					path === "/api/tags/" ||
					path === "/api/downloads/tasks"
				) {
					return reply(route, []);
				}
				if (path === "/api/manga/m-kb/chapters") {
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

	test("switches MangaDetail ARIA tabs with keys 1-7 and ignores digits in search inputs", async ({
		page,
	}) => {
		await enableSingleKeyShortcuts(page);
		await setupDetailAndLibraryMocks(page);
		await page.goto("/manga/m-kb", { waitUntil: "domcontentloaded" });

		await expect(
			page.getByRole("heading", { name: "Keyboard Test Manga" }),
		).toBeVisible();

		const tabs: Array<[string, RegExp, RegExp]> = [
			["2", /tab=chapters/, /Chapters/i],
			["3", /tab=panels/, /Panel/i],
			["4", /tab=reviews/, /Bài đánh giá/i],
			["5", /tab=art/, /Art & Bìa/i],
			["6", /tab=recommendations/, /Truyện tương tự/i],
			["7", /tab=logs/, /Nhật ký/i],
			["1", /\/manga\/m-kb$/, /Chi tiết/i],
		];

		for (const [key, urlPattern, tabName] of tabs) {
			await page.keyboard.press(key);
			await expect(page).toHaveURL(urlPattern);
			await expect(page.getByRole("tab", { name: tabName })).toHaveAttribute(
				"aria-selected",
				"true",
			);
		}

		// Go to logs tab where there is a search input; typing "4" must NOT switch tab
		await page.keyboard.press("7");
		await expect(page).toHaveURL(/tab=logs/);
		const logSearch = page.getByLabel("Tìm kiếm lịch sử hoạt động");
		await expect(logSearch).toBeVisible();
		await logSearch.focus();
		await expect(logSearch).toBeFocused();
		await page.keyboard.type("4");
		await expect(page).toHaveURL(/tab=logs/);
	});

	test("keeps single-key shortcuts off by default, toggles safely in Settings, and locks inside ReviewEditor", async ({
		page,
	}) => {
		await setupDetailAndLibraryMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();

		// 1. Fresh default session: single-key/chord shortcuts must be OFF
		await page.keyboard.press("?");
		await expect(
			page.getByRole("dialog", { name: /Phím tắt bàn phím/i }),
		).toBeHidden();
		await page.keyboard.press("g");
		await page.keyboard.press("t");
		await expect(page).toHaveURL(/\/$/);

		// Ctrl+K still works and hides G+L / G+T chord badges when single-key is OFF
		await page.keyboard.press("Control+k");
		const palette = page.getByRole("dialog", {
			name: /Tìm kiếm & Lệnh nhanh/i,
		});
		await expect(palette).toBeVisible();
		await expect(palette.locator('[data-slot="command-shortcut"]')).toHaveCount(
			1,
		); // Only Ctrl+`
		await page.keyboard.press("Escape");
		await expect(palette).toBeHidden();

		// 2. Settings switch defaults unchecked; opt in to enable ? and g t
		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		const singleKeySwitch = page.getByRole("switch", {
			name: /Phím tắt một ký tự/i,
		});
		await expect(singleKeySwitch).not.toBeChecked();
		await singleKeySwitch.click();
		await expect(singleKeySwitch).toBeChecked();

		await page.keyboard.press("?");
		const helpDialog = page.getByRole("dialog", { name: /Phím tắt bàn phím/i });
		await expect(helpDialog).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(helpDialog).toBeHidden();

		await page.keyboard.press("g");
		await page.keyboard.press("t");
		await expect(page).toHaveURL(/\/tags$/);

		// Disable again from Settings -> g t stops working while Ctrl+K still opens
		await page.goto("/settings", { waitUntil: "domcontentloaded" });
		await expect(singleKeySwitch).toBeChecked();
		await singleKeySwitch.click();
		await expect(singleKeySwitch).not.toBeChecked();
		await page.keyboard.press("g");
		await page.keyboard.press("t");
		await expect(page).toHaveURL(/\/settings$/);

		await page.keyboard.press("Control+k");
		await expect(
			page.getByRole("dialog", { name: /Tìm kiếm & Lệnh nhanh/i }),
		).toBeVisible();
	});

	test("hard-locks non-modifier shortcuts while ReviewEditor is open (even with single-key enabled)", async ({
		page,
	}) => {
		await enableSingleKeyShortcuts(page);
		await setupDetailAndLibraryMocks(page);
		await page.goto("/manga/m-kb?tab=reviews", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await expect(page.locator(".review-editor-container")).toBeVisible();

		// Both inside ProseMirror and outside it (e.g. clicking editor container margin)
		const targets = [
			page.locator(".ProseMirror"),
			page.locator(".review-editor-container"),
		];
		for (const target of targets) {
			await target.click({ position: { x: 12, y: 12 } });
			await page.keyboard.press("g");
			await page.keyboard.press("t");
			await page.keyboard.press("Shift+T");
			await page.keyboard.press("?");
			await page.keyboard.press("/");
			await page.keyboard.press("\\");
			await expect(page).toHaveURL(/\/manga\/m-kb\?tab=reviews/);
			await expect(page.getByRole("dialog")).toHaveCount(0);
		}
	});

	test("keeps CommandPalette compact with flush-right shortcuts and clean ShortcutHelp footer", async ({
		page,
	}) => {
		await enableSingleKeyShortcuts(page);
		await setupDetailAndLibraryMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();

		await page.keyboard.press("Control+k");
		const palette = page.getByRole("dialog", {
			name: /Tìm kiếm & Lệnh nhanh/i,
		});
		await expect(palette).toBeVisible();

		const layoutMetrics = await page.evaluate(() => {
			const dialog = document.querySelector(
				'[data-slot="command-dialog-content"]',
			);
			const inputWrap = document.querySelector(
				'[data-slot="command-input-wrapper"]',
			);
			const list = document.querySelector('[data-slot="command-list"]');
			const shortcuts = Array.from(
				document.querySelectorAll('[data-slot="command-shortcut"]'),
			).map((el) => el.getBoundingClientRect().right);

			const dRect = dialog?.getBoundingClientRect();
			const iRect = inputWrap?.getBoundingClientRect();
			const lRect = list?.getBoundingClientRect();
			const minRight = shortcuts.length ? Math.min(...shortcuts) : 0;
			const maxRight = shortcuts.length ? Math.max(...shortcuts) : 0;

			return {
				dialogWidth: dRect?.width ?? 0,
				inputBottom: iRect?.bottom ?? 0,
				listTop: lRect?.top ?? 0,
				shortcutCount: shortcuts.length,
				shortcutRightSpread: maxRight - minRight,
				noOverflow:
					document.documentElement.scrollWidth <= window.innerWidth + 1,
			};
		});

		expect(layoutMetrics.noOverflow).toBe(true);
		expect(layoutMetrics.dialogWidth).toBeLessThanOrEqual(620);
		expect(layoutMetrics.listTop).toBeGreaterThanOrEqual(
			layoutMetrics.inputBottom - 1,
		);
		expect(layoutMetrics.shortcutCount).toBeGreaterThanOrEqual(3);
		expect(layoutMetrics.shortcutRightSpread).toBeLessThanOrEqual(3);

		// Open ShortcutHelp via palette footer button and verify toggle works
		await palette.getByRole("button", { name: "Phím tắt" }).click();
		const helpDialog = page.getByRole("dialog", { name: /Phím tắt bàn phím/i });
		await expect(helpDialog).toBeVisible();
		const helpToggle = helpDialog.getByRole("switch", {
			name: /Phím tắt một ký tự/i,
		});
		await expect(helpToggle).toBeChecked();
		await helpToggle.click();
		await expect(helpToggle).not.toBeChecked();
		await expect(helpDialog.getByText("Đang tắt").first()).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(helpDialog).toBeHidden();
	});

	test("uses roving tabindex as a single Tab stop in the library grid", async ({
		page,
	}) => {
		await setupDetailAndLibraryMocks(page);
		await page.goto("/", { waitUntil: "domcontentloaded" });
		await expect(page.getByText("Vagabond")).toBeVisible();
		await expect(page.getByText("Berserk")).toBeVisible();

		const cards = page.locator("article[data-manga-card-index]");
		await expect(cards).toHaveCount(2);
		await expect(cards.nth(0)).toHaveAttribute("tabindex", "0");
		await expect(cards.nth(1)).toHaveAttribute("tabindex", "-1");

		await cards.nth(0).focus();
		await page.keyboard.press("ArrowRight");
		await expect(cards.nth(1)).toBeFocused();
		await expect(cards.nth(1)).toHaveAttribute("tabindex", "0");
		await expect(cards.nth(0)).toHaveAttribute("tabindex", "-1");
	});
});
