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
		await page.getByPlaceholder("Untitled Review").fill("Focus test");

		const backBtn = page.getByRole("button", { name: "Back to Manga Info" });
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
