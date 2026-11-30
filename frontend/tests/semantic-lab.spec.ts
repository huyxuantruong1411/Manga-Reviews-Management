import { expect, type Page, type Route, test } from "@playwright/test";
import type {
	CurationPageDTO,
	PageSetDTO,
	SelectionSpecV1,
} from "../src/types/semantic";
import {
	buildSelectionPreviewMock,
	CAPABILITIES_MOCK,
	CHAPTERS_MOCK,
	CURATION_PAGES_MOCK,
	CURATION_SUMMARY_MOCK,
	GRID_PAGES_BY_MANGA,
	INITIAL_PAGE_SETS_MOCK,
	MANGAS_MOCK,
	REVIEW_QUEUE_ITEMS_MOCK,
	THRESHOLDS_MOCK,
	WHAT_IF_MOCK,
} from "./fixtures/semantic/mockData";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const reply = (route: Route, json: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json, status });

interface MockSemanticEnvOptions {
	semanticEnabled?: boolean;
	failFirstCurationLoad?: boolean;
	emptyCuration?: boolean;
}

async function setupSemanticMockRoutes(
	page: Page,
	options: MockSemanticEnvOptions = {},
) {
	const {
		semanticEnabled = true,
		failFirstCurationLoad = false,
		emptyCuration = false,
	} = options;

	let failedSummaryCount = 0;
	let failedPagesCount = 0;
	const curationPages: CurationPageDTO[] = structuredClone(CURATION_PAGES_MOCK);
	const pageSets: PageSetDTO[] = structuredClone(INITIAL_PAGE_SETS_MOCK);
	const overrideCalls: Array<{
		pageUid: string;
		body: Record<string, unknown>;
	}> = [];
	const labelCalls: Array<Record<string, unknown>> = [];
	let scanCalls = 0;

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			const parsedUrl = new URL(req.url());
			const path = parsedUrl.pathname;

			if (req.method() === "OPTIONS") {
				return reply(route, {});
			}

			if (path === "/api/downloads/base-path") {
				return reply(route, { base_path: "" });
			}
			if (path === "/api/downloads/tasks") {
				return reply(route, []);
			}
			if (path === "/api/tags") {
				return reply(route, []);
			}

			if (path === "/api/manga") {
				const search = (
					parsedUrl.searchParams.get("search") ?? ""
				).toLowerCase();
				const items = MANGAS_MOCK.filter((m) =>
					m.title.toLowerCase().includes(search),
				);
				return reply(route, {
					items,
					total: items.length,
					skip: 0,
					limit: 60,
				});
			}

			const chapMatch = /^\/api\/manga\/([^/]+)\/chapters$/.exec(path);
			if (chapMatch) {
				const chapters = CHAPTERS_MOCK[chapMatch[1]] ?? [];
				return reply(route, { chapters, total: chapters.length });
			}

			if (path === "/api/semantic/capabilities") {
				if (!semanticEnabled) {
					return reply(
						route,
						{ detail: { code: "SEMANTIC_DISABLED", message: "Disabled" } },
						503,
					);
				}
				return reply(route, CAPABILITIES_MOCK);
			}

			if (path === "/api/semantic/curation/summary") {
				if (failFirstCurationLoad && failedSummaryCount < 2) {
					failedSummaryCount += 1;
					return reply(route, { detail: "Simulated server failure" }, 500);
				}
				if (emptyCuration && scanCalls === 0) {
					return reply(route, {
						total: 50,
						curated: 0,
						by_status: { PENDING: 50 },
						by_flag: {},
						stale: 0,
						pending: 50,
					});
				}
				return reply(route, CURATION_SUMMARY_MOCK);
			}

			if (path === "/api/semantic/curation/pages") {
				if (failFirstCurationLoad && failedPagesCount < 2) {
					failedPagesCount += 1;
					return reply(route, { detail: "Simulated server failure" }, 500);
				}
				if (emptyCuration && scanCalls === 0) {
					return reply(route, { items: [], next_cursor: null, total: 0 });
				}
				const statusParam = parsedUrl.searchParams.get("status");
				const qParam = (parsedUrl.searchParams.get("q") ?? "").toLowerCase();
				const filtered = curationPages.filter((p) => {
					if (statusParam && p.effective_status !== statusParam) return false;
					if (qParam && !p.page_uid.toLowerCase().includes(qParam))
						return false;
					return true;
				});
				return reply(route, {
					items: filtered,
					next_cursor: null,
					total: filtered.length,
				});
			}

			if (path === "/api/semantic/curation/scan" && req.method() === "POST") {
				const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
				if (body.what_if) {
					return reply(route, WHAT_IF_MOCK);
				}
				scanCalls += 1;
				return reply(route, {
					run_id: `run-e2e-${scanCalls}`,
					state: "completed",
					counts: {
						total: 50,
						processed: 50,
						skipped_unchanged: 0,
						failed: 0,
					},
				});
			}

			if (path.startsWith("/api/semantic/curation/runs/")) {
				return reply(route, {
					run_id: path.split("/").pop(),
					state: "completed",
					counts: { total: 50, processed: 50, skipped_unchanged: 0, failed: 0 },
				});
			}

			const overrideMatch =
				/^\/api\/semantic\/curation\/pages\/([^/]+)\/override$/.exec(path);
			if (overrideMatch && req.method() === "PATCH") {
				const pageUid = decodeURIComponent(overrideMatch[1]);
				const body = (req.postDataJSON() ?? {}) as {
					mode: "force_include" | "force_exclude" | null;
					note: string;
				};
				overrideCalls.push({ pageUid, body });
				const existing =
					curationPages.find((p) => p.page_uid === pageUid) ?? curationPages[0];
				const updated: CurationPageDTO = {
					...existing,
					effective_status:
						body.mode === "force_include"
							? "ELIGIBLE"
							: body.mode === "force_exclude"
								? "EXCLUDED_MANUAL"
								: existing.status,
					effective_eligible: body.mode === "force_include",
					eligibility_source: body.mode ? "override" : "computed",
					override: body.mode
						? {
								mode: body.mode,
								by: "local_user",
								at: "2026-11-30T00:00:00Z",
								note: body.note,
							}
						: null,
				};
				const idx = curationPages.findIndex((p) => p.page_uid === pageUid);
				if (idx >= 0) curationPages[idx] = updated;
				return reply(route, updated);
			}

			if (path === "/api/semantic/curation/thresholds") {
				if (req.method() === "GET") {
					return reply(route, THRESHOLDS_MOCK);
				}
				if (req.method() === "PUT") {
					const body = (req.postDataJSON() ?? {}) as {
						thresholds: typeof THRESHOLDS_MOCK.thresholds;
					};
					return reply(route, {
						thresholds: body.thresholds,
						config_hash: "cfg_updated_hash_999",
						curation_version: "1.0.1",
						stale_marked: 5,
					});
				}
			}

			if (path === "/api/semantic/curation/review-queue") {
				return reply(route, {
					items: REVIEW_QUEUE_ITEMS_MOCK,
					total_review: REVIEW_QUEUE_ITEMS_MOCK.length,
					labels_count: 12 + labelCalls.length,
				});
			}

			if (path === "/api/semantic/curation/labels" && req.method() === "POST") {
				const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
				labelCalls.push(body);
				const target =
					REVIEW_QUEUE_ITEMS_MOCK.find((p) => p.page_uid === body.page_uid) ??
					REVIEW_QUEUE_ITEMS_MOCK[0];
				return reply(route, {
					label_id: `lbl-${labelCalls.length}`,
					page: {
						...target,
						effective_status:
							body.label === "keep" ? "ELIGIBLE" : "EXCLUDED_MANUAL",
					},
				});
			}

			if (
				path === "/api/semantic/selection/preview" &&
				req.method() === "POST"
			) {
				const body = (req.postDataJSON() ?? {}) as { spec: SelectionSpecV1 };
				return reply(route, buildSelectionPreviewMock(body.spec));
			}

			if (path === "/api/semantic/selection/pages") {
				const mangaId = parsedUrl.searchParams.get("manga_id") ?? "";
				const items = GRID_PAGES_BY_MANGA[mangaId] ?? [];
				return reply(route, {
					items,
					total: items.length,
					next_cursor: null,
				});
			}

			if (path === "/api/semantic/page-sets") {
				if (req.method() === "GET") {
					return reply(route, pageSets);
				}
				if (req.method() === "POST") {
					const body = (req.postDataJSON() ?? {}) as {
						name: string;
						description?: string;
						kind?: "static" | "dynamic";
						freeze?: boolean;
						page_uids?: string[];
						spec?: SelectionSpecV1 | null;
					};
					const created: PageSetDTO = {
						set_id: `set-e2e-${pageSets.length + 1}`,
						name: body.name,
						description: body.description ?? "",
						kind: body.kind ?? "static",
						frozen: Boolean(body.freeze),
						counts: {
							selectable: body.page_uids?.length ?? 2,
							review: 0,
							blocked: 0,
						},
						spec: body.spec ?? null,
						tags: [],
						created_at: "2026-11-30T00:00:00Z",
						updated_at: "2026-11-30T00:00:00Z",
					};
					pageSets.push(created);
					return reply(route, created, 201);
				}
			}

			return reply(route, {});
		},
	);

	return {
		getOverrideCalls: () => overrideCalls,
		getLabelCalls: () => labelCalls,
		getScanCalls: () => scanCalls,
		getPageSets: () => pageSets,
	};
}

async function assertNoHorizontalOverflowAndAccessibleControls(page: Page) {
	const overflow = await page.evaluate(() => {
		const doc = document.documentElement;
		return doc.scrollWidth - doc.clientWidth;
	});
	expect(overflow).toBeLessThanOrEqual(1);

	const unlabeledControls = await page.evaluate(() => {
		const nodes = Array.from(
			document.querySelectorAll<HTMLElement>(
				'button, [role="combobox"], input:not([type="hidden"])',
			),
		);
		const bad: string[] = [];
		for (const el of nodes) {
			const style = window.getComputedStyle(el);
			if (style.display === "none" || style.visibility === "hidden") continue;
			const ariaLabel = el.getAttribute("aria-label")?.trim();
			const ariaLabelledBy = el.getAttribute("aria-labelledby")?.trim();
			const titleAttr = el.getAttribute("title")?.trim();
			const text = el.textContent?.trim();
			const placeholder = (el as HTMLInputElement).placeholder?.trim();
			const id = el.getAttribute("id");
			const hasForLabel = id
				? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`))
				: false;
			if (
				!ariaLabel &&
				!ariaLabelledBy &&
				!titleAttr &&
				!text &&
				!hasForLabel &&
				!placeholder
			) {
				bad.push(el.outerHTML.slice(0, 120));
			}
		}
		return bad;
	});
	expect(unlabeledControls).toEqual([]);
}

test.describe("Semantic Lab Phase 1 (Curation, Selection, ReviewQueue, A11y & Responsive)", () => {
	test("hides nav item and shows disabled state when SEMANTIC_ENABLED=false (503)", async ({
		page,
	}) => {
		await setupSemanticMockRoutes(page, { semanticEnabled: false });
		await page.goto("/semantic-lab");

		await expect(page.locator('a[href="/semantic-lab"]')).toHaveCount(0);
		await expect(page.getByText("Phòng đặc trưng chưa khả dụng")).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);
	});

	test("renders nav item, CapabilityBar, Error->Retry, Empty->CTA, Override & Thresholds What-If", async ({
		page,
	}) => {
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
			failFirstCurationLoad: true,
		});
		await page.goto("/semantic-lab");

		await expect(page.locator('a[href="/semantic-lab"]')).toHaveCount(1);
		await expect(page.getByText("Hồ sơ: gpu6")).toBeVisible();

		// Error state first -> Retry recovers to Normal
		await expect(
			page.getByText("Không thể tải danh sách trang đã tinh tuyển"),
		).toBeVisible();
		await page.getByRole("button", { name: "Thử lại" }).last().click();

		await expect(page.getByText("uid-csm-1")).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		// EXCLUDED_CORRUPT card must disable force_include
		await page
			.getByRole("button", { name: "Ghi đè trạng thái trang 3" })
			.click();
		await expect(
			page.getByText("Tệp ảnh hỏng không thể ép buộc đưa vào trích xuất."),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Giữ lại (force_include)" }),
		).toBeDisabled();
		await page.keyboard.press("Escape");
		await expect(
			page.getByText("Tệp ảnh hỏng không thể ép buộc đưa vào trích xuất."),
		).toBeHidden();

		// EXCLUDED_JUNK_CREDIT card allows force_include override
		await page
			.getByRole("button", { name: "Ghi đè trạng thái trang 2" })
			.click();
		await page.getByRole("button", { name: "Giữ lại (force_include)" }).click();
		await expect.poll(() => tracker.getOverrideCalls().length).toBe(1);
		expect(tracker.getOverrideCalls()[0].body.mode).toBe("force_include");

		// Thresholds Drawer What-If preview
		await page.getByRole("button", { name: /Ngưỡng & Hiệu chuẩn/ }).click();
		await expect(
			page.getByRole("heading", { name: "Ngưỡng tinh tuyển & Hiệu chuẩn" }),
		).toBeVisible();
		await page.getByRole("button", { name: "Xem trước (what-if)" }).click();
		await expect(
			page.getByText("Kết quả mô phỏng what-if: đổi 3 / 50 trang"),
		).toBeVisible();
	});

	test("handles Empty Curation CTA scan trigger cleanly", async ({ page }) => {
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
			emptyCuration: true,
		});
		await page.goto("/semantic-lab");

		await expect(
			page.getByText("Chưa có trang nào được tinh tuyển"),
		).toBeVisible();
		await page.getByRole("button", { name: "Quét ngay" }).click();
		await expect.poll(() => tracker.getScanCalls()).toBe(1);
		await expect(page.getByText("uid-csm-1")).toBeVisible();
	});

	test("supports ReviewQueue K/X shortcuts while ignoring keystrokes inside note input", async ({
		page,
	}) => {
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
		});
		await page.goto("/semantic-lab?tab=review");

		await expect(page.getByText("uid-review-1")).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		// Typing K or X inside note input must NOT submit a label
		const noteInput = page.locator("#review-note-input");
		await noteInput.click();
		await noteInput.fill("kiem tra phim kx");
		expect(tracker.getLabelCalls().length).toBe(0);

		// Blur input and press K -> records keep label for uid-review-1
		await noteInput.evaluate((el) => (el as HTMLInputElement).blur());
		await page.keyboard.press("k");
		await expect.poll(() => tracker.getLabelCalls().length).toBe(1);
		expect(tracker.getLabelCalls()[0]).toMatchObject({
			page_uid: "uid-review-1",
			label: "keep",
		});

		// Queue advances to uid-review-2; wait until submit finishes then press X -> records junk label
		await expect(page.getByText("uid-review-2")).toBeVisible();
		await expect(page.getByRole("button", { name: "Loại (X)" })).toBeEnabled();
		await page.keyboard.press("x");
		await expect.poll(() => tracker.getLabelCalls().length).toBe(2);
		expect(tracker.getLabelCalls()[1]).toMatchObject({
			page_uid: "uid-review-2",
			label: "junk",
			junk_kind: "credit",
		});
	});

	test("supports Tab 2 multi-manga selection, locked cells (mouse + Space + Shift+Click), REVIEW toggle, Basket & PageSet save", async ({
		page,
	}) => {
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
		});
		await page.goto("/semantic-lab?tab=select");

		// Focus Chainsaw Man in SourceTree without bulk-selecting all pages yet
		await page.getByRole("button", { name: "Chainsaw Man" }).click();
		await expect(
			page.getByRole("option").filter({ hasText: "Ch.1 · Tr.1" }),
		).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		const lockedCreditCell = page.locator(
			'[data-page-uid="uid-grid-2-locked"]',
		);
		const reviewCell = page.locator('[data-page-uid="uid-grid-3-review"]');
		const pendingCell = page.locator('[data-page-uid="uid-grid-4-pending"]');
		const page1Cell = page.locator('[data-page-uid="uid-grid-1"]');
		const page5Cell = page.locator('[data-page-uid="uid-grid-5"]');

		await expect(lockedCreditCell).toHaveAttribute("aria-disabled", "true");
		await expect(reviewCell).toHaveAttribute("aria-disabled", "true");
		await expect(pendingCell).toHaveAttribute("aria-disabled", "true");

		// Mouse click on locked cell is blocked (button is disabled)
		await expect(
			lockedCreditCell.getByRole("button", { name: /đã khóa/ }),
		).toBeDisabled();
		await expect(lockedCreditCell).toHaveAttribute("aria-selected", "false");

		// Keyboard navigation to locked cell (index 1) + Space must NOT select it
		const grid = page.getByRole("listbox", {
			name: "Lưới chọn trang theo bộ manga",
		});
		await grid.focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Space");
		await expect(lockedCreditCell).toHaveAttribute("aria-selected", "false");

		// Click page 1, then Shift+Click page 5 -> selects 1 & 5, skips locked 2, 3, 4
		await page1Cell
			.getByRole("button", { name: "Chọn trang 1 chương 1" })
			.click();
		await page5Cell
			.getByRole("button", { name: "Chọn trang 5 chương 1" })
			.click({ modifiers: ["Shift"] });

		await expect(page1Cell).toHaveAttribute("aria-selected", "true");
		await expect(page5Cell).toHaveAttribute("aria-selected", "true");
		await expect(lockedCreditCell).toHaveAttribute("aria-selected", "false");
		await expect(reviewCell).toHaveAttribute("aria-selected", "false");
		await expect(pendingCell).toHaveAttribute("aria-selected", "false");

		// Unlock REVIEW via toggle and select page 3
		await page.getByLabel("Bao gồm trang Cần duyệt (REVIEW)").click();
		await expect(reviewCell).toHaveAttribute("aria-disabled", "false");
		await reviewCell
			.getByRole("button", { name: "Chọn trang 3 chương 1" })
			.click();
		await expect(reviewCell).toHaveAttribute("aria-selected", "true");

		// Also check Sousou no Frieren in SourceTree for multi-manga selection (3 CSM + 2 Frieren = 5)
		await page.getByLabel("Chọn bộ Sousou no Frieren").click();

		const isMobileViewport = (page.viewportSize()?.width ?? 1440) < 1024;
		if (isMobileViewport) {
			await expect(page.getByText("5 trang khả dụng")).toBeVisible();
			await page.getByRole("button", { name: "Mở giỏ lựa chọn" }).click();
		}

		const mobileDrawer = page.getByRole("dialog", {
			name: "Giỏ trang đã chọn",
		});
		const basketScope = isMobileViewport ? mobileDrawer : page.locator("body");

		await expect(basketScope.getByTestId("basket-selectable-count")).toHaveText(
			"5",
		);

		// Open Spec JSON dialog
		await basketScope.getByRole("button", { name: "Xem spec JSON" }).click();
		const specHeading = page.getByRole("heading", {
			name: "Định nghĩa lựa chọn (SelectionSpec v1)",
		});
		await expect(specHeading).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(specHeading).toBeHidden();

		// Save Page Set
		if (isMobileViewport) {
			const drawerVisible = await mobileDrawer.isVisible().catch(() => false);
			if (!drawerVisible) {
				await page.getByRole("button", { name: "Mở giỏ lựa chọn" }).click();
			}
		}
		await basketScope.getByRole("button", { name: "Lưu thành tập…" }).click();
		await page.locator("#ps-name").fill("Tập E2E đa manga");
		await page.getByRole("button", { name: "Lưu tập trang" }).click();

		await expect.poll(() => tracker.getPageSets().length).toBe(2);
		await expect(
			page.getByRole("heading", { name: "Lưu thành tập trang" }),
		).toBeHidden();
		if (isMobileViewport) {
			await mobileDrawer.getByRole("button", { name: "Đóng ngăn kéo" }).click();
			await expect(mobileDrawer).toBeHidden();
		}
		await expect(
			page.getByRole("button", { name: "Tập đã lưu (2)" }),
		).toBeVisible();
	});
});
