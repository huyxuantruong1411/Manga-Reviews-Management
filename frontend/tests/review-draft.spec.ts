import { expect, type Page, type Route, test } from "@playwright/test";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

async function setupReviewMocks(
	page: Page,
	options: { failSave?: boolean } = {},
) {
	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/manga/m-draft") {
				return reply(route, {
					_id: "m-draft",
					id: "m-draft",
					title: "Draft Test Manga",
					alt_titles: [],
					author: "Author A",
					artist: "Artist A",
					authors: ["Author A"],
					artists: ["Artist A"],
					description: "A manga for testing review draft recovery.",
					read_status: "reading",
					publish_status: "ongoing",
					tag_ids: [],
					links: [],
					chapters_count: 0,
				});
			}
			if (path === "/api/manga/m-draft/reviews") {
				if (req.method() === "POST") {
					if (options.failSave) {
						return reply(route, { detail: "Server error" }, 500);
					}
					const body = req.postDataJSON() as {
						title: string;
						content_json: unknown;
					};
					return reply(route, {
						_id: "rev-created-1",
						manga_id: "m-draft",
						title: body.title,
						content_json: body.content_json,
						created_at: new Date().toISOString(),
						updated_at: new Date().toISOString(),
					});
				}
				return reply(route, []);
			}
			if (path === "/api/manga/m-draft/reviews/rev-created-1") {
				if (req.method() === "PUT") {
					if (options.failSave) {
						return reply(route, { detail: "Server error" }, 500);
					}
					const body = req.postDataJSON() as {
						title: string;
						content_json: unknown;
					};
					return reply(route, {
						_id: "rev-created-1",
						manga_id: "m-draft",
						title: body.title,
						content_json: body.content_json,
						created_at: new Date().toISOString(),
						updated_at: new Date().toISOString(),
					});
				}
			}
			if (path === "/api/manga/m-draft/chapters") {
				return reply(route, { chapters: [] });
			}
			if (
				path === "/api/manga/m-draft/audit-logs" ||
				path === "/api/manga/m-draft/history"
			) {
				return reply(route, []);
			}
			if (path === "/api/tags" || path === "/api/tags/") {
				return reply(route, []);
			}
			if (path === "/api/downloads/tasks") {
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
			return reply(route, {});
		},
	);
}

test.describe("T0.2 Review draft autosave, recovery, and exit guards", () => {
	test("preserves draft across sidebar navigation and offers recovery", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name === "mobile-chrome",
			"Desktop sidebar navigation check",
		);
		await setupReviewMocks(page);
		await page.goto("/manga/m-draft?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		const titleInput = page.getByPlaceholder("Review chưa đặt tên");
		await expect(titleInput).toBeVisible();
		await titleInput.fill("Cảm nhận tuyệt vời");
		const prose = page.locator(".ProseMirror");
		await prose.click();
		await page.keyboard.type("Đây là đoạn nháp chưa kịp lưu lên server.");

		// Verify unsaved indicator appears
		await expect(page.getByText("Chưa lưu")).toBeVisible();

		// Navigate away via sidebar link before 1s debounce expires -> useBlocker 3-choice guard
		await page
			.locator("nav[aria-label='Điều hướng chính']")
			.getByRole("link", { name: "Quản lý Thẻ" })
			.click();
		const leaveDialog = page.getByRole("alertdialog");
		await expect(leaveDialog).toBeVisible();
		await expect(
			leaveDialog.getByRole("button", { name: "Ở lại" }),
		).toBeFocused();
		await expect(
			leaveDialog.getByRole("button", { name: "Lưu & Rời đi" }),
		).toBeVisible();
		await leaveDialog
			.getByRole("button", { name: "Rời đi", exact: true })
			.click();
		await expect(page).toHaveURL(/\/tags$/);

		// Draft must be flushed to localStorage on unmount (allow exit transition to complete)
		await expect
			.poll(() =>
				page.evaluate(() => localStorage.getItem("review-draft:m-draft:new")),
			)
			.toBeTruthy();

		// Return to manga reviews and open editor again
		await page.goto("/manga/m-draft?tab=reviews", {
			waitUntil: "domcontentloaded",
		});
		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await expect(
			page.getByText(/Khôi phục bản nháp lúc \d{2}:\d{2}/),
		).toBeVisible();

		await page.getByRole("button", { name: "Khôi phục" }).click();
		await expect(page.getByPlaceholder("Review chưa đặt tên")).toHaveValue(
			"Cảm nhận tuyệt vời",
		);
		await expect(page.locator(".ProseMirror")).toContainText(
			"Đây là đoạn nháp chưa kịp lưu lên server.",
		);
	});

	test("triggers beforeunload when dirty and confirms when clicking Back", async ({
		page,
	}) => {
		await setupReviewMocks(page);
		await page.goto("/manga/m-draft?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await page.getByPlaceholder("Review chưa đặt tên").fill("Review đang dở");

		const prevented = await page.evaluate(() => {
			const evt = new Event("beforeunload", { cancelable: true });
			window.dispatchEvent(evt);
			return evt.defaultPrevented;
		});
		expect(prevented).toBe(true);

		// Clicking Back button shows unified 3-choice confirm dialog
		await page.getByRole("button", { name: "Quay lại" }).click();
		const dialog = page.getByRole("alertdialog");
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText("Chưa lưu thay đổi");
		await expect(dialog.getByRole("button", { name: "Ở lại" })).toBeFocused();
		await expect(
			dialog.getByRole("button", { name: "Rời đi", exact: true }),
		).toBeVisible();
		await expect(
			dialog.getByRole("button", { name: "Lưu & Rời đi" }),
		).toBeVisible();
		await dialog.getByRole("button", { name: "Ở lại" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByPlaceholder("Review chưa đặt tên")).toBeVisible();
	});

	test("breadcrumb navigation to Manga Detail prompts when unsaved and exits cleanly when saved", async ({
		page,
	}, testInfo) => {
		test.skip(
			testInfo.project.name === "mobile-chrome",
			"Desktop breadcrumb navigation check",
		);
		await setupReviewMocks(page);
		await page.goto("/manga/m-draft?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await expect(page).toHaveURL(/\/manga\/m-draft\?tab=reviews&review=new$/);
		const breadcrumb = page.locator("nav[aria-label='breadcrumb']");
		await expect(breadcrumb).toContainText("Viết đánh giá");

		// Unsaved -> clicking "Chi tiết Manga" breadcrumb shows 3-choice dialog
		await page.getByPlaceholder("Review chưa đặt tên").fill("Review chưa lưu");
		await page.locator(".ProseMirror").click();
		await page.keyboard.type("Nội dung đang viết dở.");
		await expect(page.getByText("Chưa lưu")).toBeVisible();

		await breadcrumb.getByRole("link", { name: "Chi tiết Manga" }).click();
		const leaveDialog = page.getByRole("alertdialog");
		await expect(leaveDialog).toBeVisible();
		await leaveDialog.getByRole("button", { name: "Ở lại" }).click();
		await expect(leaveDialog).toBeHidden();
		await expect(page.getByPlaceholder("Review chưa đặt tên")).toBeVisible();

		// Save & Leave via breadcrumb exits cleanly to Manga Detail
		await breadcrumb.getByRole("link", { name: "Chi tiết Manga" }).click();
		await expect(leaveDialog).toBeVisible();
		await leaveDialog.getByRole("button", { name: "Lưu & Rời đi" }).click();
		await expect(page).toHaveURL(/\/manga\/m-draft$/);
		await expect(
			page.getByRole("heading", { name: "Draft Test Manga" }),
		).toBeVisible();

		// Open review again, make no changes -> clicking breadcrumb exits immediately without dialog
		await page.getByRole("tab", { name: /Bài đánh giá/ }).click();
		await page.getByText("Review chưa lưu").click();
		await expect(page).toHaveURL(/review=rev-created-1/);
		await breadcrumb.getByRole("link", { name: "Chi tiết Manga" }).click();
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		await expect(page).toHaveURL(/\/manga\/m-draft$/);
		await expect(
			page.getByRole("heading", { name: "Draft Test Manga" }),
		).toBeVisible();

		// Dirty -> clicking "< Quay lại" -> "Rời đi" exits once (no double dialog) back to reviews tab
		await page.getByRole("tab", { name: /Bài đánh giá/ }).click();
		await page.getByText("Review chưa lưu").click();
		await page.getByPlaceholder("Review chưa đặt tên").fill("Sửa lần hai");
		await page.getByRole("button", { name: "Quay lại" }).click();
		await expect(leaveDialog).toBeVisible();
		await leaveDialog
			.getByRole("button", { name: "Rời đi", exact: true })
			.click();
		await expect(page.getByRole("alertdialog")).toHaveCount(0);
		await expect(page).toHaveURL(/\/manga\/m-draft\?tab=reviews$/);
		await expect(
			page.getByRole("button", { name: "Viết bài Review mới" }),
		).toBeVisible();
	});

	test("clears draft on save success and keeps draft on save failure", async ({
		page,
	}) => {
		await setupReviewMocks(page, { failSave: true });
		await page.goto("/manga/m-draft?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await page.getByPlaceholder("Review chưa đặt tên").fill("Bài thất bại");
		await page.waitForTimeout(1150);
		expect(
			await page.evaluate(() =>
				localStorage.getItem("review-draft:m-draft:new"),
			),
		).toBeTruthy();

		await page.getByRole("button", { name: "Lưu review" }).click();
		await page.waitForTimeout(300);
		// Failed save must preserve draft
		expect(
			await page.evaluate(() =>
				localStorage.getItem("review-draft:m-draft:new"),
			),
		).toBeTruthy();

		// Now allow save to succeed
		await page.unrouteAll({ behavior: "ignoreErrors" });
		await setupReviewMocks(page, { failSave: false });
		await page.getByRole("button", { name: "Lưu review" }).click();
		await expect(page.getByText(/Đã lưu \d{2}:\d{2}/)).toBeVisible();
		expect(
			await page.evaluate(() =>
				localStorage.getItem("review-draft:m-draft:new"),
			),
		).toBeNull();
	});

	test("keeps working when localStorage throws QuotaExceededError", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			const originalSetItem = Storage.prototype.setItem;
			Storage.prototype.setItem = function (key: string, value: string) {
				if (key.startsWith("review-draft:")) {
					throw new DOMException("Quota exceeded", "QuotaExceededError");
				}
				return originalSetItem.call(this, key, value);
			};
		});
		await setupReviewMocks(page);
		await page.goto("/manga/m-draft?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await page
			.getByPlaceholder("Review chưa đặt tên")
			.fill("Không lỗi storage");
		await page.locator(".ProseMirror").click();
		await page.keyboard.type("Vẫn soạn và lưu bình thường.");
		await page.waitForTimeout(1100);
		await page.getByRole("button", { name: "Lưu review" }).click();
		await expect(page.getByText(/Đã lưu \d{2}:\d{2}/)).toBeVisible();
	});
});
