import { createRequire } from "node:module";
import { expect, type Page, type Route, test } from "@playwright/test";
import type {
	CoordMode,
	CurationPageDTO,
	ExtractedPageListItem,
	PageSetDTO,
	SelectionSpecV1,
	SemanticExportItem,
	SemanticJobDTO,
} from "../src/types/semantic";
import {
	buildPageRecordMock,
	buildSelectionPreviewMock,
	CAPABILITIES_MOCK,
	CHAPTERS_MOCK,
	CURATION_PAGES_MOCK,
	CURATION_SUMMARY_MOCK,
	GRID_PAGES_BY_MANGA,
	INITIAL_EXPORTS_MOCK,
	INITIAL_EXTRACTED_PAGES_MOCK,
	INITIAL_JOBS_MOCK,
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
	extraHitlItems?: boolean;
	gpuBusyAlert?: boolean;
}

async function setupSemanticMockRoutes(
	page: Page,
	options: MockSemanticEnvOptions = {},
) {
	const {
		semanticEnabled = true,
		failFirstCurationLoad = false,
		emptyCuration = false,
		extraHitlItems = false,
		gpuBusyAlert = false,
	} = options;

	let failedSummaryCount = 0;
	let failedPagesCount = 0;
	const curationPages: CurationPageDTO[] = structuredClone(CURATION_PAGES_MOCK);
	const pageSets: PageSetDTO[] = structuredClone(INITIAL_PAGE_SETS_MOCK);
	const jobs: SemanticJobDTO[] = structuredClone(INITIAL_JOBS_MOCK);
	const extractedPages: ExtractedPageListItem[] = structuredClone(
		INITIAL_EXTRACTED_PAGES_MOCK,
	);
	const exportsList: SemanticExportItem[] =
		structuredClone(INITIAL_EXPORTS_MOCK);
	let pageMarkedStale = false;
	let psiLocked = true;
	const hitlItems: Array<{
		item_id: string;
		page_uid: string;
		manga_id: string;
		chapter_id: string;
		stage_key: string;
		status: "open" | "resolved" | "rejected";
		priority: number;
		reason: string;
		qa_gate_tier: string;
		contradictions: Array<{
			claim_id?: string;
			code?: string;
			predicate?: string;
			object?: string;
		}>;
		quality?: {
			raw_conf?: number | null;
			calibrated_conf?: number | null;
			u_aleatoric?: number | null;
			u_epistemic?: number | null;
			qa_gate_tier?: string;
			flags?: string[];
		};
		claims: Array<{
			claim_id: string;
			subject_mark?: string;
			predicate: string;
			object: string;
			raw_conf?: number;
			calibrated_conf?: number | null;
			u_aleatoric?: number | null;
			u_epistemic?: number | null;
			status?: string;
			contradiction_code?: string;
		}>;
		speaker_links: Array<{
			bubble_mark?: string;
			speaker_mark?: string;
			speaker_entity_id?: string;
			addressee_mark?: string;
			confidence?: number;
			top_k?: Array<{ entity_id?: string; mark?: string; score?: number }>;
		}>;
		decision?: string;
		resolution_note?: string;
		undo_count?: number;
		last_undo?: {
			by?: string;
			reason?: string;
			at?: string;
			reverted_decision?: string;
		};
	}> = [
		{
			item_id: "hitl-e2e-1",
			page_uid: "p-hitl-e2e-1",
			manga_id: "m-1",
			chapter_id: "c-1",
			stage_key: "vlm.page",
			status: "open",
			priority: 1,
			reason: "vlm_hard_contradiction",
			qa_gate_tier: "T2_HITL",
			quality: {
				raw_conf: 0.72,
				calibrated_conf: 0.61,
				u_aleatoric: 0.21,
				u_epistemic: 0.14,
				qa_gate_tier: "T2_HITL",
			},
			contradictions: [
				{
					claim_id: "cl-1",
					code: "EMPTY_HANDS_WEAPON_CONTRADICTION",
					predicate: "holding",
					object: "katana",
				},
			],
			claims: [
				{
					claim_id: "cl-1",
					subject_mark: "C1",
					predicate: "holding",
					object: "katana",
					raw_conf: 0.72,
					calibrated_conf: 0.61,
					u_aleatoric: 0.21,
					u_epistemic: 0.14,
					status: "contradicted",
					contradiction_code: "EMPTY_HANDS_WEAPON_CONTRADICTION",
				},
			],
			speaker_links: [
				{
					bubble_mark: "B1",
					speaker_mark: "C1",
					speaker_entity_id: "ent-1",
					addressee_mark: "PAGE",
					confidence: 0.85,
					top_k: [
						{ mark: "C1", entity_id: "ent-1", score: 0.85 },
						{ mark: "C2", entity_id: "ent-2", score: 0.15 },
					],
				},
			],
			undo_count: 0,
		},
		...(extraHitlItems
			? [
					{
						item_id: "hitl-e2e-2",
						page_uid: "p-hitl-e2e-2",
						manga_id: "m-1",
						chapter_id: "c-1",
						stage_key: "vlm.page",
						status: "open" as const,
						priority: 2,
						reason: "low_grounding_confidence",
						qa_gate_tier: "T2_HITL",
						quality: {
							raw_conf: 0.58,
							calibrated_conf: 0.49,
							u_aleatoric: 0.34,
							u_epistemic: 0.28,
							qa_gate_tier: "T2_HITL",
						},
						contradictions: [],
						claims: [
							{
								claim_id: "cl-2",
								subject_mark: "C2",
								predicate: "action",
								object: "running",
								raw_conf: 0.58,
								calibrated_conf: 0.49,
								u_aleatoric: 0.34,
								u_epistemic: 0.28,
								status: "unverifiable",
							},
						],
						speaker_links: [],
						undo_count: 0,
					},
				]
			: []),
	];
	const overrideCalls: Array<{
		pageUid: string;
		body: Record<string, unknown>;
	}> = [];
	const labelCalls: Array<Record<string, unknown>> = [];
	const cancelCalls: string[] = [];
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

			// Phase 2: Jobs & SSE
			if (path === "/api/semantic/jobs") {
				if (req.method() === "GET") {
					return reply(route, { items: jobs, total: jobs.length });
				}
				if (req.method() === "POST") {
					const dryRun = parsedUrl.searchParams.get("dry_run") === "true";
					const body = (req.postDataJSON() ?? {}) as {
						name?: string;
						stages?: string[];
						options?: Record<string, unknown>;
					};
					const planned: SemanticJobDTO = {
						ok: true,
						dry_run: dryRun,
						job_id: dryRun ? "dry-run" : `job-e2e-${jobs.length + 1}`,
						name: body.name || "Job mới",
						state: "queued",
						options: body.options ?? {},
						stages_planned: [
							{
								key: "bun.assemble",
								reason: "required_by",
								mode: "exact",
								units_total: 3,
								units_reused: 1,
								units_to_compute: 2,
								est_seconds: 1.2,
								est_confidence: "prior",
							},
							{
								key: "vis.tone_motion",
								reason: "requested",
								mode: "exact",
								units_total: 3,
								units_reused: 0,
								units_to_compute: 3,
								est_seconds: 0.9,
								est_confidence: "prior",
							},
						],
						totals: {
							pages_selected: 3,
							pages_context: 0,
							units_total: 6,
							units_reused: 1,
							units_to_compute: 5,
						},
						progress: { done: 0, reused: 1, failed: 0, skipped: 0 },
					};
					if (!dryRun) {
						jobs.unshift(planned);
					}
					return reply(route, planned);
				}
			}

			const jobEventsMatch = /^\/api\/semantic\/jobs\/([^/]+)\/events$/.exec(
				path,
			);
			if (jobEventsMatch) {
				// Simulate SSE connection drop so `useSemanticJob` exercises automatic polling fallback (`10 §9` #4)
				return route.fulfill({ status: 502, body: "SSE closed" });
			}

			const jobCancelMatch = /^\/api\/semantic\/jobs\/([^/]+)\/cancel$/.exec(
				path,
			);
			if (jobCancelMatch && req.method() === "POST") {
				const jid = decodeURIComponent(jobCancelMatch[1]);
				cancelCalls.push(jid);
				const found = jobs.find((j) => j.job_id === jid);
				if (found) found.state = "cancelled";
				return reply(route, found ?? jobs[0]);
			}

			const jobDetailMatch = /^\/api\/semantic\/jobs\/([^/]+)$/.exec(path);
			if (jobDetailMatch && req.method() === "GET") {
				const jid = decodeURIComponent(jobDetailMatch[1]);
				const found = jobs.find((j) => j.job_id === jid) ?? jobs[0];
				return reply(route, found);
			}

			// Phase 2: Library & Page Record
			if (path === "/api/semantic/pages" && req.method() === "GET") {
				const staleFilter = parsedUrl.searchParams.get("is_stale");
				const items = extractedPages
					.map((it) => ({ ...it, is_stale: pageMarkedStale }))
					.filter((it) =>
						staleFilter === "true" ? it.is_stale === true : true,
					);
				return reply(route, {
					items,
					total: items.length,
					limit: 60,
					offset: 0,
				});
			}

			const recordMatch = /^\/api\/semantic\/pages\/([^/]+)\/record$/.exec(
				path,
			);
			if (recordMatch && req.method() === "GET") {
				const uid = decodeURIComponent(recordMatch[1]);
				const coords = (parsedUrl.searchParams.get("coords") ??
					"normalized") as CoordMode;
				return reply(route, buildPageRecordMock(uid, pageMarkedStale, coords));
			}

			if (
				path === "/api/semantic/features/invalidate" &&
				req.method() === "POST"
			) {
				pageMarkedStale = true;
				return reply(route, {
					ok: true,
					page_count: 1,
					invalidated_heads: 1,
				});
			}

			// Phase 3: Multi-modal search
			if (path === "/api/semantic/search" && req.method() === "POST") {
				return reply(route, {
					mode: "vector_similar",
					vector_table: "sf_vec__vis_tone_motion__v1",
					total: 1,
					hits: [
						{
							page_uid: "uid-frieren-1",
							manga_id: "manga-frieren",
							manga_title: "Frieren: Beyond Journey's End",
							chapter_id: "ch-fri-1",
							chapter_number: "1",
							page_number: 5,
							panel: "panel:0",
							score: 0.94,
							why: ["Tương đồng cosine (sf_vec__vis_tone_motion__v1) = 0.940"],
							matched_tags: ["monochrome"],
							snippet: null,
							thumb_url: INITIAL_EXTRACTED_PAGES_MOCK[0]?.thumb_url ?? null,
						},
					],
				});
			}

			// Phase 2: Exports
			if (path === "/api/semantic/exports") {
				if (req.method() === "GET") {
					return reply(route, {
						items: exportsList,
						total: exportsList.length,
					});
				}
				if (req.method() === "POST") {
					const body = (req.postDataJSON() ?? {}) as {
						coords?: CoordMode;
					};
					const createdExp: SemanticExportItem = {
						export_id: `exp-e2e-${exportsList.length + 1}`,
						source: { type: "page_set", set_id: "set-init-1" },
						format: "jsonl",
						coords: body.coords ?? "normalized",
						record_count: 3,
						files: [
							{
								name: "records.jsonl",
								sha256: "1234567890abcdef".repeat(4),
								bytes: 2048,
							},
							{
								name: "manifest.json",
								sha256: "abcdef1234567890".repeat(4),
								bytes: 512,
							},
						],
						manifest: {
							schema: "sf-export-manifest/1",
							git_commit: "deadbeef1234",
						},
						state: "completed",
						created_at: "2026-12-01T00:00:00Z",
						expires_at: "2026-12-15T00:00:00Z",
					};
					exportsList.unshift(createdExp);
					return reply(route, createdExp, 202);
				}
			}

			if (path === "/api/semantic/qa/summary") {
				return reply(route, {
					tier_counts: { T0_UNCALIBRATED: 12, HELD: 1, T2_HITL: 2 },
					publish_counts: {
						published: 12,
						held: 1,
						rejected: 0,
						superseded: 0,
					},
					hitl: {
						open: hitlItems.filter((x) => x.status === "open").length,
						resolved: hitlItems.filter((x) => x.status === "resolved").length,
						rejected: 0,
						max_open: 200,
						queue_overflow: false,
					},
					drift: {
						max_psi: psiLocked ? 0.31 : 0.04,
						publish_locked: psiLocked,
						lock_reason: psiLocked ? "PSI_DRIFT_LOCK" : null,
					},
					operational_metrics: {
						held_backlog: {
							open: hitlItems.filter((x) => x.status === "open").length,
							limit: 200,
							ratio: 0.01,
						},
						contradiction_rate: 0.08,
						calibration_coverage: 0.5,
						human_agreement_rate: 0.92,
					},
				});
			}

			if (path === "/api/semantic/metrics/stages" && req.method() === "GET") {
				const openCount = hitlItems.filter((x) => x.status === "open").length;
				const alerts = [
					...(psiLocked
						? [
								{
									code: "psi_drift",
									severity: "critical",
									title: "Lệch phân phối PSI",
									message: "PSI đạt 0.310 và đang khóa xuất bản tự động.",
									value: 0.31,
								},
							]
						: []),
					...(gpuBusyAlert
						? [
								{
									code: "gpu_busy",
									severity: "info",
									title: "GPU đang bận",
									message: "Khóa semantic GPU đang được giữ (worker-1:vlm).",
									value: true,
								},
							]
						: []),
				];
				return reply(route, {
					stages: {
						"vis.siglip2": {
							total_runs: 12,
							succeeded: 11,
							failed: 1,
							dlq: 0,
							reused: 8,
							reuse_rate: 0.4,
							escalated: 2,
							escalation_rate: 0.1667,
							failure_rate: 0.0833,
							p50_ms: 820,
							p95_ms: 1190,
						},
					},
					alerts,
					gpu_status: {
						busy: gpuBusyAlert,
						semantic_lock_held: gpuBusyAlert,
						holders: gpuBusyAlert ? ["worker-1:vlm"] : [],
						translation_busy: false,
					},
					open_hitl: openCount,
				});
			}

			if (path === "/api/semantic/qa/hitl") {
				const st = parsedUrl.searchParams.get("status");
				const rsn = parsedUrl.searchParams.get("reason");
				const byStatus = st
					? hitlItems.filter((x) => x.status === st)
					: hitlItems;
				const reasonMap = new Map<string, number>();
				for (const it of byStatus) {
					reasonMap.set(it.reason, (reasonMap.get(it.reason) ?? 0) + 1);
				}
				const reasons_available = Array.from(reasonMap.entries()).map(
					([reason, count]) => ({ reason, count }),
				);
				const filtered = rsn
					? byStatus.filter((x) => x.reason === rsn)
					: byStatus;
				return reply(route, {
					items: filtered,
					total: filtered.length,
					open_count: hitlItems.filter((x) => x.status === "open").length,
					max_open: 200,
					queue_overflow: false,
					queue_overflow_count: 0,
					reasons_available,
				});
			}

			if (
				path.startsWith("/api/semantic/qa/hitl/") &&
				path.endsWith("/resolve") &&
				req.method() === "POST"
			) {
				const parts = path.split("/");
				const itemId = decodeURIComponent(parts[parts.length - 2] ?? "");
				const body = (req.postDataJSON() ?? {}) as {
					decision?: string;
					note?: string;
				};
				const target = hitlItems.find((x) => x.item_id === itemId);
				if (target) {
					target.status = body.decision === "reject" ? "rejected" : "resolved";
					target.decision = body.decision;
					target.resolution_note = body.note;
				}
				return reply(route, target ?? {});
			}

			if (
				path.startsWith("/api/semantic/qa/hitl/") &&
				path.endsWith("/undo") &&
				req.method() === "POST"
			) {
				const parts = path.split("/");
				const itemId = decodeURIComponent(parts[parts.length - 2] ?? "");
				const body = (req.postDataJSON() ?? {}) as { reason?: string };
				const target = hitlItems.find((x) => x.item_id === itemId);
				if (target) {
					const prevDecision = target.decision ?? target.status;
					target.status = "open";
					target.decision = undefined;
					target.resolution_note = undefined;
					target.undo_count = (target.undo_count ?? 0) + 1;
					target.last_undo = {
						by: "reviewer",
						reason: body.reason ?? "",
						at: "2026-12-06T12:00:00Z",
						reverted_decision: prevDecision,
					};
				}
				return reply(route, target ?? {});
			}

			if (path === "/api/semantic/qa/calibration") {
				return reply(route, { tables: [], total: 0 });
			}

			if (path === "/api/semantic/qa/drift") {
				return reply(route, {
					snapshots: [
						{
							stage_key: "ctx.tags",
							psi: psiLocked ? 0.31 : 0.04,
							status: psiLocked ? "critical_drift" : "stable",
							locked: psiLocked,
							window_end: "2026-12-03T00:00:00Z",
						},
					],
					total: 1,
					publish_locked: psiLocked,
				});
			}

			if (path === "/api/semantic/qa/publish-hold" && req.method() === "POST") {
				const body = (req.postDataJSON() ?? {}) as {
					action?: string;
					reason?: string;
				};
				psiLocked = body.action === "lock";
				return reply(route, {
					publish_locked: psiLocked,
					reason: body.reason ?? "",
					action: body.action ?? "override",
				});
			}

			if (path === "/api/semantic/graph/characters") {
				return reply(route, {
					items: [
						{
							node_id: "char:c-1:char_1",
							node_type: "character",
							label: "char_1",
							manga_id: "m-1",
							chapter_id: "c-1",
							page_uids: ["p-e2e-1"],
							members: ["ent-1"],
						},
					],
					total: 1,
				});
			}

			if (path === "/api/semantic/graph/neighbors") {
				return reply(route, {
					center: "char:c-1:char_1",
					hops: 1,
					nodes: [
						{
							node_id: "char:c-1:char_1",
							node_type: "character",
							label: "char_1",
						},
						{
							node_id: "concept:katana",
							node_type: "concept",
							label: "katana",
						},
					],
					edges: [
						{
							edge_id: "ed-e2e-1",
							src_id: "char:c-1:char_1",
							dst_id: "concept:katana",
							relation: "holding",
							page_uid: "p-e2e-1",
							order_index: 0,
						},
					],
				});
			}

			return reply(route, {});
		},
	);

	return {
		getOverrideCalls: () => overrideCalls,
		getLabelCalls: () => labelCalls,
		getScanCalls: () => scanCalls,
		getPageSets: () => pageSets,
		getCancelCalls: () => cancelCalls,
	};
}

async function openSemanticLab(page: Page, urlPath: string) {
	await page.goto(urlPath);
	await expect(
		page.getByRole("status", { name: "Đang tải trang..." }),
	).toHaveCount(0, { timeout: 15000 });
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
		await openSemanticLab(page, "/semantic-lab");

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
		await openSemanticLab(page, "/semantic-lab");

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
		await openSemanticLab(page, "/semantic-lab");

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
		await openSemanticLab(page, "/semantic-lab?tab=review");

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
		await openSemanticLab(page, "/semantic-lab?tab=select");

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

test.describe("Semantic Lab Phase 2 (Extract, Runs SSE+Polling, Library SVG Overlay, Exports, A11y & Responsive)", () => {
	test("validates Tab 3 disabled unavailable stage + reason popover, auto-dependencies, Gemini confirm gate, dry-run & job start -> Tab 4 SSE fallback & cancel", async ({
		page,
	}) => {
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
		});
		await openSemanticLab(page, "/semantic-lab?tab=extract");

		// 1. Unavailable stage (`vis.siglip2`) must be disabled and expose reason popover
		const siglipCheckbox = page.locator("#stage-pick-vis\\.siglip2");
		await expect(siglipCheckbox).toBeDisabled({ timeout: 10000 });
		await page
			.getByRole("button", {
				name: "Xem lý do trạng thái của vis.siglip2",
			})
			.click();
		await expect(
			page.getByText("model_not_verified:siglip2_so400m_naflex"),
		).toBeVisible();
		await page.keyboard.press("Escape");

		// 2. Clear all, then pick `vis.tone_motion` -> `bun.assemble` auto-locks as required dependency
		await page.getByRole("button", { name: "Bỏ chọn hết" }).click();
		await page.locator("#stage-pick-vis\\.tone_motion").click();
		await expect(
			page.getByText("Bắt buộc bởi vis.tone_motion").first(),
		).toBeVisible();
		await expect(page.locator("#stage-pick-bun\\.assemble")).toBeDisabled();

		// 3. Gemini VLM backend requires explicit external upload confirmation before starting
		await page.getByLabel("Chọn Backend VLM").click();
		await page
			.getByRole("option", { name: "Gemini API ngoài (cần xác nhận)" })
			.click();
		const startBtn = page.getByRole("button", { name: "Bắt đầu trích xuất" });
		await expect(startBtn).toBeDisabled();
		await page.locator("#opt-external-vlm-confirm").click();
		await expect(startBtn).toBeEnabled();

		// 4. Dry-run preview renders planned stage table
		await page.getByRole("button", { name: "Xem kế hoạch (Dry-Run)" }).click();
		await expect(page.getByText("Tái sử dụng: 1")).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		// 5. Launch job -> redirects to Tab 4 (`Runs`) where SSE drop activates polling fallback & cancel works
		await startBtn.click();
		await expect(page.getByText("ID: job-e2e-2")).toBeVisible({
			timeout: 10000,
		});
		await expect(
			page.getByText(
				"Luồng SSE tạm gián đoạn — đã tự động chuyển sang chế độ hỏi vòng (polling) mỗi 2.5 giây.",
			),
		).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		await page.getByRole("button", { name: "Hủy job" }).click();
		await expect.poll(() => tracker.getCancelCalls().length).toBe(1);
	});

	test("renders Tab 5 SVG overlay toggles, stale invalidation & Tab 7 JSONL export with zero overflow", async ({
		page,
	}) => {
		await setupSemanticMockRoutes(page, { semanticEnabled: true });
		await openSemanticLab(page, "/semantic-lab?tab=library");

		const svgOverlay = page.getByRole("img", {
			name: "Lớp phủ cấu trúc ngữ nghĩa của trang",
		});
		await expect(svgOverlay).toBeVisible({ timeout: 10000 });
		await expect(svgOverlay.locator("rect")).toHaveCount(2); // 1 panel + 1 text
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		// Toggle off Panels -> only text rect remains
		await page.locator("#ov-show-panels").click();
		await expect(svgOverlay.locator("rect")).toHaveCount(1);

		// Mark features stale -> updates badge to `Cũ`
		await page.getByRole("button", { name: "Đánh dấu cũ" }).click();
		await expect(
			page.getByText("Cũ (manual_marked_stale_from_ui)"),
		).toBeVisible();

		// Similarity search + side-by-side compare (`SF-306`)
		await page.getByRole("button", { name: "Tìm trang giống" }).click();
		await expect(page.getByText("Kết quả tìm kiếm (1)")).toBeVisible();
		await expect(page.getByText("94.0%")).toBeVisible();
		await page.getByRole("button", { name: "So sánh" }).first().click();
		await expect(page.getByText("So sánh hai trang song song")).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);
		await page.getByRole("button", { name: "Đóng chế độ so sánh" }).click();

		// Navigate to Tab 7 (`Exports`) and create JSONL + manifest package
		await expect(page.getByText("Cụm nhân vật (1)")).toBeVisible();
		await expect(page.getByText("concept:katana")).toBeVisible();
		await page.getByRole("tab", { name: "7. Xuất dữ liệu" }).click();
		await assertNoHorizontalOverflowAndAccessibleControls(page);
		await page.getByRole("button", { name: "Tạo gói xuất bản" }).click();
		await expect(page.getByText("exp-e2e-1")).toBeVisible();
		await expect(page.getByText(/records\.jsonl/)).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);
	});

	test("renders Tab 6 QA Overview, PSI lock override, and HITL claim editor with keyboard shortcuts", async ({
		page,
	}) => {
		await setupSemanticMockRoutes(page, { semanticEnabled: true });
		await openSemanticLab(page, "/semantic-lab?tab=review");

		await expect(
			page.getByText("Khóa xuất bản do lệch phân phối PSI"),
		).toBeVisible({
			timeout: 10000,
		});
		await expect(page.getByText("p-hitl-e2e-1").first()).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		// Override PSI publish lock via dialog
		await page.getByRole("button", { name: "Xuất bản dù sao" }).click();
		await page
			.locator("#psi-override-reason")
			.fill("Đã xác minh batch thử nghiệm");
		await page
			.getByRole("button", { name: "Xác nhận Xuất bản dù sao" })
			.click();
		await expect(
			page.getByText("Khóa xuất bản do lệch phân phối PSI"),
		).toHaveCount(0);

		// Accept open HITL item with button
		await page.getByRole("button", { name: "Chấp nhận (A)" }).click();
		await expect(
			page.getByText(
				"Không có mục nào trong hàng đợi duyệt chất lượng hiện tại.",
			),
		).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);
	});

	test("keeps MangaReaderPage semantic overlay off by default (0 semantic calls) and loads on toggle (SF-609)", async ({
		page,
	}) => {
		let semanticCalls = 0;
		await setupSemanticMockRoutes(page, { semanticEnabled: true });
		await page.route("**/api/semantic/**", async (route) => {
			semanticCalls += 1;
			await route.fallback();
		});
		await page.route("**/api/manga/m1", (route) =>
			reply(route, { id: "m1", title: "Mock Manga" }),
		);
		await page.route("**/api/manga/m1/chapters*", (route) =>
			reply(route, [
				{
					id: "ch1",
					chapter_number: "1",
					title: "First Chapter",
					pages: [],
				},
			]),
		);
		await page.route("**/api/chapters/ch1*", (route) =>
			reply(route, {
				id: "ch1",
				manga_id: "m1",
				chapter_number: "1",
				title: "First Chapter",
				pages: [
					{
						page_number: 1,
						page_uid: "uid-ext-1",
						image_url:
							"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
					},
				],
			}),
		);
		await page.route("**/api/manga/m1/reading-progress*", (route) =>
			reply(route, { ok: true }),
		);
		await page.route("**/api/translation/**", (route) => reply(route, {}));
		await page.route("**/api/translation/capabilities*", (route) =>
			reply(route, { available: false, reason: "mock" }),
		);
		await page.route("**/api/translation/bindings/*", (route) =>
			reply(route, { chapter_id: "ch1", bindings: [] }),
		);
		await page.route("**/api/translation/jobs*", (route) => reply(route, []));
		await page.route("**/api/translation/profiles*", (route) =>
			reply(route, []),
		);

		await page.goto("/manga/m1/read/ch1");
		await expect(
			page.getByTitle("Cài đặt đọc truyện (MangaDex Reader Settings)"),
		).toBeVisible({ timeout: 10000 });
		expect(semanticCalls).toBe(0);

		await page
			.getByTitle("Cài đặt đọc truyện (MangaDex Reader Settings)")
			.click();
		const toggle = page.getByTestId("semantic-overlay-toggle");
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		expect(semanticCalls).toBe(0);

		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-checked", "true");
		await expect(page.getByTestId("semantic-overlay-body")).toBeVisible({
			timeout: 10000,
		});
		expect(semanticCalls).toBe(1);
		await expect(page.getByText("1 panel")).toBeVisible();
		const readerA11yOk = await page.evaluate(() => {
			const noOverflow =
				document.documentElement.scrollWidth <= window.innerWidth + 1;
			const overlay = document.querySelector(
				'[data-testid="reader-semantic-overlay"]',
			);
			const controls = overlay
				? Array.from(overlay.querySelectorAll("button, a"))
				: [];
			const labeled = controls.every((el) => {
				const txt = (el.textContent || "").trim();
				const aria = (el.getAttribute("aria-label") || "").trim();
				return Boolean(txt || aria);
			});
			return noOverflow && Boolean(overlay) && labeled;
		});
		expect(readerA11yOk).toBe(true);
	});

	test("keeps SemanticLabPage tablist expanded without clipping triggers or overlapping tabpanel content", async ({
		page,
	}) => {
		await setupSemanticMockRoutes(page, { semanticEnabled: true });
		await openSemanticLab(page, "/semantic-lab?tab=curation");

		const tablist = page.getByRole("tablist");
		const tabpanel = page.getByRole("tabpanel");
		await expect(tablist).toBeVisible();
		await expect(tabpanel).toBeVisible();

		const geometry = await page.evaluate(() => {
			const listEl = document.querySelector('[role="tablist"]');
			const panelEl = document.querySelector('[role="tabpanel"]');
			if (!listEl || !panelEl) return null;
			const listRect = listEl.getBoundingClientRect();
			const panelRect = panelEl.getBoundingClientRect();
			const tabs = Array.from(listEl.querySelectorAll('[role="tab"]')).map(
				(el) => {
					const r = el.getBoundingClientRect();
					return { top: r.top, bottom: r.bottom };
				},
			);
			return {
				listTop: listRect.top,
				listBottom: listRect.bottom,
				panelTop: panelRect.top,
				tabs,
			};
		});

		expect(geometry).not.toBeNull();
		if (geometry) {
			expect(geometry.tabs.length).toBe(7);
			for (const t of geometry.tabs) {
				expect(t.top).toBeGreaterThanOrEqual(geometry.listTop - 1);
				expect(t.bottom).toBeLessThanOrEqual(geometry.listBottom + 1);
			}
			expect(geometry.panelTop).toBeGreaterThanOrEqual(geometry.listBottom - 1);
		}
	});

	test("supports UP-08 HITL reason filter, Top-K speakers, uncertainty badges, J/K/U undo & UP-09 alerts/metrics", async ({
		page,
	}) => {
		await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
			extraHitlItems: true,
			gpuBusyAlert: true,
		});
		await openSemanticLab(page, "/semantic-lab?tab=review");

		await expect(page.getByText(/Trần hàng đợi HITL: 2 \/ 200/)).toBeVisible({
			timeout: 10000,
		});
		await expect(page.getByText(/u_aleatoric 0\.210/)).toBeVisible();

		// One-click Top-K candidate speaker assignment (`C2`)
		await page.getByRole("button", { name: /#2 C2/ }).click();
		await expect(page.locator("#spk-ent-0")).toHaveValue("C2");

		// J/K keyboard navigation moves selection cleanly
		await page.keyboard.press("j");
		await expect(
			page
				.getByRole("heading", { name: /p-hitl-e2e-2/ })
				.or(page.getByText(/Chi tiết duyệt:\s*p-hitl-e2e-2/)),
		).toBeVisible();
		await page.keyboard.press("k");
		await expect(
			page.getByText(/Chi tiết duyệt:\s*p-hitl-e2e-1/),
		).toBeVisible();

		// Reason filter dropdown narrows queue to low_grounding_confidence
		await page.getByLabel("Lọc theo lý do giữ HITL").click();
		await page
			.getByRole("option", { name: /low_grounding_confidence/ })
			.click();
		await expect(
			page.getByText(/Chi tiết duyệt:\s*p-hitl-e2e-2/),
		).toBeVisible();

		// Reset reason filter, accept p-hitl-e2e-1, then switch to resolved & Undo (`U`)
		await page.getByLabel("Lọc theo lý do giữ HITL").click();
		await page.getByRole("option", { name: "Tất cả lý do" }).click();
		await page.getByRole("button", { name: "Chấp nhận (A)" }).click();

		await page.getByLabel("Lọc trạng thái hàng đợi HITL").click();
		await page.getByRole("option", { name: "Đã duyệt (resolved)" }).click();
		await expect(
			page.getByRole("button", { name: "Hoàn tác duyệt (U)" }),
		).toBeVisible();
		await page.getByRole("button", { name: "Hoàn tác duyệt (U)" }).click();

		await page.getByLabel("Lọc trạng thái hàng đợi HITL").click();
		await page.getByRole("option", { name: "Chờ duyệt (open)" }).click();
		await expect(page.getByText("Hoàn tác ×1")).toBeVisible();

		// Check UP-09 alerts + /metrics/stages table in RunsTab
		await page.getByRole("tab", { name: "4. Tiến trình" }).click();
		await expect(page.getByText("Lệch phân phối PSI:")).toBeVisible();
		await expect(page.getByText("GPU đang bận:")).toBeVisible();
		await expect(
			page.getByText("Chỉ số vận hành Stage (/metrics/stages)"),
		).toBeVisible();
		await expect(page.getByText("8 (40%)")).toBeVisible();
	});

	test("passes axe-core WCAG AA (0 serious/critical violations) across all Semantic Lab tabs", async ({
		page,
	}, testInfo) => {
		test.setTimeout(90_000);
		const reqFromPkg = createRequire(
			new URL("../package.json", import.meta.url),
		);
		const cliPkg = reqFromPkg.resolve("@axe-core/cli/package.json");
		const axePath = createRequire(cliPkg).resolve("axe-core/axe.min.js");

		const tabQueries = [
			"curation",
			"select",
			"extract",
			"runs",
			"library",
			"review",
			"exports",
		];

		await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
			extraHitlItems: true,
			gpuBusyAlert: true,
		});

		const allViolations: Array<{
			tab: string;
			id: string;
			impact?: string;
			targets: string[];
			summary?: string;
		}> = [];

		for (const tab of tabQueries) {
			await openSemanticLab(page, `/semantic-lab?tab=${tab}`);
			await expect(page.getByRole("tabpanel")).toBeVisible();
			await expect(
				page.locator('[role="status"][aria-label*="Đang tải"]'),
			).toHaveCount(0, { timeout: 10000 });
			await expect(
				page.locator('[role="tabpanel"] [data-slot="skeleton"]'),
			).toHaveCount(0, {
				timeout: 10000,
			});
			if (tab === "library") {
				const markStaleBtn = page.getByRole("button", { name: "Đánh dấu cũ" });
				const exportJsonBtn = page.getByRole("button", {
					name: "JSON",
					exact: true,
				});
				await expect(markStaleBtn).toBeEnabled({ timeout: 10000 });
				await expect(exportJsonBtn).toBeEnabled({ timeout: 10000 });
				await expect
					.poll(async () =>
						Promise.all([
							markStaleBtn.evaluate((el) => getComputedStyle(el).opacity),
							exportJsonBtn.evaluate((el) => getComputedStyle(el).opacity),
						]),
					)
					.toEqual(["1", "1"]);
			} else if (tab === "runs") {
				await expect(page.getByText(/\/metrics\/stages/)).toBeVisible({
					timeout: 10000,
				});
			}
			await page.evaluate(
				() =>
					new Promise<void>((resolve) =>
						requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
					),
			);
			await page.addScriptTag({ path: axePath });
			const audit = await page.evaluate(async () => {
				const w = window as unknown as {
					axe: {
						run: (
							ctx?: Element | Document,
							opts?: Record<string, unknown>,
						) => Promise<{
							violations: Array<{
								id: string;
								impact?: string;
								description: string;
								nodes: Array<{
									html: string;
									target: string[];
									failureSummary?: string;
								}>;
							}>;
						}>;
					};
				};
				// Wait for finite CSS transitions to finish so opacity fades don't skew computed contrast
				await Promise.all(
					document
						.getAnimations()
						.filter(
							(a) =>
								a.effect?.getComputedTiming().iterations !==
								Number.POSITIVE_INFINITY,
						)
						.map((a) => a.finished.catch(() => undefined)),
				);
				// Scope to SemanticLabPage's `main` container (excludes shared `Layout.tsx` sidebar pill outside Semantic Lab scope).
				const root = document.querySelector("main") ?? document;
				const res = await w.axe.run(root, {
					runOnly: {
						type: "tag",
						values: ["wcag2a", "wcag2aa", "wcag21aa"],
					},
				});
				return res.violations
					.filter((v) => v.impact === "serious" || v.impact === "critical")
					.map((v) => ({
						id: v.id,
						impact: v.impact,
						targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
						html: v.nodes[0]?.html?.slice(0, 220),
						summary: v.nodes[0]?.failureSummary,
					}));
			});
			for (const v of audit) {
				allViolations.push({ tab, ...v });
			}
		}

		expect(
			allViolations,
			`axe-core found serious/critical violations in ${testInfo.project.name}: ${JSON.stringify(allViolations)}`,
		).toEqual([]);
	});
});
