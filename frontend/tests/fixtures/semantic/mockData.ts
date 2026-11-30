import type {
	CapabilitiesResponse,
	CurationPageDTO,
	CurationSummaryDTO,
	CurationThresholdsResponse,
	PageSetDTO,
	SelectionGridPageItem,
	SelectionPreviewResponse,
	SelectionSpecV1,
	WhatIfReport,
} from "../../../src/types/semantic";

export const TINY_PNG_DATA_URL =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAKCAYAAACJxx+AAAAAGUlEQVQYV2NkYGD4z0AEYBxVSFUBCwwMAAuSAQnd7f7VAAAAAElFTkSuQmCC";

export const CAPABILITIES_MOCK: CapabilitiesResponse = {
	profile: "gpu6",
	probe: { cuda: true, vram_mb: 6144 },
	stages: [
		{
			key: "cur.t1_stats",
			title: "Thống kê ảnh tầng 1",
			phase: 1,
			scope: "page",
			runtime: "inline",
			status: "ready",
			mode: "exact",
			reasons: [],
			license_class: "none",
			min_profile: "cpu",
			requires: [],
			uses: [],
			requires_ok: true,
			models: [],
		},
		{
			key: "cur.t3_fusion",
			title: "Hợp nhất tinh tuyển tầng 3",
			phase: 1,
			scope: "page",
			runtime: "inline",
			status: "ready",
			mode: "rules",
			reasons: [],
			license_class: "none",
			min_profile: "cpu",
			requires: ["cur.t1_stats"],
			uses: [],
			requires_ok: true,
			models: [],
		},
		{
			key: "vis.siglip2",
			title: "Embedding SigLIP 2",
			phase: 3,
			scope: "panel",
			runtime: "subprocess",
			status: "unavailable",
			mode: null,
			reasons: ["model_not_verified:siglip2_so400m_naflex"],
			license_class: "permissive",
			min_profile: "gpu6",
			requires: ["bun.assemble"],
			uses: [],
			requires_ok: false,
			models: [
				{
					model_key: "siglip2_so400m_naflex",
					hf_id: "google/siglip2-so400m-patch16-naflex",
					license: "Apache-2.0",
					license_class: "permissive",
					status: "not_installed",
					vram_mb_fp16: 2200,
				},
			],
		},
	],
	policy: {
		noncommercial_allowed: false,
		external_vlm_allowed: false,
		vlm_backend: "off",
		qa_enabled: true,
		psi_lock_enabled: true,
	},
	warnings: [],
};

export const MANGAS_MOCK = [
	{ id: "manga-csm", title: "Chainsaw Man", original_language: "ja" },
	{ id: "manga-frieren", title: "Sousou no Frieren", original_language: "ja" },
];

export const CHAPTERS_MOCK: Record<
	string,
	Array<{
		id: string;
		manga_id: string;
		chapter_number: string;
		language: string;
	}>
> = {
	"manga-csm": [
		{
			id: "ch-csm-1",
			manga_id: "manga-csm",
			chapter_number: "1",
			language: "en",
		},
		{
			id: "ch-csm-2",
			manga_id: "manga-csm",
			chapter_number: "2",
			language: "vi",
		},
	],
	"manga-frieren": [
		{
			id: "ch-fri-1",
			manga_id: "manga-frieren",
			chapter_number: "1",
			language: "en",
		},
	],
};

export const CURATION_SUMMARY_MOCK: CurationSummaryDTO = {
	total: 50,
	curated: 46,
	by_status: {
		ELIGIBLE: 38,
		REVIEW: 4,
		EXCLUDED_JUNK_CREDIT: 3,
		EXCLUDED_CORRUPT: 1,
		PENDING: 4,
	},
	by_flag: {
		POSSIBLE_SPLASH: 2,
		NATIVE_SPREAD: 1,
	},
	stale: 1,
	pending: 4,
};

export const CURATION_PAGES_MOCK: CurationPageDTO[] = [
	{
		page_uid: "uid-csm-1",
		manga_id: "manga-csm",
		chapter_id: "ch-csm-1",
		page_number: 1,
		status: "ELIGIBLE",
		effective_status: "ELIGIBLE",
		effective_eligible: true,
		eligibility_source: "computed",
		flags: ["POSSIBLE_SPLASH"],
		reasons: [
			{
				code: "R_NARRATIVE_OK",
				source: "cur.t3_fusion",
				detail: "5 khung tranh chuẩn tự sự",
			},
		],
		override: null,
		thumb_url: TINY_PNG_DATA_URL,
		is_stale: false,
		curation_version: "1.0.0",
		fusion_score: -1.8,
	},
	{
		page_uid: "uid-csm-2",
		manga_id: "manga-csm",
		chapter_id: "ch-csm-1",
		page_number: 2,
		status: "EXCLUDED_JUNK_CREDIT",
		effective_status: "EXCLUDED_JUNK_CREDIT",
		effective_eligible: false,
		eligibility_source: "computed",
		flags: ["CROSS_CHAPTER_DUP"],
		reasons: [
			{
				code: "R_CREDIT_DUP",
				source: "cur.t1_dedup",
				detail: "Lặp cuối 4 chương + khớp từ khóa nhóm dịch",
			},
		],
		override: null,
		thumb_url: TINY_PNG_DATA_URL,
		is_stale: false,
		curation_version: "1.0.0",
		fusion_score: 2.9,
	},
	{
		page_uid: "uid-csm-corrupt",
		manga_id: "manga-csm",
		chapter_id: "ch-csm-1",
		page_number: 3,
		status: "EXCLUDED_CORRUPT",
		effective_status: "EXCLUDED_CORRUPT",
		effective_eligible: false,
		eligibility_source: "computed",
		flags: [],
		reasons: [
			{
				code: "R_CORRUPT",
				source: "cur.t1_stats",
				detail: "Giải mã ảnh thất bại",
			},
		],
		override: null,
		thumb_url: null,
		is_stale: false,
		curation_version: "1.0.0",
		fusion_score: null,
	},
];

export const REVIEW_QUEUE_ITEMS_MOCK: CurationPageDTO[] = [
	{
		page_uid: "uid-review-1",
		manga_id: "manga-csm",
		chapter_id: "ch-csm-1",
		page_number: 18,
		status: "REVIEW",
		effective_status: "REVIEW",
		effective_eligible: false,
		eligibility_source: "computed",
		flags: [],
		reasons: [
			{
				code: "R_AMBIGUOUS_MARGIN",
				source: "cur.t3_fusion",
				detail: "Điểm hợp nhất nằm vùng biên",
			},
		],
		override: null,
		thumb_url: TINY_PNG_DATA_URL,
		is_stale: false,
		curation_version: "1.0.0",
		fusion_score: 0.12,
	},
	{
		page_uid: "uid-review-2",
		manga_id: "manga-frieren",
		chapter_id: "ch-fri-1",
		page_number: 22,
		status: "REVIEW",
		effective_status: "REVIEW",
		effective_eligible: false,
		eligibility_source: "computed",
		flags: ["LOW_RES"],
		reasons: [
			{
				code: "R_LOW_INFO_SOFT",
				source: "cur.t3_fusion",
				detail: "Mật độ nét thấp cuối chương",
			},
		],
		override: null,
		thumb_url: TINY_PNG_DATA_URL,
		is_stale: false,
		curation_version: "1.0.0",
		fusion_score: 0.35,
	},
];

export const GRID_PAGES_BY_MANGA: Record<string, SelectionGridPageItem[]> = {
	"manga-csm": [
		{
			page_uid: "uid-grid-1",
			manga_id: "manga-csm",
			chapter_id: "ch-csm-1",
			chapter_number: "1",
			page_number: 1,
			effective_status: "ELIGIBLE",
			effective_eligible: true,
			eligibility_source: "computed",
			flags: [],
			reasons: [{ code: "R_OK", source: "cur.t3_fusion", detail: "OK" }],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: { "cur.t1_stats": "has_current" },
		},
		{
			page_uid: "uid-grid-2-locked",
			manga_id: "manga-csm",
			chapter_id: "ch-csm-1",
			chapter_number: "1",
			page_number: 2,
			effective_status: "EXCLUDED_JUNK_CREDIT",
			effective_eligible: false,
			eligibility_source: "computed",
			flags: ["CROSS_CHAPTER_DUP"],
			reasons: [{ code: "R_CREDIT", source: "cur.t1_dedup", detail: "Credit" }],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: {},
		},
		{
			page_uid: "uid-grid-3-review",
			manga_id: "manga-csm",
			chapter_id: "ch-csm-1",
			chapter_number: "1",
			page_number: 3,
			effective_status: "REVIEW",
			effective_eligible: false,
			eligibility_source: "computed",
			flags: [],
			reasons: [
				{ code: "R_BORDERLINE", source: "cur.t3_fusion", detail: "Biên" },
			],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: {},
		},
		{
			page_uid: "uid-grid-4-pending",
			manga_id: "manga-csm",
			chapter_id: "ch-csm-1",
			chapter_number: "1",
			page_number: 4,
			effective_status: "PENDING",
			effective_eligible: false,
			eligibility_source: "computed",
			flags: [],
			reasons: [],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: {},
		},
		{
			page_uid: "uid-grid-5",
			manga_id: "manga-csm",
			chapter_id: "ch-csm-1",
			chapter_number: "1",
			page_number: 5,
			effective_status: "ELIGIBLE",
			effective_eligible: true,
			eligibility_source: "computed",
			flags: [],
			reasons: [{ code: "R_OK", source: "cur.t3_fusion", detail: "OK" }],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: {},
		},
	],
	"manga-frieren": [
		{
			page_uid: "uid-fri-1",
			manga_id: "manga-frieren",
			chapter_id: "ch-fri-1",
			chapter_number: "1",
			page_number: 1,
			effective_status: "ELIGIBLE",
			effective_eligible: true,
			eligibility_source: "computed",
			flags: [],
			reasons: [{ code: "R_OK", source: "cur.t3_fusion", detail: "OK" }],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: {},
		},
		{
			page_uid: "uid-fri-2",
			manga_id: "manga-frieren",
			chapter_id: "ch-fri-1",
			chapter_number: "1",
			page_number: 2,
			effective_status: "ELIGIBLE",
			effective_eligible: true,
			eligibility_source: "computed",
			flags: [],
			reasons: [{ code: "R_OK", source: "cur.t3_fusion", detail: "OK" }],
			is_stale: false,
			thumb_url: TINY_PNG_DATA_URL,
			extracted: {},
		},
	],
};

export const THRESHOLDS_MOCK: CurationThresholdsResponse = {
	config_hash: "cfg987654321abcd",
	curation_version: "1.0.0",
	stale_marked: 0,
	thresholds: {
		version: 1,
		reference_height: 1024,
		image: {
			hard_min_short_side: 240,
			soft_min_short_side: 480,
			max_pixels: 40_000_000,
			aspect: {
				strip_max: 0.35,
				banner_min: 2.6,
				page_range: [0.55, 0.85],
				spread_range: [1.15, 1.75],
			},
		},
		blank: {
			lum_std_max: 3.0,
			tail_ratio_min: 0.985,
			white_level: 248,
			black_level: 8,
		},
		low_information: {
			ink_ratio_max: 0.012,
			canny_density_max: 0.008,
			strict: false,
		},
		blur: { lap_var_1024_max: 45, canny_density_max: 0.02 },
		colorfulness: { color_page_min: 18 },
		dedup: {
			phash_hamming_near: 6,
			pdq_hamming_near: 28,
			pdq_quality_min: 50,
			credit_min_chapters: 3,
			credit_edge_ratio_min: 0.75,
			edge_window: 3,
		},
		structure: {
			panel_max_sane: 20,
			narrative_panel_range: [2, 12],
			narrative_bubble_in_panel_min: 1,
		},
		zeroshot: {
			enabled: "auto",
			margin_junk: 0.18,
			margin_keep: 0.12,
			margin_ambiguous: 0.06,
		},
		ocr_gating: { edge_window: 3, run_when_ambiguous: true },
		fusion: { mode: "rules", j_lo: -0.6, j_hi: 1.4, weights: {} },
		learned_lr: {},
		acceptance: {},
		sanity: { warn_if_excluded_or_review_ratio_over: 0.15 },
	},
};

export const WHAT_IF_MOCK: WhatIfReport = {
	mode: "what_if",
	total_evaluated: 50,
	changed_count: 3,
	transitions: { "REVIEW -> ELIGIBLE": 3 },
	examples: [],
	candidate_config_hash: "cand11223344",
};

export const INITIAL_PAGE_SETS_MOCK: PageSetDTO[] = [
	{
		set_id: "set-seed-1",
		name: "Tập chuẩn mở đầu",
		description: "Tập mẫu cho kiểm thử",
		kind: "static",
		frozen: false,
		counts: { selectable: 2, review: 0, blocked: 0 },
		spec: null,
		tags: [],
		created_at: "2026-11-30T00:00:00Z",
		updated_at: "2026-11-30T00:00:00Z",
	},
];

export function buildSelectionPreviewMock(
	spec: SelectionSpecV1,
): SelectionPreviewResponse {
	const allPages = [
		...GRID_PAGES_BY_MANGA["manga-csm"],
		...GRID_PAGES_BY_MANGA["manga-frieren"],
	];
	const includeReview = spec.eligibility?.mode === "include_review";
	const excludedUids = new Set<string>();
	for (const ex of spec.excludes ?? []) {
		if (ex.type === "page_uids") {
			for (const id of ex.ids) excludedUids.add(id);
		}
	}

	const matchedMap = new Map<string, SelectionGridPageItem>();
	for (const inc of spec.includes) {
		if (inc.type === "manga") {
			for (const mid of inc.manga_ids) {
				for (const item of GRID_PAGES_BY_MANGA[mid] ?? []) {
					if (!excludedUids.has(item.page_uid)) {
						matchedMap.set(item.page_uid, item);
					}
				}
			}
		} else if (inc.type === "page_uids") {
			for (const uid of inc.ids) {
				if (excludedUids.has(uid)) continue;
				const found = allPages.find((p) => p.page_uid === uid);
				if (found) matchedMap.set(uid, found);
			}
		} else if (inc.type === "page_set") {
			for (const item of GRID_PAGES_BY_MANGA["manga-frieren"]) {
				if (!excludedUids.has(item.page_uid)) {
					matchedMap.set(item.page_uid, item);
				}
			}
		}
	}

	const matchedItems = Array.from(matchedMap.values());
	const selectable: SelectionGridPageItem[] = [];
	const review: SelectionGridPageItem[] = [];
	const blocked: SelectionGridPageItem[] = [];
	const notCurated: SelectionGridPageItem[] = [];

	for (const it of matchedItems) {
		if (it.effective_status === "ELIGIBLE") {
			selectable.push(it);
		} else if (it.effective_status === "REVIEW") {
			if (includeReview) selectable.push(it);
			else review.push(it);
		} else if (it.effective_status === "PENDING") {
			notCurated.push(it);
		} else {
			blocked.push(it);
		}
	}

	const byMangaMap = new Map<
		string,
		{
			manga_id: string;
			title: string;
			matched: number;
			selectable: number;
			review: number;
			blocked: number;
			not_curated: number;
		}
	>();
	for (const it of matchedItems) {
		const title =
			MANGAS_MOCK.find((m) => m.id === it.manga_id)?.title ?? it.manga_id;
		const entry = byMangaMap.get(it.manga_id) ?? {
			manga_id: it.manga_id,
			title,
			matched: 0,
			selectable: 0,
			review: 0,
			blocked: 0,
			not_curated: 0,
		};
		entry.matched += 1;
		if (
			it.effective_status === "ELIGIBLE" ||
			(includeReview && it.effective_status === "REVIEW")
		) {
			entry.selectable += 1;
		} else if (it.effective_status === "REVIEW") {
			entry.review += 1;
		} else if (it.effective_status === "PENDING") {
			entry.not_curated += 1;
		} else {
			entry.blocked += 1;
		}
		byMangaMap.set(it.manga_id, entry);
	}

	return {
		spec_normalized: spec,
		spec_hash: "spec_hash_e2e_123456",
		totals: {
			matched: matchedItems.length,
			selectable: selectable.length,
			review: review.length,
			blocked: blocked.length,
			not_curated: notCurated.length,
			missing: 0,
		},
		by_reason: {},
		by_manga: Array.from(byMangaMap.values()),
		samples: {
			selectable: [],
			review: [],
			blocked: [],
			not_curated: [],
		},
		matched_page_uids: matchedItems.map((it) => it.page_uid),
		selectable_page_uids: selectable.map((it) => it.page_uid),
		unknown_manga_ids: [],
		reuse: null,
		context: null,
		hint: null,
	};
}
