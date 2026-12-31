import {
	expect,
	type Locator,
	type Page,
	type Route,
	test,
} from "@playwright/test";
import { runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const COVER_SVG =
	"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='320'%3E%3Crect width='100%25' height='100%25' fill='%2327272a'/%3E%3Ctext x='50%25' y='50%25' fill='%23f4f4f5' font-size='16' text-anchor='middle' dy='.3em'%3ECover%3C/text%3E%3C/svg%3E";

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

async function setupDetailWithReviewMocks(page: Page) {
	let reviews = [
		{
			_id: "rev-1",
			manga_id: "m-notif",
			title: "Gasha Review",
			content: "<p>Sample review content.</p>",
			created_at: "2026-12-30T10:00:00Z",
			updated_at: "2026-12-30T10:00:00Z",
		},
	];

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const path = new URL(req.url()).pathname;

			if (path === "/api/manga/m-notif") {
				return reply(route, {
					_id: "m-notif",
					id: "m-notif",
					title: "Gasha",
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
					cover_url: COVER_SVG,
				});
			}
			if (path === "/api/manga/m-notif/reviews") {
				if (req.method() === "GET") return reply(route, reviews);
				return reply(route, {});
			}
			if (path === "/api/manga/m-notif/reviews/rev-1") {
				if (req.method() === "DELETE") {
					reviews = [];
					return reply(route, { ok: true });
				}
			}
			if (
				path === "/api/manga/m-notif/history" ||
				path === "/api/tags" ||
				path === "/api/tags/" ||
				path === "/api/downloads/tasks"
			) {
				return reply(route, []);
			}
			if (path === "/api/manga/m-notif/chapters") {
				return reply(route, { chapters: [] });
			}
			if (path === "/api/manga/m-notif/reading-progress") {
				return reply(route, {});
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

async function assertCenteredAlertDialog(
	page: Page,
	dialog: Locator,
	label: string,
) {
	await expect(dialog).toBeVisible();
	const viewport = page.viewportSize();
	expect(viewport).not.toBeNull();
	const vw = viewport?.width ?? 1440;

	const box = await dialog.boundingBox();
	expect(box).not.toBeNull();
	if (!box) return;

	expect(box.x).toBeGreaterThanOrEqual(12);
	expect(box.x + box.width).toBeLessThanOrEqual(vw - 12);

	const noHorizontalOverflow = await dialog.evaluate(
		(el) => el.scrollWidth <= el.clientWidth + 1,
	);
	expect(noHorizontalOverflow).toBe(true);

	const dialogCenterX = box.x + box.width / 2;

	// Media icon badge centered
	const media = dialog.locator('[data-slot="alert-dialog-media"]');
	await expect(media).toBeVisible();
	const mediaBox = await media.boundingBox();
	expect(mediaBox).not.toBeNull();
	if (mediaBox) {
		expect(
			Math.abs(mediaBox.x + mediaBox.width / 2 - dialogCenterX),
		).toBeLessThanOrEqual(3);
	}

	// Title centered + text-align center
	const title = dialog.locator('[data-slot="alert-dialog-title"]');
	await expect(title).toBeVisible();
	const titleBox = await title.boundingBox();
	expect(titleBox).not.toBeNull();
	if (titleBox) {
		expect(
			Math.abs(titleBox.x + titleBox.width / 2 - dialogCenterX),
		).toBeLessThanOrEqual(3);
	}
	const titleAlign = await title.evaluate(
		(el) => getComputedStyle(el).textAlign,
	);
	expect(titleAlign).toBe("center");

	// Description centered + text-align center
	const desc = dialog.locator('[data-slot="alert-dialog-description"]');
	await expect(desc).toBeVisible();
	const descBox = await desc.boundingBox();
	expect(descBox).not.toBeNull();
	if (descBox) {
		expect(
			Math.abs(descBox.x + descBox.width / 2 - dialogCenterX),
		).toBeLessThanOrEqual(3);
	}
	const descAlign = await desc.evaluate((el) => getComputedStyle(el).textAlign);
	expect(descAlign).toBe("center");

	// Footer visible buttons combined center X matches dialog center X
	const footer = dialog.locator('[data-slot="alert-dialog-footer"]');
	const buttons = footer.locator("button:visible");
	const count = await buttons.count();
	expect(count).toBeGreaterThan(0);

	let minLeft = Number.POSITIVE_INFINITY;
	let maxRight = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < count; i++) {
		const btnBox = await buttons.nth(i).boundingBox();
		expect(btnBox).not.toBeNull();
		if (btnBox) {
			minLeft = Math.min(minLeft, btnBox.x);
			maxRight = Math.max(maxRight, btnBox.x + btnBox.width);
		}
	}
	const footerCenterX = (minLeft + maxRight) / 2;
	expect(Math.abs(footerCenterX - dialogCenterX)).toBeLessThanOrEqual(4);

	// Wait for AlertDialog open fade-in animation to settle before measuring contrast
	await page
		.waitForFunction(
			() => {
				const el = document.querySelector("[role='alertdialog']");
				if (!el) return false;
				const opacity = Number.parseFloat(getComputedStyle(el).opacity || "1");
				return opacity >= 0.99;
			},
			undefined,
			{ timeout: 1500 },
		)
		.catch(() => {});

	// WCAG 2.1 AA check while dialog is open
	await runAxeWcagCheck(page, label, [["[role='alertdialog']"]]);
}

test.describe("Centered notification & confirmation dialogs", () => {
	test("useConfirm and useAlert success dialog are centered and accessible (Dark mode)", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem("theme", "dark");
			localStorage.setItem("manga_palette", "editorial");
		});
		await setupDetailWithReviewMocks(page);
		await page.goto("/manga/m-notif?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("Gasha Review")).toBeVisible();
		await page
			.getByRole("button", { name: /Xóa|Delete/i })
			.first()
			.click();

		// 1. Verify useConfirm destructive AlertDialog
		const confirmDialog = page.getByRole("alertdialog");
		await expect(confirmDialog).toContainText("Xóa bài đánh giá?");
		await assertCenteredAlertDialog(
			page,
			confirmDialog,
			"useConfirm destructive (dark)",
		);

		// Confirm deletion -> triggers useAlert success dialog
		await confirmDialog.getByRole("button", { name: "Xóa bài" }).click();
		const alertDialog = page.getByRole("alertdialog");
		await expect(alertDialog).toContainText("Review Deleted");
		await assertCenteredAlertDialog(
			page,
			alertDialog,
			"useAlert success (dark)",
		);

		// Close and ensure overlay is removed cleanly
		await alertDialog
			.getByRole("button", { name: "Đóng", exact: true })
			.click();
		await expect(
			page.locator('[data-slot="alert-dialog-overlay"]'),
		).toHaveCount(0);
	});

	test("useAlert success dialog is centered and accessible (Light mode)", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem("theme", "light");
			localStorage.setItem("manga_palette", "editorial");
		});
		await setupDetailWithReviewMocks(page);
		await page.goto("/manga/m-notif?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("Gasha Review")).toBeVisible();
		await page
			.getByRole("button", { name: /Xóa|Delete/i })
			.first()
			.click();

		const confirmDialog = page.getByRole("alertdialog");
		await expect(confirmDialog).toContainText("Xóa bài đánh giá?");
		await confirmDialog.getByRole("button", { name: "Xóa bài" }).click();

		const alertDialog = page.getByRole("alertdialog");
		await expect(alertDialog).toContainText("Review Deleted");
		await assertCenteredAlertDialog(
			page,
			alertDialog,
			"useAlert success (light)",
		);

		await alertDialog
			.getByRole("button", { name: "Đóng", exact: true })
			.click();
		await expect(
			page.locator('[data-slot="alert-dialog-overlay"]'),
		).toHaveCount(0);
	});

	test("ReviewEditor 3-button unsaved-exit AlertDialog is centered and accessible", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem("theme", "dark");
			localStorage.setItem("manga_palette", "editorial");
		});
		await setupDetailWithReviewMocks(page);
		await page.goto("/manga/m-notif?tab=reviews", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Viết bài Review mới" }).click();
		await page.getByPlaceholder("Review chưa đặt tên").fill("Unsaved draft");
		await page.getByRole("button", { name: "Quay lại" }).click();

		const dialog = page.getByRole("alertdialog");
		await expect(dialog).toContainText("Chưa lưu thay đổi");
		await assertCenteredAlertDialog(
			page,
			dialog,
			"ReviewEditor unsaved exit (dark)",
		);

		await dialog.getByRole("button", { name: "Ở lại" }).click();
		await expect(
			page.locator('[data-slot="alert-dialog-overlay"]'),
		).toHaveCount(0);
	});
});
