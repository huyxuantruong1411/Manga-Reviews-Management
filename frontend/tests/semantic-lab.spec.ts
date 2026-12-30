import { createRequire } from "node:module";
import { expect, type Page, type Route, test } from "@playwright/test";
import type {
	CoordMode,
	CurationPageDTO,
	ExportFormat,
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
	let semanticEnabledState = semanticEnabled;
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
	const settingsSaves: Array<Record<string, unknown>> = [];
	const qaPolicySaves: Array<Record<string, unknown>> = [];
	const opsTaskCalls: Array<{
		kind: string;
		params?: Record<string, unknown>;
	}> = [];
	const calibrationFits: Array<Record<string, unknown>> = [];
	const driftChecks: Array<Record<string, unknown>> = [];
	const goldenBuildCalls: Array<Record<string, unknown>> = [];
	const goldenLabelCalls: Array<Record<string, unknown>> = [];

	let guiSettingsState = {
		enabled: semanticEnabledState,
		profile: "gpu6",
		runtime_python_path: "",
		runtime_keep_warm: true,
		runtime_idle_ttl_s: 300,
		auto_start_worker: false,
		models_dir: "semantic_models",
		lance_dir: "semantic_lancedb",
		artifact_prefix: "semantic",
		allow_noncommercial_models: false,
		allow_cpu_slow: false,
		vlm_backend: "off",
		vlm_allow_external_upload: false,
		vlm_max_pages_per_job: 50,
		vlm_gemini_model: "gemini-2.5-flash",
		vlm_ollama_url: "",
		vlm_ollama_model: "qwen2.5-vl:7b",
		vlm_openai_base_url: "http://127.0.0.1:8001/v1",
		vlm_openai_model: "Qwen/Qwen2.5-VL-7B-Instruct",
		max_pages_per_job: 2000,
		max_pages_per_set: 5000,
		confirm_pages: 50,
		gpu_concurrency: 1,
		gpu_lock_timeout_s: 30,
		cpu_concurrency: 0,
		respect_translation_gpu: true,
		lease_seconds_cpu: 120,
		lease_seconds_gpu: 300,
		staged_ttl_min: 180,
		artifact_warn_gb: 20,
		auto_curate_on_import: true,
		hitl_max_open: 200,
		thresholds_file: "",
		qa_policy_file: "",
		export_ttl_days: 14,
		qa_enabled: true,
		psi_lock_enabled: true,
		has_gemini_api_key: false,
		gemini_api_key_hint: "",
		has_vlm_openai_api_key: false,
		vlm_openai_api_key_hint: "",
		env_file_exists: true,
		updated_at: null as string | null,
	};

	let workerRunning = false;
	const opsTasksState: Array<Record<string, unknown>> = [];
	let qaPolicyState: Record<string, unknown> = {
		version: 1,
		routing: {
			hitl_max_open: 50,
			t1_min_conf: 0.85,
			t2_min_conf: 0.65,
			high_aleatoric_u: 0.35,
			high_epistemic_u: 0.25,
		},
		consistency: { block_hard_contradiction: true, max_warn_ratio: 0.25 },
		psi: {
			bins: 10,
			warn_threshold: 0.1,
			lock_threshold: 0.25,
			min_samples: 20,
		},
		golden: {
			target_n: 300,
			unseen_author_ratio: 0.2,
			seed: 42,
			min_kappa: 0.7,
		},
		calibration: { default_method: "temperature", min_samples: 30 },
		semantic_entropy: { samples: 3, warn_threshold: 0.6 },
		grounding: { min_overlap: 0.5 },
		crc: { alpha: 0.1 },
	};
	const modelsCatalogState = [
		{
			model_key: "wd_swinv2_v3",
			hf_id: "SmilingWolf/wd-swinv2-tagger-v3",
			license: "Apache-2.0",
			license_class: "permissive",
			requires_noncommercial_flag: false,
			vram_mb_fp16: 1200,
			dim: null,
			tasks: ["tagging"],
			source_url: "https://huggingface.co/SmilingWolf/wd-swinv2-tagger-v3",
			notes: "Tagger anime/manga mở",
			stages: ["ctx.tags"],
			status: "verified",
			allowed_by_policy: true,
			policy_reason: "OK",
			revision: "a".repeat(40),
			weights_sha256: "b".repeat(64),
			verified_at: "2026-12-01T00:00:00Z",
			disk_mb: 446.2,
			vram_fit: {
				execution_mode: "gpu",
				fits_vram: true,
				required_vram_mb: 1200,
				free_vram_mb: 5500,
			},
		},
		{
			model_key: "magi_v2",
			hf_id: "ragavsachdeva/magi",
			license: "CC-BY-NC-4.0",
			license_class: "noncommercial",
			requires_noncommercial_flag: true,
			vram_mb_fp16: 2400,
			dim: null,
			tasks: ["panels", "bubbles", "speakers"],
			source_url: "https://huggingface.co/ragavsachdeva/magi",
			notes: "Chỉ nghiên cứu phi thương mại",
			stages: ["struct.panels", "struct.bubbles", "story.speakers"],
			status: "not_installed",
			allowed_by_policy: false,
			policy_reason: "Cần bật Cho phép model phi thương mại (NC)",
			revision: "",
			weights_sha256: "",
			verified_at: null,
			disk_mb: 0,
			vram_fit: {
				execution_mode: "gpu",
				fits_vram: true,
				required_vram_mb: 2400,
				free_vram_mb: 5500,
			},
		},
	];
	const goldenLabelsState: Array<Record<string, unknown>> = [];
	let goldenSplitState: Record<string, unknown> | null = {
		split_id: "gold-e2e-1",
		population_size: 50,
		target_n: 300,
		selected_pages: [
			{
				page_uid: "uid-csm-1",
				manga_id: "manga-csm",
				chapter_id: "ch-csm-1",
				stratum: "standard",
				split: "evaluation",
			},
		],
		unseen_authors: ["Fujimoto Tatsuki"],
		seed: 42,
		persisted: true,
		created_at: "2026-12-01T00:00:00Z",
	};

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
			if (path === "/api/tags" || path === "/api/tags/") {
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

			const mangaByIdMatch = /^\/api\/manga\/([^/]+)$/.exec(path);
			if (mangaByIdMatch) {
				const mid = decodeURIComponent(mangaByIdMatch[1]);
				const found = MANGAS_MOCK.find((m) => m.id === mid);
				return found
					? reply(route, {
							_id: found.id,
							id: found.id,
							title: found.title,
							original_language: found.original_language ?? "ja",
						})
					: reply(route, { detail: "Not found" }, 404);
			}

			const chapMatch = /^\/api\/manga\/([^/]+)\/chapters$/.exec(path);
			if (chapMatch) {
				const chapters = CHAPTERS_MOCK[chapMatch[1]] ?? [];
				return reply(route, { chapters, total: chapters.length });
			}

			if (path === "/api/semantic/capabilities") {
				if (!semanticEnabledState) {
					return reply(
						route,
						{ detail: { code: "SEMANTIC_DISABLED", message: "Disabled" } },
						503,
					);
				}
				return reply(route, CAPABILITIES_MOCK);
			}

			if (path === "/api/semantic/settings") {
				if (req.method() === "GET") {
					return reply(route, {
						...guiSettingsState,
						enabled: semanticEnabledState,
					});
				}
				if (req.method() === "PUT") {
					const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
					settingsSaves.push(body);
					const {
						gemini_api_key,
						vlm_openai_api_key,
						persist_to_env: _pte,
						actor: _actor,
						...rest
					} = body;
					guiSettingsState = {
						...guiSettingsState,
						...rest,
						updated_at: "2026-12-07T02:00:00Z",
					};
					if (typeof body.enabled === "boolean") {
						semanticEnabledState = body.enabled;
						guiSettingsState.enabled = body.enabled;
					}
					if (typeof gemini_api_key === "string") {
						if (gemini_api_key === "") {
							guiSettingsState.has_gemini_api_key = false;
							guiSettingsState.gemini_api_key_hint = "";
						} else {
							guiSettingsState.has_gemini_api_key = true;
							guiSettingsState.gemini_api_key_hint = `${gemini_api_key.slice(0, 4)}...${gemini_api_key.slice(-4)}`;
						}
					}
					if (typeof vlm_openai_api_key === "string") {
						if (vlm_openai_api_key === "") {
							guiSettingsState.has_vlm_openai_api_key = false;
							guiSettingsState.vlm_openai_api_key_hint = "";
						} else {
							guiSettingsState.has_vlm_openai_api_key = true;
							guiSettingsState.vlm_openai_api_key_hint = `${vlm_openai_api_key.slice(0, 4)}...${vlm_openai_api_key.slice(-4)}`;
						}
					}
					return reply(route, guiSettingsState);
				}
			}

			if (path === "/api/semantic/settings/reset" && req.method() === "POST") {
				guiSettingsState = {
					...guiSettingsState,
					confirm_pages: 50,
					vlm_backend: "off",
					vlm_allow_external_upload: false,
					allow_noncommercial_models: false,
					updated_at: "2026-12-07T02:05:00Z",
				};
				return reply(route, guiSettingsState);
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

			if (
				path === "/api/semantic/pages/summary-by-manga" &&
				req.method() === "GET"
			) {
				const byManga = new Map<
					string,
					{
						manga_id: string;
						manga_title: string;
						total_pages: number;
						stale_pages: number;
						updated_at: string;
						chapters: Array<{
							chapter_id: string;
							chapter_number: string;
							page_count: number;
							stale_pages: number;
							page_uids: string[];
						}>;
					}
				>();
				for (const item of extractedPages) {
					let entry = byManga.get(item.manga_id);
					if (!entry) {
						entry = {
							manga_id: item.manga_id,
							manga_title: item.manga_title || item.manga_id,
							total_pages: 0,
							stale_pages: 0,
							updated_at: item.updated_at,
							chapters: [],
						};
						byManga.set(item.manga_id, entry);
					}
					entry.total_pages += 1;
					if (item.is_stale || pageMarkedStale) entry.stale_pages += 1;
					let ch = entry.chapters.find((c) => c.chapter_id === item.chapter_id);
					if (!ch) {
						ch = {
							chapter_id: item.chapter_id,
							chapter_number: item.chapter_number,
							page_count: 0,
							stale_pages: 0,
							page_uids: [],
						};
						entry.chapters.push(ch);
					}
					ch.page_count += 1;
					ch.page_uids.push(item.page_uid);
				}
				const items = Array.from(byManga.values());
				return reply(route, {
					items,
					total_mangas: items.length,
					total_pages: extractedPages.length,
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
						format?: ExportFormat;
						compact?: boolean;
						note?: string;
					};
					const now = new Date();
					const expAt = new Date(now.getTime() + 14 * 86_400_000);
					const cleanNote = (body.note ?? "").trim() || null;
					const createdExp: SemanticExportItem = {
						export_id: `exp-e2e-${exportsList.length + 1}`,
						source: {
							type: "page_set",
							set_id: "set-init-1",
							name: "CSM Test Set",
						},
						source_label: "CSM Test Set",
						manga_titles: ["Chainsaw Man"],
						format: body.format ?? "jsonl",
						coords: body.coords ?? "normalized",
						compact: Boolean(body.compact),
						record_count: 3,
						requested_count: 3,
						missing_count: 0,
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
						total_bytes: 2560,
						manifest: {
							schema: "sf-export-manifest/1",
							git_commit: "deadbeef1234",
							compact: Boolean(body.compact),
							note: cleanNote,
						},
						note: cleanNote,
						error: null,
						state: "completed",
						effective_state: "completed",
						is_expired: false,
						created_at: now.toISOString(),
						updated_at: now.toISOString(),
						expires_at: expAt.toISOString(),
					};
					exportsList.unshift(createdExp);
					return reply(route, createdExp, 202);
				}
			}

			if (
				path.startsWith("/api/semantic/exports/") &&
				path.endsWith("/dq-report") &&
				(req.method() === "POST" || req.method() === "GET")
			) {
				const exportId = decodeURIComponent(
					path.slice("/api/semantic/exports/".length, -"/dq-report".length),
				);
				const found = exportsList.find((x) => x.export_id === exportId);
				if (!found) {
					return reply(
						route,
						{ error: { code: "EXPORT_NOT_FOUND", message: "Not found" } },
						404,
					);
				}
				const report = {
					schema: "sf-dq-report/1",
					export_id: exportId,
					generated_at: new Date().toISOString(),
					record_count: found.record_count,
					summary: {
						pass: 15,
						warn: 0,
						fail: 0,
						total: 15,
						overall_status: "PASS" as const,
					},
					results: [
						{
							code: "DQ-01",
							title: "Số khung/trang (median)",
							value: 5.0,
							status: "PASS" as const,
							detail: "min=2 max=8; layout_backend=['manga109_yolo']",
							remediation: null,
						},
					],
				};
				found.dq_report = report;
				return reply(route, report);
			}

			if (
				path.startsWith("/api/semantic/exports/") &&
				!path.includes("/download/") &&
				req.method() === "PATCH"
			) {
				const exportId = decodeURIComponent(
					path.slice("/api/semantic/exports/".length),
				);
				const found = exportsList.find((x) => x.export_id === exportId);
				if (!found) {
					return reply(
						route,
						{
							error: {
								code: "EXPORT_NOT_FOUND",
								message: `Export '${exportId}' not found`,
							},
						},
						404,
					);
				}
				const body = (req.postDataJSON() ?? {}) as { note?: string | null };
				found.note = (body.note ?? "").trim() || null;
				found.updated_at = new Date().toISOString();
				return reply(route, found);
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

			if (path === "/api/semantic/worker/status") {
				return reply(route, {
					running: workerRunning,
					redis_worker_detected: workerRunning,
					effective_running: workerRunning,
					pid: workerRunning ? 42424 : null,
					started_at: workerRunning ? "2026-12-07T02:00:00Z" : null,
					auto_start_worker: guiSettingsState.auto_start_worker,
					services: {
						mongodb: true,
						redis: true,
						minio: true,
						cuda: true,
						gpu_name: "RTX 3060",
						vram_mb: 6144,
						profile: guiSettingsState.profile,
						gpu_lock: {
							busy: false,
							semantic_lock_held: false,
							holders: [],
							translation_busy: false,
						},
					},
					queues: {
						jobs_queued: 0,
						jobs_running: 0,
						curation_active: 0,
						hitl_open: hitlItems.filter((x) => x.status === "open").length,
					},
					log_tail: workerRunning ? ["[arq:semantic] worker ready"] : [],
				});
			}

			if (
				(path === "/api/semantic/worker/start" ||
					path === "/api/semantic/worker/restart") &&
				req.method() === "POST"
			) {
				workerRunning = true;
				return reply(route, { running: true, pid: 42424 });
			}

			if (path === "/api/semantic/worker/stop" && req.method() === "POST") {
				workerRunning = false;
				return reply(route, { running: false, pid: null });
			}

			if (path === "/api/semantic/models" && req.method() === "GET") {
				return reply(route, {
					items: modelsCatalogState,
					total: modelsCatalogState.length,
				});
			}

			if (path === "/api/semantic/models/plan" && req.method() === "POST") {
				return reply(route, {
					items: modelsCatalogState.map((m) => ({
						model_key: m.model_key,
						hf_id: m.hf_id,
						license: m.license,
						license_class: m.license_class,
						vram_mb_fp16: m.vram_mb_fp16,
						allowed: m.allowed_by_policy,
						reason: m.policy_reason,
						vram_fit: m.vram_fit,
					})),
				});
			}

			if (
				path.startsWith("/api/semantic/models/") &&
				(path.endsWith("/install") || path.endsWith("/verify")) &&
				req.method() === "POST"
			) {
				const parts = path.split("/");
				const mkey = decodeURIComponent(parts[4] ?? "");
				const opKind = path.endsWith("/install")
					? "model_install"
					: "model_verify";
				const task = {
					task_id: `ops-m-${opsTasksState.length + 1}`,
					kind: opKind,
					params: { model_key: mkey },
					state: "succeeded",
					created_at: "2026-12-07T02:00:00Z",
					started_at: "2026-12-07T02:00:00Z",
					finished_at: "2026-12-07T02:00:01Z",
					result: { model_key: mkey, status: "verified" },
					error: null,
				};
				opsTasksState.unshift(task);
				return reply(route, task, 202);
			}

			if (path === "/api/semantic/qa/policy") {
				if (req.method() === "GET") {
					return reply(route, {
						config: qaPolicyState,
						config_hash: "qa_hash_e2e_1234",
					});
				}
				if (req.method() === "PUT") {
					const body = (req.postDataJSON() ?? {}) as {
						config?: Record<string, unknown>;
					};
					qaPolicySaves.push(body);
					if (body.config) {
						qaPolicyState = body.config;
					}
					return reply(route, {
						config: qaPolicyState,
						config_hash: "qa_hash_e2e_5678",
					});
				}
			}

			if (path === "/api/semantic/qa/policy/reset" && req.method() === "POST") {
				return reply(route, {
					config: qaPolicyState,
					config_hash: "qa_hash_e2e_reset",
				});
			}

			if (
				path === "/api/semantic/qa/calibration/fit" &&
				req.method() === "POST"
			) {
				const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
				calibrationFits.push(body);
				return reply(route, {
					table_id: "cal-e2e-1",
					stage_key: body.stage_key ?? "vlm.page",
					method: body.method ?? "temperature",
					n_samples: 40,
					active: true,
				});
			}

			if (path === "/api/semantic/qa/drift/check" && req.method() === "POST") {
				const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
				driftChecks.push(body);
				return reply(route, {
					stage_key: body.stage_key ?? "txt.ocr",
					psi: 0.04,
					status: "stable",
					locked: false,
				});
			}

			if (path === "/api/semantic/qa/golden" && req.method() === "GET") {
				const by_level: Record<string, number> = { L1: 0, L2: 0, L3: 0 };
				for (const l of goldenLabelsState) {
					const lv = String(l.label_level ?? "L1");
					by_level[lv] = (by_level[lv] ?? 0) + 1;
				}
				return reply(route, {
					total_labels: goldenLabelsState.length,
					by_level,
					double_annotated_pairs: 0,
					test_retest_kappa: null,
					latest_split: goldenSplitState,
				});
			}

			if (path === "/api/semantic/qa/golden/build" && req.method() === "POST") {
				const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
				goldenBuildCalls.push(body);
				const persisted = !body.dry_run;
				const out = {
					...(goldenSplitState ?? {}),
					split_id: persisted ? "gold-e2e-2" : "dry-gold-e2e",
					target_n: Number(body.target_n ?? 300),
					persisted,
				};
				if (persisted) goldenSplitState = out;
				return reply(route, out);
			}

			if (path === "/api/semantic/qa/golden/labels") {
				if (req.method() === "GET") {
					return reply(route, {
						items: goldenLabelsState,
						total: goldenLabelsState.length,
					});
				}
				if (req.method() === "POST") {
					const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
					goldenLabelCalls.push(body);
					const created = {
						label_id: `glbl-${goldenLabelsState.length + 1}`,
						...body,
						canonical_hash: "deadbeef",
						created_at: "2026-12-07T02:00:00Z",
					};
					goldenLabelsState.unshift(created);
					return reply(route, created);
				}
			}

			if (path === "/api/semantic/admin/gc" && req.method() === "POST") {
				return reply(route, {
					dry_run: true,
					orphan_features_found: 0,
					orphan_artifacts_found: 0,
					deleted_features: 0,
					deleted_artifacts: 0,
				});
			}

			if (path === "/api/semantic/admin/reconcile" && req.method() === "POST") {
				return reply(route, {
					dry_run: true,
					checked_heads: 12,
					dangling_heads: 0,
					removed_heads: 0,
					vectors: {
						dry_run: true,
						orphan_vectors: 0,
						deleted_orphan_vectors: 0,
					},
				});
			}

			if (path === "/api/semantic/admin/backfill" && req.method() === "POST") {
				return reply(route, {
					dry_run: true,
					stage_key: "vis.siglip2",
					manga_id: null,
					eligible_pages: 10,
					existing_heads: 8,
					candidate_pages: 2,
					missing_page_uids: ["uid-csm-1", "uid-csm-2"],
					checked_at: "2026-12-07T02:00:00Z",
				});
			}

			if (
				(path === "/api/semantic/admin/backup" ||
					path === "/api/semantic/admin/backup/verify") &&
				req.method() === "POST"
			) {
				return reply(route, { ok: true, verified: true, collections: 12 });
			}

			if (path === "/api/semantic/ops/tasks") {
				if (req.method() === "GET") {
					return reply(route, {
						items: opsTasksState,
						total: opsTasksState.length,
					});
				}
				if (req.method() === "POST") {
					const body = (req.postDataJSON() ?? {}) as {
						kind?: string;
						params?: Record<string, unknown>;
					};
					const kind = body.kind ?? "probe_env";
					opsTaskCalls.push({ kind, params: body.params });
					const result =
						kind === "train_linear_heads"
							? {
									status: "blocked",
									code: "INSUFFICIENT_HUMAN_LABELS",
									n_labels: goldenLabelsState.length,
									min_required: 300,
								}
							: { ok: true, kind };
					const created = {
						task_id: `ops-e2e-${opsTasksState.length + 1}`,
						kind,
						params: body.params ?? {},
						state: "succeeded",
						created_at: "2026-12-07T02:00:00Z",
						started_at: "2026-12-07T02:00:00Z",
						finished_at: "2026-12-07T02:00:01Z",
						result,
						error: null,
					};
					opsTasksState.unshift(created);
					return reply(route, created, 202);
				}
			}

			if (
				path.startsWith("/api/semantic/ops/tasks/") &&
				req.method() === "GET"
			) {
				const tid = decodeURIComponent(path.split("/").pop() ?? "");
				const found = opsTasksState.find((t) => t.task_id === tid);
				return found
					? reply(route, found)
					: reply(route, { detail: "Not found" }, 404);
			}

			if (path === "/api/semantic/pipelines" && req.method() === "GET") {
				return reply(route, { items: [], total: 0 });
			}

			if (path === "/api/semantic/activity/snapshot") {
				return reply(route, {
					worker: {
						running: true,
						redis_worker_detected: true,
						effective_running: true,
						pid: 4321,
						started_at: "2026-12-08T04:00:00Z",
						auto_start_worker: true,
						services: {
							mongodb: true,
							redis: true,
							minio: true,
							cuda: true,
							gpu_name: "GTX 1660 Ti",
							vram_mb: 6144,
							profile: "gpu6",
							gpu_lock: {
								busy: false,
								semantic_lock_held: false,
								holders: [],
								translation_busy: false,
							},
						},
						queues: {
							jobs_queued: 0,
							jobs_running: 0,
							curation_active: 0,
							pipelines_active: 0,
							hitl_open: 0,
							redis_queued: 0,
							redis_in_progress: 0,
						},
						log_tail: [],
					},
					active_pipelines: [],
					active_curations: [],
					active_jobs: [],
					active_ops: [],
					events: [],
				});
			}

			if (path === "/api/semantic/activity/stream") {
				return route.fulfill({
					status: 200,
					contentType: "text/event-stream",
					body: 'data: {"type":"snapshot","events":[]}\n\n',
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
		getSettingsSaves: () => settingsSaves,
		getQaPolicySaves: () => qaPolicySaves,
		getOpsTaskCalls: () => opsTaskCalls,
		getCalibrationFits: () => calibrationFits,
		getDriftChecks: () => driftChecks,
		getGoldenBuildCalls: () => goldenBuildCalls,
		getGoldenLabelCalls: () => goldenLabelCalls,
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
	test("hides nav item, shows disabled state, and enables in 1 click from GUI when disabled", async ({
		page,
	}) => {
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: false,
		});
		await openSemanticLab(page, "/semantic-lab");

		await expect(page.locator('a[href="/semantic-lab"]')).toHaveCount(0);
		await expect(page.getByText("Phòng đặc trưng chưa khả dụng")).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		await page
			.getByRole("button", { name: "Bật Phòng đặc trưng ngay" })
			.click();
		await expect.poll(() => tracker.getSettingsSaves().length).toBe(1);
		expect(tracker.getSettingsSaves()[0]).toMatchObject({
			enabled: true,
			persist_to_env: true,
		});
		await expect(page.getByText("Hồ sơ: gpu6")).toBeVisible();
		await expect(page.locator('a[href="/semantic-lab"]')).toHaveCount(1);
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
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ singleKeyShortcuts: true }),
			);
		});
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
		});
		await openSemanticLab(page, "/semantic-lab?tab=review");
		await page.getByRole("tab", { name: "Gán nhãn Tinh tuyển" }).click();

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
		const cancelDialog = page.getByRole("alertdialog");
		await expect(cancelDialog).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(cancelDialog).toBeHidden();
		expect(tracker.getCancelCalls().length).toBe(0);

		await page.getByRole("button", { name: "Hủy job" }).click();
		await expect(cancelDialog).toBeVisible();
		await cancelDialog.getByRole("button", { name: /Xác nhận hủy/i }).click();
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

		// Open Bulk Manga Audit Export dialog from Tab 5 and verify scope summary
		await page.getByTestId("library-bulk-manga-export-btn").click();
		const bulkDialog = page.getByTestId("manga-bulk-audit-dialog");
		await expect(bulkDialog).toBeVisible();
		await expect(bulkDialog.getByText(/Đã chọn:/)).toBeVisible();
		await expect(
			bulkDialog.getByText(/Tự động tải tệp về máy ngay sau khi đóng gói xong/),
		).toBeVisible();
		await bulkDialog.getByRole("button", { name: "Đóng" }).first().click();
		await expect(bulkDialog).toBeHidden();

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
		await page
			.getByLabel("Ghi chú khi tạo gói xuất")
			.fill("Đợt xuất thử nghiệm E2E");
		await expect(page.locator("#export-compact-checkbox")).toBeChecked();
		await page.getByRole("button", { name: "Tạo gói xuất bản" }).click();
		await expect(page.getByText("exp-e2e-1", { exact: true })).toBeVisible();
		await expect(page.getByText("Mới nhất", { exact: true })).toBeVisible();
		await expect(page.getByText("Thành công", { exact: true })).toBeVisible();
		await expect(page.getByText("Gọn", { exact: true })).toBeVisible();
		await expect(page.getByText("Đợt xuất thử nghiệm E2E")).toBeVisible();
		await expect(page.getByText(/records\.jsonl/)).toBeVisible();

		// Real-data quality gate panel (`RD-11`)
		await page
			.getByRole("button", { name: "Báo cáo chất lượng dữ liệu" })
			.click();
		await expect(
			page.getByText("Báo cáo chất lượng dữ liệu (DQ-01…20)"),
		).toBeVisible();
		await expect(page.getByText("DQ-01", { exact: true })).toBeVisible();
		await assertNoHorizontalOverflowAndAccessibleControls(page);

		// Inline note editing
		await page
			.getByRole("button", { name: "Sửa ghi chú cho exp-e2e-1" })
			.click();
		await page
			.getByLabel("Chỉnh sửa ghi chú gói xuất")
			.fill("Ghi chú đã cập nhật");
		await page.getByRole("button", { name: "Lưu", exact: true }).click();
		await expect(page.getByText("Ghi chú đã cập nhật")).toBeVisible();

		// Search filter & reset
		await page.getByLabel("Tìm kiếm gói xuất").fill("khong-ton-tai");
		await expect(
			page.getByText("Không tìm thấy gói xuất phù hợp với bộ lọc"),
		).toBeVisible();
		await page.getByRole("button", { name: "Xóa bộ lọc" }).first().click();
		await expect(page.getByText("exp-e2e-1", { exact: true })).toBeVisible();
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
			expect(geometry.tabs.length).toBe(8);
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
		await page.addInitScript(() => {
			localStorage.setItem(
				"appearance.v1",
				JSON.stringify({ singleKeyShortcuts: true }),
			);
		});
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

	test("exposes full GUI control plane (Global Settings toggle, Tab 8 Config/Worker/QA/Ops, Golden Set, Calibration/Drift, Backfill->Tab 3)", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		const tracker = await setupSemanticMockRoutes(page, {
			semanticEnabled: true,
		});

		// 1. Global Settings quick toggle in Layout modal
		await openSemanticLab(page, "/semantic-lab?tab=curation");
		await page
			.getByRole("button", { name: "Cài đặt nhanh" })
			.or(page.locator('button[title="Cài đặt nhanh"]'))
			.first()
			.click();
		await expect(page.locator("#global-semantic-toggle")).toBeChecked();
		await expect(
			page.getByRole("link", { name: /Mở Cài đặt chi tiết Phòng đặc trưng/ }),
		).toBeVisible();
		await page
			.getByRole("link", { name: /Mở Cài đặt chi tiết Phòng đặc trưng/ })
			.click();

		// 2. Tab 8 -> Config sub-tab (save masked key + settings)
		await expect(page.locator("#cfg-confirm-pages")).toBeVisible({
			timeout: 10000,
		});
		await page.locator("#cfg-confirm-pages").fill("75");
		await page.locator("#cfg-gemini-key").fill("AIzaTest1234567890");
		await page.getByRole("button", { name: "Lưu cấu hình" }).click();
		await expect.poll(() => tracker.getSettingsSaves().length).toBe(1);
		expect(tracker.getSettingsSaves()[0]).toMatchObject({
			confirm_pages: 75,
			gemini_api_key: "AIzaTest1234567890",
		});
		await expect(page.getByText(/Đã lưu \(AIza\.\.\.7890\)/)).toBeVisible();
		expect(await page.locator("main").innerText()).not.toContain(
			"AIzaTest1234567890",
		);

		// 3. Tab 8 -> Worker & Model AI sub-tab
		await page.getByRole("tab", { name: "Worker & Model AI" }).click();
		await expect(page.getByText("Worker: Chưa chạy")).toBeVisible();
		await page.getByRole("button", { name: "Khởi động" }).first().click();
		await expect(page.getByText(/Worker: Đang chạy/)).toBeVisible();
		await page
			.getByRole("button", { name: "Dự toán VRAM & Bản quyền" })
			.click();
		await expect(page.getByText(/Đã kiểm tra 2 model/)).toBeVisible();
		await expect(page.getByText("wd_swinv2_v3")).toBeVisible();
		await expect(page.getByText("magi_v2")).toBeVisible();

		// 4. Tab 8 -> QA Policy sub-tab
		await page.getByRole("tab", { name: "Chính sách QA" }).click();
		await expect(
			page.getByRole("button", { name: "Lưu chính sách QA" }),
		).toBeVisible();
		await page.getByRole("button", { name: "Lưu chính sách QA" }).click();
		await expect.poll(() => tracker.getQaPolicySaves().length).toBe(1);

		// 5. Tab 8 -> Ops & Maintenance sub-tab + Backfill -> Tab 3 fill
		await page.getByRole("tab", { name: "Bảo trì & Chẩn đoán" }).click();
		await page
			.getByRole("button", { name: "Kiểm tra phần cứng & dịch vụ" })
			.click();
		await expect
			.poll(() => tracker.getOpsTaskCalls().some((t) => t.kind === "probe_env"))
			.toBe(true);
		await page
			.getByRole("button", { name: "Kiểm tra trang còn thiếu" })
			.click();
		const fillTab3Btn = page.getByRole("button", {
			name: /Điền sang Tab 3 \(2 trang\)/,
		});
		await expect(fillTab3Btn).toBeVisible();
		await fillTab3Btn.click();

		// Now on Tab 3: verify OpenAI-compat option exists in VLM select
		await expect(
			page.getByRole("tab", { name: "3. Trích xuất" }),
		).toHaveAttribute("aria-selected", "true");
		await page.getByLabel("Chọn Backend VLM").click();
		await expect(
			page.getByRole("option", { name: /OpenAI-Compatible/ }),
		).toBeVisible();
		await page.keyboard.press("Escape");

		// 6. Tab 5 Hybrid search & Tab 7 Parquet export options
		await page.getByRole("tab", { name: "5. Thư viện đặc trưng" }).click();
		await page.getByLabel("Chế độ tìm kiếm đặc trưng").click();
		await expect(
			page.getByRole("option", { name: /Tìm kiếm lai \(Hybrid\)/ }),
		).toBeVisible();
		await page.keyboard.press("Escape");

		await page.getByRole("tab", { name: "7. Xuất dữ liệu" }).click();
		await page.getByLabel("Định dạng gói xuất bản").click();
		await expect(
			page.getByRole("option", { name: /Parquet \(Snappy\)/ }),
		).toBeVisible();
		await page.keyboard.press("Escape");

		// 7. Tab 6 Fit Calibration, Check Drift & Golden Set sub-tab
		await page.getByRole("tab", { name: "6. Duyệt chất lượng" }).click();
		await page.getByRole("button", { name: "Kiểm Drift" }).click();
		await expect.poll(() => tracker.getDriftChecks().length).toBe(1);
		await page.getByRole("button", { name: "Khớp hiệu chuẩn" }).click();
		await page.getByRole("button", { name: "Chạy khớp hiệu chuẩn" }).click();
		await expect.poll(() => tracker.getCalibrationFits().length).toBe(1);

		await page.getByRole("tab", { name: "Bộ vàng (Golden Set)" }).click();
		await page.getByRole("button", { name: "Xem trước phân bổ" }).click();
		await expect.poll(() => tracker.getGoldenBuildCalls().length).toBe(1);
		await page.locator("#gold-page-uid").fill("uid-csm-1");
		await page.getByRole("button", { name: "Lưu nhãn Bộ vàng" }).click();
		await expect.poll(() => tracker.getGoldenLabelCalls().length).toBe(1);
		await page.getByRole("button", { name: "Huấn luyện Linear Head" }).click();
		await expect(page.getByText(/INSUFFICIENT_HUMAN_LABELS/)).toBeVisible();
	});

	test("supports toggleable in-app contextual guide hints and 14-step arrow tour with Back/Next/Jump/Esc, persistence & WCAG AA", async ({
		page,
	}, testInfo) => {
		test.setTimeout(60_000);
		const reqFromPkg = createRequire(
			new URL("../package.json", import.meta.url),
		);
		const cliPkg = reqFromPkg.resolve("@axe-core/cli/package.json");
		const axePath = createRequire(cliPkg).resolve("axe-core/axe.min.js");

		await setupSemanticMockRoutes(page, { semanticEnabled: true });
		await openSemanticLab(page, "/semantic-lab?tab=curation");

		// 1. Both hints banner and interactive tour are OFF by default (zero intrusion)
		await expect(page.getByTestId("tab-guide-banner")).toHaveCount(0);
		await expect(
			page.getByRole("dialog", { name: /Hướng dẫn bước/ }),
		).toHaveCount(0);

		const hintsToggle = page.getByRole("button", {
			name: "Gợi ý",
			exact: true,
		});
		await expect(hintsToggle).toHaveAttribute("aria-pressed", "false");

		// 2. Toggle hints ON -> workflow banner + contextual HelpPin with arrow popover
		await hintsToggle.click();
		await expect(hintsToggle).toHaveAttribute("aria-pressed", "true");
		await expect(page.getByTestId("tab-guide-banner")).toBeVisible();

		await page
			.getByRole("button", { name: "Hướng dẫn: Quét tinh tuyển & Ghi đè" })
			.click();
		const helpArrow = page.locator('[data-slot="help-pin-arrow"]');
		await expect(helpArrow).toBeVisible();
		const pinPopover = page
			.locator("[data-radix-popper-content-wrapper]")
			.last();
		await expect(pinPopover.getByText("Chức năng:")).toBeVisible();
		await expect(pinPopover.getByText("Dùng khi nào:")).toBeVisible();
		await expect(pinPopover.getByText("Luồng thao tác")).toBeVisible();
		await expect(pinPopover.getByText("Lưu ý & Mẹo")).toBeVisible();
		await page.keyboard.press("Escape");

		// 3. Reload persists hints ON cleanly
		await openSemanticLab(page, "/semantic-lab?tab=curation");
		await expect(
			page.getByRole("button", { name: "Gợi ý", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await expect(page.getByTestId("tab-guide-banner")).toBeVisible();

		// 4. Launch 14-step tour from menu -> verify arrow, Next, ArrowRight, Jump, Back, ArrowLeft
		await page.getByRole("button", { name: "Tour hướng dẫn" }).click();
		await page
			.getByRole("button", { name: /Tour toàn bộ 8 tab \(14 bước\)/ })
			.click();

		const tourDialog = page.getByRole("dialog", { name: /Hướng dẫn bước/ });
		await expect(tourDialog).toBeVisible();
		await expect(tourDialog.getByText("Bước 1 / 14")).toBeVisible();
		await expect(page.locator('[data-slot="guide-tour-arrow"]')).toBeVisible();
		await expect(page.getByTestId("guide-spotlight")).toBeVisible();

		await tourDialog.getByRole("button", { name: "Tiếp theo" }).click();
		await expect(tourDialog.getByText("Bước 2 / 14")).toBeVisible();

		await page.keyboard.press("ArrowRight");
		await expect(tourDialog.getByText("Bước 3 / 14")).toBeVisible();

		// Jump directly to Golden Set step (index 10 = Bước 11 / 14) -> auto-switches to Tab 6 Golden Set
		const jumpSelect = tourDialog.getByLabel("Chuyển nhanh tới bước hướng dẫn");
		await jumpSelect.selectOption("10");
		await jumpSelect.evaluate((el) => (el as HTMLSelectElement).blur());
		await expect(tourDialog.getByText("Bước 11 / 14")).toBeVisible();
		await expect(
			page.getByRole("tab", { name: "Bộ vàng (Golden Set)" }),
		).toHaveAttribute("aria-selected", "true");

		// Back button + ArrowLeft step smoothly back through sub-tabs
		await tourDialog.getByRole("button", { name: "Quay lại" }).click();
		await expect(tourDialog.getByText("Bước 10 / 14")).toBeVisible();
		await expect(
			page.getByRole("tab", { name: "Gán nhãn Tinh tuyển" }),
		).toHaveAttribute("aria-selected", "true");

		await page.keyboard.press("ArrowLeft");
		await expect(tourDialog.getByText("Bước 9 / 14")).toBeVisible();
		await expect(page.getByRole("tab", { name: "Duyệt HITL" })).toHaveAttribute(
			"aria-selected",
			"true",
		);

		// 5. Toggle backdrop dimming OFF -> spotlight removed, dialog remains interactive
		await tourDialog
			.getByRole("button", { name: "Bỏ làm mờ nền để thao tác tự do" })
			.click();
		await expect(page.getByTestId("guide-spotlight")).toHaveCount(0);
		await expect(tourDialog).toBeVisible();

		// 6. Verify 0 overflow + axe-core WCAG 2.1 AA on both <main> and open Tour dialog
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(1);

		await page.addScriptTag({ path: axePath });
		const guideViolations = await page.evaluate(async () => {
			const w = window as unknown as {
				axe: {
					run: (
						ctx?: Element | Document,
						opts?: Record<string, unknown>,
					) => Promise<{
						violations: Array<{
							id: string;
							impact?: string;
							nodes: Array<{ target: string[]; failureSummary?: string }>;
						}>;
					}>;
				};
			};
			const roots = [
				document.querySelector("main"),
				document.querySelector('[role="dialog"]'),
			].filter((el): el is Element => el !== null);
			const bad: Array<{ id: string; impact?: string; summary?: string }> = [];
			for (const r of roots) {
				const res = await w.axe.run(r, {
					runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
				});
				for (const v of res.violations) {
					if (v.impact === "serious" || v.impact === "critical") {
						bad.push({
							id: v.id,
							impact: v.impact,
							summary: v.nodes[0]?.failureSummary,
						});
					}
				}
			}
			return bad;
		});
		expect(
			guideViolations,
			`axe-core violations in guide/tour (${testInfo.project.name}): ${JSON.stringify(guideViolations)}`,
		).toEqual([]);

		// 7. Escape closes tour preserving step 9/14 -> menu shows Resume -> turn hints OFF cleanly
		await page.keyboard.press("Escape");
		await expect(tourDialog).toHaveCount(0);

		await page.getByRole("button", { name: "Tour hướng dẫn" }).click();
		await expect(
			page.getByRole("button", { name: "Tiếp tục bước 9 / 14" }),
		).toBeVisible();
		await page.keyboard.press("Escape");

		await page.getByRole("button", { name: "Gợi ý", exact: true }).click();
		await expect(page.getByTestId("tab-guide-banner")).toHaveCount(0);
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
			"tab=curation",
			"tab=select",
			"tab=extract",
			"tab=runs",
			"tab=library",
			"tab=review&sub=hitl",
			"tab=review&sub=curation",
			"tab=review&sub=golden",
			"tab=exports",
			"tab=settings&sub=config",
			"tab=settings&sub=runtime",
			"tab=settings&sub=qa",
			"tab=settings&sub=ops",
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

		for (const q of tabQueries) {
			await openSemanticLab(page, `/semantic-lab?${q}`);
			await expect(page.getByRole("tabpanel").first()).toBeVisible();
			await expect(
				page.locator('[role="status"][aria-label*="Đang tải"]'),
			).toHaveCount(0, { timeout: 10000 });
			await expect(
				page.locator('[role="tabpanel"] [data-slot="skeleton"]'),
			).toHaveCount(0, {
				timeout: 10000,
			});
			if (q === "tab=library") {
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
			} else if (q === "tab=runs") {
				await expect(page.getByText(/\/metrics\/stages/)).toBeVisible({
					timeout: 10000,
				});
			} else if (q === "tab=settings&sub=runtime") {
				await expect(page.getByText("wd_swinv2_v3")).toBeVisible({
					timeout: 10000,
				});
			} else if (q === "tab=settings&sub=qa") {
				await expect(
					page.getByRole("button", { name: "Lưu chính sách QA" }),
				).toBeVisible({ timeout: 10000 });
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
				allViolations.push({ tab: q, ...v });
			}
		}

		expect(
			allViolations,
			`axe-core found serious/critical violations in ${testInfo.project.name}: ${JSON.stringify(allViolations)}`,
		).toEqual([]);
	});

	test("supports searchable MangaSearchPicker beyond 100 titles, ID paste, and scope propagation to ReviewQueue & SourceTree", async ({
		page,
	}) => {
		const targetId = "6a0e4c3bcd623607054f0c32";
		const targetManga = {
			id: targetId,
			title: "Reverberation",
			original_language: "ja",
		};
		const scanPayloads: Array<Record<string, unknown>> = [];

		await setupSemanticMockRoutes(page, { semanticEnabled: true });

		await page.route(
			(url) => url.pathname === "/api/manga",
			(route) => {
				const parsed = new URL(route.request().url());
				const search = (parsed.searchParams.get("search") ?? "")
					.trim()
					.toLowerCase();
				if (search === "") {
					return reply(route, {
						items: MANGAS_MOCK,
						total: 2874,
						skip: 0,
						limit: 50,
					});
				}
				if ("reverberation".includes(search)) {
					return reply(route, {
						items: [targetManga],
						total: 1,
						skip: 0,
						limit: 50,
					});
				}
				return reply(route, { items: [], total: 0, skip: 0, limit: 50 });
			},
		);

		await page.route(
			(url) => url.pathname === `/api/manga/${targetId}`,
			(route) =>
				reply(route, {
					_id: targetId,
					title: "Reverberation",
					original_language: "ja",
				}),
		);

		await page.route(
			(url) => url.pathname === `/api/manga/${targetId}/chapters`,
			(route) =>
				reply(route, {
					chapters: [
						{
							id: "ch-rev-1",
							manga_id: targetId,
							chapter_number: "1",
							language: "en",
						},
					],
					total: 1,
				}),
		);

		await page.route("**/api/semantic/curation/scan", async (route) => {
			const req = route.request();
			if (req.method() === "POST") {
				scanPayloads.push(
					(req.postDataJSON() ?? {}) as Record<string, unknown>,
				);
				return reply(route, {
					run_id: "run-reverb-1",
					state: "completed",
					counts: {
						total: 617,
						processed: 617,
						skipped_unchanged: 0,
						failed: 0,
					},
				});
			}
			return route.fallback();
		});

		await openSemanticLab(page, "/semantic-lab?tab=curation");
		const curationPicker = page.getByTestId("curation-manga-picker");
		await expect(curationPicker).toBeVisible();
		await expect(curationPicker).toContainText("Tất cả manga");

		await curationPicker.click();
		await expect(page.getByText(/2[,.]874/)).toBeVisible();

		const searchInput = page.getByRole("textbox", {
			name: "Tìm kiếm bộ manga",
		});
		await searchInput.fill("reverb");
		const reverbOpt = page.getByRole("option", { name: /Reverberation/ });
		await expect(reverbOpt).toBeVisible();
		await reverbOpt.click();

		await expect(curationPicker).toContainText("Reverberation");
		await expect(page).toHaveURL(new RegExp(`manga_id=${targetId}`));

		await page.getByRole("button", { name: "Quét tinh tuyển" }).click();
		await expect.poll(() => scanPayloads.length).toBe(1);
		expect(scanPayloads[0]?.manga_ids).toEqual([targetId]);

		// Reset to all, then resolve via pasting raw 24-hex ObjectId
		await curationPicker.click();
		await page.getByRole("button", { name: "Đặt lại: Tất cả manga" }).click();
		await expect(curationPicker).toContainText("Tất cả manga");

		await curationPicker.click();
		await searchInput.fill(targetId);
		await expect(reverbOpt).toBeVisible();
		await reverbOpt.click();
		await expect(curationPicker).toContainText("Reverberation");

		// ReviewQueue sub-tab inherits selected manga scope
		await page
			.getByRole("button", { name: "Hàng đợi duyệt nhanh (REVIEW)" })
			.click();
		const rqPicker = page.getByTestId("review-queue-manga-picker");
		await expect(rqPicker).toBeVisible();
		await expect(rqPicker).toContainText("Reverberation");

		// Select tab pins and auto-expands Reverberation in SourceTree
		await page.getByRole("tab", { name: /2\. Chọn trang/ }).click();
		await expect(
			page.getByRole("button", { name: "Reverberation" }),
		).toBeVisible();
		await expect(page.getByText("Ch. 1 [en]")).toBeVisible();
	});

	test("navigates from MangaDetailPage shortcut into Semantic Lab pre-scoped, resolves ID without title param, and passes WCAG AA with picker open", async ({
		page,
	}, testInfo) => {
		const targetId = "6a0e4c3bcd623607054f0c32";
		const reqFromPkg = createRequire(
			new URL("../package.json", import.meta.url),
		);
		const cliPkg = reqFromPkg.resolve("@axe-core/cli/package.json");
		const axePath = createRequire(cliPkg).resolve("axe-core/axe.min.js");

		await setupSemanticMockRoutes(page, { semanticEnabled: true });

		await page.route(
			(url) => url.pathname.startsWith(`/api/manga/${targetId}`),
			(route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === `/api/manga/${targetId}`) {
					return reply(route, {
						_id: targetId,
						title: "Reverberation",
						alt_titles: [],
						description: "Mystery psychological manga",
						author: "Author",
						artist: "Artist",
						status: "completed",
						original_language: "ja",
						tag_ids: [],
						links: [],
						added_at: "2026-01-01T00:00:00Z",
						updated_at: "2026-01-01T00:00:00Z",
					});
				}
				if (path.endsWith("/chapters")) {
					return reply(route, { chapters: [], total: 0 });
				}
				if (path.endsWith("/stats") || path.endsWith("/storage")) {
					return reply(route, {});
				}
				return reply(route, []);
			},
		);

		await page.goto(`/manga/${targetId}`);
		await page.getByRole("button", { name: "Thêm" }).click();
		const shortcutItem = page.getByRole("menuitem", {
			name: "Phòng đặc trưng",
		});
		await expect(shortcutItem).toBeVisible({ timeout: 10000 });
		await shortcutItem.click();

		await expect(page).toHaveURL(
			new RegExp(`/semantic-lab\\?tab=curation&manga_id=${targetId}`),
		);
		const curationPicker = page.getByTestId("curation-manga-picker");
		await expect(curationPicker).toContainText("Reverberation");

		// Direct URL without manga_title resolves title via getMangaById
		await openSemanticLab(page, `/semantic-lab?manga_id=${targetId}`);
		await expect(curationPicker).toContainText("Reverberation");

		// Open picker popover and audit WCAG AA
		await curationPicker.click();
		await expect(
			page.getByRole("textbox", { name: "Tìm kiếm bộ manga" }),
		).toBeVisible();
		await page.evaluate(
			() =>
				new Promise<void>((resolve) =>
					requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
				),
		);
		await page.addScriptTag({ path: axePath });
		const pickerViolations = await page.evaluate(async () => {
			const w = window as unknown as {
				axe: {
					run: (
						ctx?: Element | Document | { include: string[][] },
						opts?: Record<string, unknown>,
					) => Promise<{
						violations: Array<{
							id: string;
							impact?: string;
							nodes: Array<{ html: string; target: string[] }>;
						}>;
					}>;
				};
			};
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
			// Audit Semantic Lab <main> and the portaled Popover content (excludes shared Layout sidebar pill).
			const res = await w.axe.run(
				{ include: [["main"], ["[data-radix-popper-content-wrapper]"]] },
				{
					runOnly: {
						type: "tag",
						values: ["wcag2a", "wcag2aa", "wcag21aa"],
					},
				},
			);
			return res.violations
				.filter((v) => v.impact === "serious" || v.impact === "critical")
				.map((v) => ({
					id: v.id,
					impact: v.impact,
					targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
				}));
		});
		expect(
			pickerViolations,
			`axe-core found violations with picker open in ${testInfo.project.name}: ${JSON.stringify(pickerViolations)}`,
		).toEqual([]);
	});

	test("launches end-to-end Auto-Pipeline, inspects 4-phase stepper & logs, resumes REVIEW gate, passes WCAG AA, and jumps to Job SSE", async ({
		page,
	}, testInfo) => {
		const reqFromPkg = createRequire(
			new URL("../package.json", import.meta.url),
		);
		const cliPkg = reqFromPkg.resolve("@axe-core/cli/package.json");
		const axePath = createRequire(cliPkg).resolve("axe-core/axe.min.js");

		await setupSemanticMockRoutes(page, { semanticEnabled: true });

		const createdPayloads: Array<Record<string, unknown>> = [];
		const resumePayloads: Array<Record<string, unknown>> = [];
		const pipeId = "pipe-e2e-auto1";

		const waitingDoc = {
			pipeline_id: pipeId,
			name: "Auto: Chainsaw Man",
			state: "waiting_review",
			manga_id: "manga-csm",
			manga_ids: ["manga-csm"],
			manga_title: "Chainsaw Man",
			chapter_ids: [],
			preset: "full_local_gpu",
			resolved_stages: ["bun.assemble", "vis.tone_motion", "vis.siglip2"],
			config: {
				run_curation: true,
				force_curation: false,
				review_policy: "pause_if_review",
				review_pause_threshold: 1,
				save_page_set: true,
				page_set_name: null,
				freeze_page_set: false,
				context_policy: "full_chapter",
				force_extract: false,
				vlm_backend: "off",
				external_upload_confirmed: false,
				auto_batch_vlm: true,
				auto_export: true,
				export_format: "parquet",
				export_coords: "normalized",
				include_vectors: false,
			},
			refs: {
				curation_run_id: "cur-e2e-1",
				page_set_id: null,
				page_set_name: null,
				job_ids: [],
				active_job_id: null,
				export_id: null,
				export_files: [],
			},
			phases: {
				curation: {
					state: "waiting_review",
					progress_pct: 100,
					started_at: "2026-12-07T08:00:00Z",
					finished_at: "2026-12-07T08:00:04Z",
					duration_ms: 4000,
					message: "Đã quét 50 trang: 38 hợp lệ, 4 REVIEW.",
					metrics: {
						total: 50,
						eligible: 38,
						review: 4,
						blocked: 8,
						skipped_unchanged: 0,
						failed: 0,
					},
					batches: [],
				},
				page_set: {
					state: "pending",
					progress_pct: 0,
					started_at: null,
					finished_at: null,
					duration_ms: null,
					message: "",
					metrics: {},
					batches: [],
				},
				extract: {
					state: "pending",
					progress_pct: 0,
					started_at: null,
					finished_at: null,
					duration_ms: null,
					message: "",
					metrics: {},
					batches: [],
				},
				export: {
					state: "pending",
					progress_pct: 0,
					started_at: null,
					finished_at: null,
					duration_ms: null,
					message: "",
					metrics: {},
					batches: [],
				},
			},
			overall_progress_pct: 20,
			control_signal: null,
			review_gate_acknowledged: false,
			error: null,
			log_seq: 3,
			log_count: 3,
			logs: [
				{
					seq: 1,
					ts: "2026-12-07T08:00:00Z",
					phase: "system",
					level: "info",
					message: "Đã xếp hàng Auto-Pipeline.",
				},
				{
					seq: 2,
					ts: "2026-12-07T08:00:04Z",
					phase: "curation",
					level: "info",
					message: "Đã quét 50 trang: 38 hợp lệ, 4 REVIEW.",
				},
				{
					seq: 3,
					ts: "2026-12-07T08:00:04Z",
					phase: "curation",
					level: "warn",
					message: "Phát hiện 4 trang REVIEW — tạm dừng chờ duyệt.",
				},
			],
			created_at: "2026-12-07T08:00:00Z",
			updated_at: "2026-12-07T08:00:04Z",
			started_at: "2026-12-07T08:00:00Z",
			finished_at: null,
		};

		const completedDoc = {
			...waitingDoc,
			state: "completed",
			overall_progress_pct: 100,
			review_gate_acknowledged: true,
			refs: {
				curation_run_id: "cur-e2e-1",
				page_set_id: "set-e2e-auto",
				page_set_name: "auto-csm-42",
				job_ids: ["job-e2e-1"],
				active_job_id: null,
				export_id: "exp-e2e-1",
				export_files: ["records.parquet", "manifest.json"],
			},
			phases: {
				curation: {
					...waitingDoc.phases.curation,
					state: "completed",
				},
				page_set: {
					state: "completed",
					progress_pct: 100,
					started_at: "2026-12-07T08:00:10Z",
					finished_at: "2026-12-07T08:00:11Z",
					duration_ms: 1000,
					message: "Đã lưu tập trang tĩnh 'auto-csm-42' (42 trang).",
					metrics: { selected_count: 42, frozen: false },
					batches: [],
				},
				extract: {
					state: "completed",
					progress_pct: 100,
					started_at: "2026-12-07T08:00:11Z",
					finished_at: "2026-12-07T08:00:25Z",
					duration_ms: 14000,
					message: "Hoàn thành 1 lô trích xuất.",
					metrics: {
						batches_count: 1,
						units_done: 126,
						units_reused: 0,
						units_failed: 0,
					},
					batches: [
						{
							job_id: "job-e2e-1",
							name: "Auto: Chainsaw Man",
							state: "completed",
							done: 126,
							reused: 0,
							failed: 0,
							total: 126,
						},
					],
				},
				export: {
					state: "completed",
					progress_pct: 100,
					started_at: "2026-12-07T08:00:25Z",
					finished_at: "2026-12-07T08:00:27Z",
					duration_ms: 2000,
					message: "Đã đóng gói export exp-e2e-1 (2 tệp).",
					metrics: {
						export_id: "exp-e2e-1",
						format: "parquet",
						records_count: 42,
						files: ["records.parquet", "manifest.json"],
					},
					batches: [],
				},
			},
			logs: [
				...waitingDoc.logs,
				{
					seq: 4,
					ts: "2026-12-07T08:00:27Z",
					phase: "export",
					level: "info",
					message: "Đã đóng gói export exp-e2e-1 (2 tệp).",
				},
			],
			finished_at: "2026-12-07T08:00:27Z",
		};

		let currentDoc: Record<string, unknown> | null = null;
		await page.route(
			(url) => url.pathname.startsWith("/api/semantic/pipelines"),
			async (route) => {
				const req = route.request();
				const path = new URL(req.url()).pathname;
				if (path === "/api/semantic/pipelines" && req.method() === "POST") {
					createdPayloads.push(
						(req.postDataJSON() ?? {}) as Record<string, unknown>,
					);
					currentDoc = waitingDoc;
					return reply(route, currentDoc, 202);
				}
				if (path === "/api/semantic/pipelines" && req.method() === "GET") {
					return reply(route, {
						items: currentDoc ? [currentDoc] : [],
						total: currentDoc ? 1 : 0,
					});
				}
				if (
					path === `/api/semantic/pipelines/${pipeId}` &&
					req.method() === "GET"
				) {
					return currentDoc
						? reply(route, currentDoc)
						: reply(route, { detail: "Not found" }, 404);
				}
				if (
					path === `/api/semantic/pipelines/${pipeId}/resume` &&
					req.method() === "POST"
				) {
					resumePayloads.push(
						(req.postDataJSON() ?? {}) as Record<string, unknown>,
					);
					currentDoc = completedDoc;
					return reply(route, currentDoc);
				}
				return route.fallback();
			},
		);

		await openSemanticLab(page, "/semantic-lab?tab=curation");
		await page.getByRole("button", { name: "Chạy trọn gói" }).first().click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();

		await page.getByTestId("auto-pipeline-manga-picker").click();
		await page.getByRole("option", { name: /Chainsaw Man/ }).click();

		await dialog
			.getByRole("combobox", { name: "Chính sách trang REVIEW" })
			.click();
		await page
			.getByRole("option", { name: /Tạm dừng chờ duyệt nếu có trang REVIEW/ })
			.click();

		await dialog.locator("#pipe-auto-export").click();
		await dialog
			.getByRole("combobox", { name: "Định dạng xuất tự động" })
			.click();
		await page.getByRole("option", { name: "Parquet (Snappy)" }).click();

		// Audit AutoPipelineDialog for WCAG AA contrast & semantics
		await page.addScriptTag({ path: axePath });
		const dialogViolations = await page.evaluate(async () => {
			const w = window as unknown as {
				axe: {
					run: (
						ctx?: Element | Document | { include: string[][] },
						opts?: Record<string, unknown>,
					) => Promise<{
						violations: Array<{
							id: string;
							impact?: string;
							nodes: Array<{ html: string; target: string[] }>;
						}>;
					}>;
				};
			};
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
			const res = await w.axe.run(
				{ include: [["[role='dialog']"]] },
				{ runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } },
			);
			return res.violations
				.filter((v) => v.impact === "serious" || v.impact === "critical")
				.map((v) => ({
					id: v.id,
					impact: v.impact,
					targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
				}));
		});
		expect(
			dialogViolations,
			`axe-core violations in AutoPipelineDialog (${testInfo.project.name}): ${JSON.stringify(dialogViolations)}`,
		).toEqual([]);

		await dialog.getByRole("button", { name: "Bắt đầu chạy trọn gói" }).click();
		await expect.poll(() => createdPayloads.length).toBe(1);
		expect(createdPayloads[0]?.manga_id).toBe("manga-csm");
		expect(createdPayloads[0]?.review_policy).toBe("pause_if_review");
		expect(createdPayloads[0]?.auto_export).toBe(true);
		expect(createdPayloads[0]?.export_format).toBe("parquet");

		await expect(page).toHaveURL(new RegExp(`pipeline=${pipeId}`));
		await expect(
			page.getByText(/Phát hiện 4 trang REVIEW — đang chờ bạn quyết định/),
		).toBeVisible();

		// Filter logs by WARN level
		await page.getByRole("button", { name: "WARN", exact: true }).click();
		await expect(
			page.getByText("Phát hiện 4 trang REVIEW — tạm dừng chờ duyệt."),
		).toBeVisible();
		await expect(page.getByText("Đã xếp hàng Auto-Pipeline.")).toHaveCount(0);
		await page.getByRole("button", { name: "Mọi mức" }).click();

		// Resume with include_review=true -> completes all 4 phases
		await page.locator("#pipe-resume-include-review").click();
		await page
			.getByRole("button", { name: "Tiếp tục chạy các pha sau" })
			.click();
		await expect.poll(() => resumePayloads.length).toBe(1);
		expect(resumePayloads[0]).toEqual({ include_review: true });

		await expect(page.getByText("100%").first()).toBeVisible();

		// Inspect each phase in stepper
		await page.getByRole("button", { name: /2\. Tập trang/ }).click();
		await expect(page.getByText("auto-csm-42", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: /4\. Xuất dữ liệu/ }).click();
		await expect(
			page.getByRole("button", { name: "records.parquet" }),
		).toBeVisible();
		await page.getByRole("button", { name: /3\. Trích xuất/ }).click();
		await expect(page.getByText("job-e2e-1")).toBeVisible();

		// Audit PipelineRunsPanel WCAG AA
		const panelViolations = await page.evaluate(async () => {
			const w = window as unknown as {
				axe: {
					run: (
						ctx?: Element | Document,
						opts?: Record<string, unknown>,
					) => Promise<{
						violations: Array<{
							id: string;
							impact?: string;
							nodes: Array<{ html: string; target: string[] }>;
						}>;
					}>;
				};
			};
			const root = document.querySelector("main") ?? document.body;
			const res = await w.axe.run(root, {
				runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
			});
			return res.violations
				.filter((v) => v.impact === "serious" || v.impact === "critical")
				.map((v) => ({
					id: v.id,
					impact: v.impact,
					targets: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
				}));
		});
		expect(
			panelViolations,
			`axe-core violations in PipelineRunsPanel (${testInfo.project.name}): ${JSON.stringify(panelViolations)}`,
		).toEqual([]);

		// Jump into Job SSE inspector view
		await page.getByRole("button", { name: "Xem SSE & log stage" }).click();
		await expect(page.getByText(/\/metrics\/stages/)).toBeVisible();
	});
});

test.describe("Cursor & Clickable UX Affordance", () => {
	async function getCursorState(locator: import("@playwright/test").Locator) {
		return locator.evaluate((el) => {
			const style = el.ownerDocument.defaultView?.getComputedStyle(el);
			return {
				cursor: style?.cursor ?? "",
				pointerEvents: style?.pointerEvents ?? "",
			};
		});
	}

	test("displays pointer on clickable controls, not-allowed on disabled controls, and default on static content", async ({
		page,
	}) => {
		await setupSemanticMockRoutes(page, { semanticEnabled: true });
		await openSemanticLab(page, "/semantic-lab?tab=curation");

		// 1. Active vs inactive tabs & static heading
		const activeTab = page.getByRole("tab", { name: "1. Tinh tuyển" });
		const inactiveTab = page.getByRole("tab", { name: "3. Trích xuất" });
		const pageHeading = page.getByRole("heading", {
			name: "Phòng đặc trưng ngữ nghĩa",
		});

		await expect(activeTab).toHaveAttribute("data-state", "active");
		expect(await getCursorState(activeTab)).toMatchObject({
			cursor: "default",
		});
		expect(await getCursorState(inactiveTab)).toMatchObject({
			cursor: "pointer",
		});
		const headingCursor = await getCursorState(pageHeading);
		expect(headingCursor.cursor).not.toBe("pointer");
		expect(headingCursor.cursor).not.toBe("not-allowed");

		// 2. Enabled CTA button & AutoPipelineDialog controls
		const autoPipelineBtn = page
			.getByRole("button", { name: "Chạy trọn gói" })
			.first();
		expect(await getCursorState(autoPipelineBtn)).toMatchObject({
			cursor: "pointer",
		});
		await autoPipelineBtn.click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();

		const selectedChapsBtn = dialog.getByRole("button", {
			name: "Chọn chương cụ thể",
		});
		await expect(selectedChapsBtn).toBeDisabled();
		expect(await getCursorState(selectedChapsBtn)).toEqual({
			cursor: "not-allowed",
			pointerEvents: "auto",
		});

		const allChapsBtn = dialog.getByRole("button", { name: "Tất cả chương" });
		await expect(allChapsBtn).toBeEnabled();
		expect(await getCursorState(allChapsBtn)).toMatchObject({
			cursor: "pointer",
		});

		const runCurCheckbox = dialog.locator("#pipe-run-cur");
		await expect(runCurCheckbox).toBeChecked();
		await runCurCheckbox.click();
		const forceCurCheckbox = dialog.locator("#pipe-force-cur");
		const forceCurLabel = dialog.locator('label[for="pipe-force-cur"]');
		await expect(forceCurCheckbox).toBeDisabled();
		expect(await getCursorState(forceCurCheckbox)).toEqual({
			cursor: "not-allowed",
			pointerEvents: "auto",
		});
		expect(await getCursorState(forceCurLabel)).toMatchObject({
			cursor: "not-allowed",
		});

		const reviewSelectTrigger = dialog.getByRole("combobox", {
			name: "Chính sách trang REVIEW",
		});
		expect(await getCursorState(reviewSelectTrigger)).toMatchObject({
			cursor: "pointer",
		});
		await reviewSelectTrigger.click();
		const firstSelectItem = page.locator('[data-slot="select-item"]').first();
		await expect(firstSelectItem).toBeVisible();
		expect(await getCursorState(firstSelectItem)).toMatchObject({
			cursor: "pointer",
		});
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();

		// 3. Tab 2 (Chọn trang): locked PageCell vs inner active button vs selectable thumbnail
		await page.getByRole("tab", { name: "2. Chọn trang" }).click();
		await page.getByRole("button", { name: "Chainsaw Man" }).click();
		const lockedCell = page.locator('[data-page-uid="uid-grid-2-locked"]');
		const unlockedCell = page.locator('[data-page-uid="uid-grid-1"]');
		await expect(lockedCell).toBeVisible();
		await expect(unlockedCell).toBeVisible();

		expect(await getCursorState(lockedCell)).toMatchObject({
			cursor: "default",
		});
		const lockedThumbBtn = lockedCell.getByRole("button", { name: /đã khóa/ });
		await expect(lockedThumbBtn).toBeDisabled();
		expect(await getCursorState(lockedThumbBtn)).toEqual({
			cursor: "not-allowed",
			pointerEvents: "auto",
		});
		const lockedZoomBtn = lockedCell.getByRole("button", {
			name: /Phóng to trang/,
		});
		expect(await getCursorState(lockedZoomBtn)).toMatchObject({
			cursor: "pointer",
		});
		const unlockedThumbBtn = unlockedCell.getByRole("button", {
			name: "Chọn trang 1 chương 1",
		});
		expect(await getCursorState(unlockedThumbBtn)).toMatchObject({
			cursor: "pointer",
		});

		// 4. Tab 3 (Trích xuất): enabled stage checkbox/label vs disabled stage checkbox/label
		await page.getByRole("tab", { name: "3. Trích xuất" }).click();
		const toneMotionCheckbox = page.locator("#stage-pick-vis\\.tone_motion");
		const toneMotionLabel = page.locator(
			'label[for="stage-pick-vis\\.tone_motion"]',
		);
		await expect(toneMotionCheckbox).toBeEnabled({ timeout: 10000 });
		expect(await getCursorState(toneMotionCheckbox)).toMatchObject({
			cursor: "pointer",
		});
		expect(await getCursorState(toneMotionLabel)).toMatchObject({
			cursor: "pointer",
		});

		const siglipCheckbox = page.locator("#stage-pick-vis\\.siglip2");
		const siglipLabel = page.locator('label[for="stage-pick-vis\\.siglip2"]');
		await expect(siglipCheckbox).toBeDisabled();
		expect(await getCursorState(siglipCheckbox)).toEqual({
			cursor: "not-allowed",
			pointerEvents: "auto",
		});
		expect(await getCursorState(siglipLabel)).toMatchObject({
			cursor: "not-allowed",
		});
	});
});
