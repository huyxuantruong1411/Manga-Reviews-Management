import { expect, type Page, type Route, test } from "@playwright/test";
import {
	buildLegacyV10Fixture,
	buildManifestFromDatasets,
	buildReleasesListFixture,
	buildV11ArrowDatasets,
} from "./fixtures/insightsArrowFixtures";
import { assertUxInvariants, runAxeWcagCheck } from "./helpers/uxInvariants";

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Headers": "Content-Type, Authorization",
	"Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
};

const jsonReply = (route: Route, body: unknown, status = 200) =>
	route.fulfill({ headers: CORS_HEADERS, json: body, status });

async function setupInsightsMocks(
	page: Page,
	opts?: {
		legacyV10?: boolean;
		onPutManga?: (mangaId: string, body: unknown) => void;
		onSyncManga?: (mangaId: string) => void;
	},
) {
	const v11Data = buildV11ArrowDatasets();
	const v11Manifest = buildManifestFromDatasets(v11Data);
	const legacy = buildLegacyV10Fixture();
	const activeManifest = opts?.legacyV10 ? legacy.manifest : v11Manifest;
	const activeDatasets = opts?.legacyV10 ? legacy.datasets : v11Data;

	let pipelinePollCount = 0;
	let pipelineState: {
		status: "idle" | "running" | "cancelling" | "succeeded" | "failed";
		mode: "full" | "rebuild_latest" | null;
		stage: string;
		progress_pct: number;
		last_release_id: string | null;
		error_message: string | null;
		recent_logs: string[];
		available_bronze_snapshots: string[];
	} = {
		status: "idle",
		mode: null,
		stage: "Sẵn sàng",
		progress_pct: 0,
		last_release_id: v11Manifest.release_id,
		error_message: null,
		recent_logs: [],
		available_bronze_snapshots: ["2026-12-20"],
	};

	await page.route(
		(url) => url.pathname.startsWith("/api/"),
		async (route) => {
			const req = route.request();
			if (req.method() === "OPTIONS") {
				return route.fulfill({ status: 204, headers: CORS_HEADERS });
			}
			const url = new URL(req.url());
			const path = url.pathname;

			if (path === "/api/semantic/settings")
				return jsonReply(route, { enabled: false });
			if (path === "/api/downloads/tasks") return jsonReply(route, []);
			if (path === "/api/activity/snapshot") {
				return jsonReply(route, {
					active_jobs: [],
					recent_events: [],
					worker: { alive: false },
				});
			}

			if (path === "/api/analytics-lab/pipeline/status") {
				if (pipelineState.status === "running") {
					pipelinePollCount += 1;
					if (pipelinePollCount >= 1) {
						pipelineState = {
							...pipelineState,
							status: "succeeded",
							stage: "Hoàn tất",
							progress_pct: 100,
							recent_logs: [
								"[redacted] Extracted Bronze snapshot 2026-12-20",
								"Published release rel-20261220-v11",
							],
						};
					}
				}
				return jsonReply(route, pipelineState);
			}
			if (
				path === "/api/analytics-lab/pipeline/run" &&
				req.method() === "POST"
			) {
				const body = req.postDataJSON() as {
					mode?: "full" | "rebuild_latest";
				} | null;
				pipelinePollCount = 0;
				pipelineState = {
					...pipelineState,
					status: "running",
					mode: body?.mode ?? "full",
					stage: "Đang trích xuất snapshot MongoDB...",
					progress_pct: 25,
					error_message: null,
					recent_logs: ["Starting analytics pipeline..."],
				};
				return jsonReply(route, pipelineState, 202);
			}
			if (
				path === "/api/analytics-lab/pipeline/cancel" &&
				req.method() === "POST"
			) {
				pipelineState = {
					...pipelineState,
					status: "idle",
					stage: "Đã hủy",
					progress_pct: 0,
				};
				return jsonReply(route, pipelineState, 200);
			}
			const activateMatch = path.match(
				/^\/api\/analytics-lab\/releases\/([^/]+)\/activate$/,
			);
			if (activateMatch && req.method() === "POST") {
				return jsonReply(route, {
					release_id: activateMatch[1],
					activated: true,
				});
			}

			if (path === "/api/analytics-lab/manifest") {
				return jsonReply(route, activeManifest);
			}
			if (path === "/api/analytics-lab/releases") {
				return jsonReply(route, buildReleasesListFixture());
			}
			const relManifestMatch = path.match(
				/^\/api\/analytics-lab\/releases\/([^/]+)\/manifest$/,
			);
			if (relManifestMatch) {
				return jsonReply(
					route,
					relManifestMatch[1] === legacy.manifest.release_id
						? legacy.manifest
						: v11Manifest,
				);
			}
			const arrowMatch = path.match(
				/^\/api\/analytics-lab\/releases\/([^/]+)\/datasets\/([^/]+)\.arrow$/,
			);
			if (arrowMatch) {
				const dsName = arrowMatch[2];
				const buf = activeDatasets[dsName] ?? v11Data[dsName];
				if (!buf) return jsonReply(route, { detail: "Not found" }, 404);
				return route.fulfill({
					status: 200,
					headers: {
						...CORS_HEADERS,
						"Content-Type": "application/vnd.apache.arrow.stream",
					},
					body: Buffer.from(buf),
				});
			}

			if (path === "/api/manga/m-next-1") {
				if (req.method() === "PUT") {
					opts?.onPutManga?.("m-next-1", req.postDataJSON());
					return jsonReply(route, { id: "m-next-1", read_status: "reading" });
				}
				return jsonReply(route, {
					id: "m-next-1",
					title: "Pluto (Next Read)",
					read_status: "unread",
					personal_rating: null,
				});
			}
			if (path === "/api/manga/m-conflict-1/sync" && req.method() === "POST") {
				opts?.onSyncManga?.("m-conflict-1");
				return jsonReply(route, { id: "m-conflict-1", synced: true });
			}
			if (path === "/api/manga/m-conflict-1") {
				if (req.method() === "PUT") {
					opts?.onPutManga?.("m-conflict-1", req.postDataJSON());
					return jsonReply(route, {
						id: "m-conflict-1",
						read_status: "reading",
					});
				}
				// Live status diverged from snapshot ("unread" -> "completed")
				return jsonReply(route, {
					id: "m-conflict-1",
					title: "Stale Conflict Title",
					read_status: "completed",
					personal_rating: 9.0,
				});
			}

			return jsonReply(route, {});
		},
	);
}

test.describe("Insight Studio (/insights)", () => {
	test("1. Navigation group 'Phân tích' splits /analytics and /insights, and redirects legacy URLs", async ({
		page,
	}, testInfo) => {
		await setupInsightsMocks(page);
		await page.goto("/insights", { waitUntil: "domcontentloaded" });

		await expect(
			page.getByRole("heading", { name: "Phân Tích Chuyên Sâu" }),
		).toBeVisible();

		if (testInfo.project.name === "desktop-chrome") {
			const nav = page.locator("nav[aria-label='Điều hướng chính']");
			await expect(
				nav.getByRole("link", { name: "Phân Tích & Thống Kê" }),
			).toBeVisible();
			await expect(
				nav.getByRole("link", { name: "Phân Tích Chuyên Sâu" }),
			).toBeVisible();
		}

		await page.goto("/analytics?tab=olap-lab", {
			waitUntil: "domcontentloaded",
		});
		await expect(page).toHaveURL(/\/insights\?view=explorer/);

		await page.goto("/analytics-lab", { waitUntil: "domcontentloaded" });
		await expect(page).toHaveURL(/\/insights\?view=explorer/);
	});

	test("2. Overview does NOT download WASM; switching to Explorer loads Perspective chunk", async ({
		page,
	}) => {
		const wasmRequests: string[] = [];
		page.on("request", (req) => {
			if (req.url().endsWith(".wasm")) wasmRequests.push(req.url());
		});

		await setupInsightsMocks(page);
		await page.goto("/insights?view=overview", {
			waitUntil: "domcontentloaded",
		});
		await expect(
			page.getByRole("heading", { name: "Top 3 phát hiện nổi bật" }),
		).toBeVisible();
		expect(wasmRequests).toHaveLength(0);

		await page.getByRole("button", { name: "OLAP Explorer" }).click();
		await expect(page).toHaveURL(/view=explorer/);
		await expect(
			page.getByText("OLAP Explorer — Perspective WASM"),
		).toBeVisible();
	});

	test("3. Legacy v1.0 release degrades gracefully with 1-click UI refresh and zero CLI commands", async ({
		page,
	}) => {
		await setupInsightsMocks(page, { legacyV10: true });
		await page.goto("/insights?view=overview", {
			waitUntil: "domcontentloaded",
		});

		await expect(
			page.getByText("Release được tạo bởi pipeline cũ (v1.0)"),
		).toBeVisible();
		await expect(
			page.getByText("Release hiện tại chưa có Insight Feed (pipeline v1.0)"),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Cập nhật dữ liệu ngay" }).first(),
		).toBeVisible();
		await expect(page.getByText(/uv run/)).toHaveCount(0);

		await page.getByRole("button", { name: "Gu đọc", exact: true }).click();
		await expect(
			page.getByText("Forest Plot — Điểm co (Shrunk Mean)"),
		).toBeVisible();
	});

	test("4. Cross-filter opens tag EntityDrawer and exposes Library deep link", async ({
		page,
	}, testInfo) => {
		await setupInsightsMocks(page);
		await page.goto("/insights?view=overview", {
			waitUntil: "domcontentloaded",
		});

		await page.getByRole("button", { name: "Chi tiết" }).first().click();
		await expect(page).toHaveURL(/view=taste/);
		await expect(page).toHaveURL(/focus=tag%3Atag-drama|focus=tag:tag-drama/);

		const drawerLink = page.getByRole("link", {
			name: /Xem backlog trong thư viện/,
		});
		await expect(drawerLink).toBeVisible();
		await expect(drawerLink).toHaveAttribute("href", /selectedTags=tag-drama/);

		await page.keyboard.press("Escape");
		await expect(drawerLink).toBeHidden();
		await expect(page.locator("[data-slot='sheet-overlay']")).toHaveCount(0);
		await expect(
			page.getByText("Forest Plot — Điểm co (Shrunk Mean)"),
		).toBeVisible();
		if (testInfo.project.name === "mobile-chrome") {
			await page
				.getByRole("button", { name: "Mở rộng bộ lọc biểu đồ" })
				.click();
		}
		const kSlider = page.getByRole("slider", {
			name: "Độ thận trọng thống kê k",
		});
		await expect(kSlider).toBeVisible();
		await kSlider.focus();
		await page.keyboard.press("ArrowRight");
		await expect(page.getByText("Độ thận trọng k = 11")).toBeVisible();
	});

	test("5. Actions Hub detects stale live conflicts and safely updates matching manga", async ({
		page,
	}) => {
		const puts: Array<{ id: string; body: unknown }> = [];
		await setupInsightsMocks(page, {
			onPutManga: (id, body) => puts.push({ id, body }),
		});
		await page.goto("/insights?view=actions&queue=next_read", {
			waitUntil: "domcontentloaded",
		});

		await expect(page.getByText("Pluto (Next Read)")).toBeVisible();
		await expect(page.getByText("Stale Conflict Title")).toBeVisible();

		// Trigger conflict item (live status is 'completed' vs snapshot 'unread')
		const conflictRow = page
			.locator("div")
			.filter({ hasText: "Stale Conflict Title" })
			.filter({ has: page.getByRole("button", { name: "Bắt đầu đọc" }) })
			.last();
		await conflictRow.getByRole("button", { name: "Bắt đầu đọc" }).click();
		await expect(page.getByText(/Đã thay đổi kể từ snapshot/)).toBeVisible();
		expect(puts.filter((p) => p.id === "m-conflict-1")).toHaveLength(0);

		// Trigger valid item
		const validRow = page
			.locator("div")
			.filter({ hasText: "Pluto (Next Read)" })
			.filter({ has: page.getByRole("button", { name: "Bắt đầu đọc" }) })
			.last();
		await validRow.getByRole("button", { name: "Bắt đầu đọc" }).click();
		await expect.poll(() => puts.some((p) => p.id === "m-next-1")).toBe(true);
		await expect(page.getByText("Pluto (Next Read)")).toHaveCount(0);
	});

	test("6. Passes UX geometry & WCAG AA checks on key views including Ecosystem v2", async ({
		page,
	}, testInfo) => {
		test.setTimeout(60_000);
		const syncs: string[] = [];
		await setupInsightsMocks(page, {
			onSyncManga: (id) => syncs.push(id),
		});
		const viewExpectations: Array<[string, string]> = [
			["overview", "Top 3 phát hiện nổi bật"],
			["ecosystem", "Nghịch lý Công sức – Chất lượng (tách riêng Oneshot)"],
			["taste", "Forest Plot — Điểm co (Shrunk Mean)"],
			["synergy", "Ma trận kết hợp tag (Heatmap)"],
			["journey", "Tỉ lệ hoàn thành (%) theo độ dài series"],
			["creators", "Xếp hạng điểm co (Shrunk k=5) & CI95"],
			["consensus", "So sánh điểm cá nhân × Cộng đồng"],
			["quality", "Tần suất nhắc (%) theo khía cạnh & band điểm"],
			["actions", "Tùy chỉnh trọng số gợi ý (What-If v2)"],
		];
		for (const [view, headingText] of viewExpectations) {
			await page.goto(`/insights?view=${view}`, {
				waitUntil: "domcontentloaded",
			});
			await expect(page.getByText(headingText)).toBeVisible({
				timeout: 15_000,
			});
			await page.waitForTimeout(350);
			await assertUxInvariants(page, {
				label: `/insights?view=${view} (${testInfo.project.name})`,
			});
			await runAxeWcagCheck(
				page,
				`/insights?view=${view} (${testInfo.project.name})`,
				[["main"]],
			);
		}

		// Verify 1-click MangaDex sync on real metadata gap tab
		await page.goto("/insights?view=actions&queue=metadata_fix", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.getByText("Stale Conflict Title")).toBeVisible();
		await page
			.getByRole("button", { name: "Đồng bộ MangaDex" })
			.first()
			.click();
		await expect.poll(() => syncs.includes("m-conflict-1")).toBe(true);
	});

	test("7. Chart utilities: deep metric customization, fullscreen modal, and CSV controls work across views", async ({
		page,
	}, testInfo) => {
		await setupInsightsMocks(page);

		const ensureControlsOpen = async () => {
			if (testInfo.project.name === "mobile-chrome") {
				await page
					.getByRole("button", { name: "Mở rộng bộ lọc biểu đồ" })
					.click();
			}
		};

		// Taste: switch estimator, fullscreen modal, Escape close, Table mode & CSV button
		await page.goto("/insights?view=taste", { waitUntil: "domcontentloaded" });
		await expect(
			page.getByText("Forest Plot — Điểm co (Shrunk Mean)"),
		).toBeVisible();
		await ensureControlsOpen();
		await page.getByRole("combobox", { name: "Độ đo lường" }).click();
		await page.getByRole("option", { name: "Điểm TB thô (Raw Mean)" }).click();
		await expect(
			page.getByText("Forest Plot — Điểm TB thô (Raw Mean)"),
		).toBeVisible();
		await expect(
			page.getByRole("button", {
				name: "Xuất CSV Forest Plot — Điểm TB thô (Raw Mean)",
			}),
		).toBeVisible();

		await page
			.getByRole("button", { name: "Phóng to biểu đồ" })
			.first()
			.click();
		await expect(page.getByRole("dialog")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog")).toHaveCount(0);

		await page.getByRole("button", { name: "Bảng" }).first().click();
		await expect(
			page.getByRole("button", { name: "Biểu đồ" }).first(),
		).toBeVisible();

		// Ecosystem: switch prominence axis & rating metric
		await page.goto("/insights?view=ecosystem", {
			waitUntil: "domcontentloaded",
		});
		await expect(
			page.getByText("Nghịch lý Công sức – Chất lượng (tách riêng Oneshot)"),
		).toBeVisible();
		await ensureControlsOpen();
		await page.getByRole("combobox", { name: "Trục Prominence" }).click();
		await page.getByRole("option", { name: "Số tên phụ (alt_titles)" }).click();
		await expect(
			page.getByText("Tín hiệu độ phủ: Số tên phụ (alt_titles)"),
		).toBeVisible();
		await page.getByRole("combobox", { name: "Độ đo điểm hiển thị" }).click();
		await page.getByRole("option", { name: "Điểm co (Shrunk k=10)" }).click();
		await expect(
			page.getByText(
				"Điểm co (Shrunk k=10) và tỉ lệ hoàn thành theo mốc chia tùy chỉnh.",
			),
		).toBeVisible();

		// Creators: adjust minRated slider
		await page.goto("/insights?view=creators", {
			waitUntil: "domcontentloaded",
		});
		await expect(
			page.getByText("Xếp hạng điểm co (Shrunk k=5) & CI95"),
		).toBeVisible();
		await ensureControlsOpen();
		const minRatedSlider = page.getByRole("slider", {
			name: "Số tác phẩm đã chấm tối thiểu",
		});
		await minRatedSlider.focus();
		await page.keyboard.press("ArrowRight");
		await expect(
			page.getByText("Số tác phẩm đã chấm tối thiểu: 4"),
		).toBeVisible();

		// Consensus: adjust outlier threshold slider
		await page.goto("/insights?view=consensus", {
			waitUntil: "domcontentloaded",
		});
		await expect(
			page.getByText("So sánh điểm cá nhân × Cộng đồng"),
		).toBeVisible();
		await ensureControlsOpen();
		const gapSlider = page.getByRole("slider", {
			name: "Ngưỡng chênh lệch điểm",
		});
		await gapSlider.focus();
		await page.keyboard.press("ArrowRight");
		await expect(page.getByText("Ngưỡng lệch mạnh: |gap| ≥ 2.5")).toBeVisible();
	});

	test("8. End-user 1-click pipeline refresh, population cohort filter, and custom X-axis binning", async ({
		page,
	}, testInfo) => {
		await setupInsightsMocks(page);
		await page.goto("/insights?view=ecosystem", {
			waitUntil: "domcontentloaded",
		});

		await expect(
			page.getByText("Nghịch lý Công sức – Chất lượng (tách riêng Oneshot)"),
		).toBeVisible();
		await expect(page.getByText(/uv run/)).toHaveCount(0);

		// 1-click pipeline refresh transitions cleanly to succeeded without CLI
		await page.getByRole("button", { name: "Cập nhật dữ liệu ngay" }).click();
		await expect(page.getByText(/Hoàn tất|Đang cập nhật/).first()).toBeVisible({
			timeout: 10_000,
		});

		// Verify initial population count badge
		await expect(page.getByText("Đang xét: 5 / 5 manga")).toBeVisible();

		// Open population cohort filter panel (Sheet on mobile, collapsible on desktop)
		if (testInfo.project.name === "mobile-chrome") {
			await page.getByRole("button", { name: "Bộ lọc", exact: true }).click();
		} else {
			await page
				.getByRole("button", { name: /Nhóm đối tượng đang xét/ })
				.click();
		}
		await page
			.getByRole("combobox", { name: "Lọc trạng thái phát hành" })
			.click();
		await page.getByRole("option", { name: "Đã kết thúc (completed)" }).click();
		await page.getByRole("combobox", { name: "Lọc Oneshot" }).click();
		await page.getByRole("option", { name: "Bỏ Oneshot (chỉ Series)" }).click();
		if (testInfo.project.name === "mobile-chrome") {
			await page.keyboard.press("Escape");
		}
		await expect(page.getByText("Đang xét: 4 / 5 manga")).toBeVisible();

		// Switch back to unfiltered cohort so all chapter buckets (8, 28, 65) show
		if (testInfo.project.name === "mobile-chrome") {
			await page.getByRole("button", { name: /^Bộ lọc( \d+)?$/ }).click();
		}
		await page.getByRole("button", { name: "Xóa lọc đối tượng" }).click();
		if (testInfo.project.name === "mobile-chrome") {
			await page.keyboard.press("Escape");
		}
		await expect(page.getByText("Đang xét: 5 / 5 manga")).toBeVisible();

		// Customize X-axis breakpoints and switch Bar metric to manga count
		const cutInput = page.getByRole("textbox", { name: "Mốc chia trục X" });
		await cutInput.fill("10, 40, 100");
		await page.getByRole("combobox", { name: "Cột trục Y trái" }).click();
		await page.getByRole("option", { name: "Số lượng manga" }).click();

		// Switch primary chart to Table view and confirm custom buckets render
		await page.getByRole("button", { name: "Bảng" }).first().click();
		await expect(page.getByText("1–10 ch")).toBeVisible();
		await expect(page.getByText("11–40 ch")).toBeVisible();
		await expect(page.getByText("41–100 ch")).toBeVisible();
	});
});
