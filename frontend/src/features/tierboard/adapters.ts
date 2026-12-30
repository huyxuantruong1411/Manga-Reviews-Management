import type { UpdateTierlistPayload } from "@/api/tierlists";
import type {
	TierboardDetail,
	TierboardHydratedItem,
	TierboardSettings,
	TierboardUpdatePayload,
} from "@/types/tierboard";
import type {
	CreatorRoleFilter,
	HydratedTierItem,
	HydratedTierRow,
	TierBoardSettings,
	TierlistAnalyticsSummary,
	TierlistDetail,
} from "@/types/tierlist";
import type { BoardState } from "./model";

export interface ItemCustomization {
	selected_cover_art_id?: string | null;
	selected_minio_key?: string | null;
	note?: string | null;
}

export interface CreatorBoardMeta {
	title: string;
	description?: string | null;
	category_tag: string;
	settings: Omit<TierBoardSettings, "excluded_manga_ids">;
}

export interface AdaptedCreatorBoard {
	board: BoardState;
	itemsById: Map<string, HydratedTierItem>;
	customizationsById: Map<string, ItemCustomization>;
	meta: CreatorBoardMeta;
}

export function isCreatorMetaEqual(
	a: CreatorBoardMeta | undefined,
	b: CreatorBoardMeta | undefined,
): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.title === b.title &&
		(a.description ?? null) === (b.description ?? null) &&
		a.category_tag === b.category_tag &&
		a.settings.card_aspect === b.settings.card_aspect &&
		a.settings.card_size === b.settings.card_size &&
		a.settings.show_title === b.settings.show_title &&
		a.settings.show_rating === b.settings.show_rating &&
		a.settings.show_role_badge === b.settings.show_role_badge &&
		a.settings.role_filter === b.settings.role_filter
	);
}

export function tierlistDetailToBoardState(
	detail: TierlistDetail,
): AdaptedCreatorBoard {
	const itemsById = new Map<string, HydratedTierItem>();
	const customizationsById = new Map<string, ItemCustomization>();

	const recordItem = (item: HydratedTierItem) => {
		itemsById.set(item.manga_id, item);
		customizationsById.set(item.manga_id, {
			selected_cover_art_id: item.selected_cover_art_id ?? null,
			selected_minio_key: item.selected_minio_key ?? null,
			note: item.note ?? null,
		});
	};

	const rows = detail.tiers.map((row) => {
		for (const item of row.items) recordItem(item);
		return {
			id: row.row_id,
			label: row.label,
			colorKey: row.color_key,
			description: row.description ?? null,
			itemIds: row.items.map((item) => item.manga_id),
		};
	});

	for (const item of detail.unranked_pool) recordItem(item);
	for (const item of detail.excluded_pool) recordItem(item);

	const { excluded_manga_ids: _excluded, ...restSettings } = detail.settings;
	const poolIds = detail.unranked_pool.map((i) => i.manga_id);
	const excludedIds = detail.excluded_pool.map((i) => i.manga_id);

	return {
		board: { rows, poolIds, excludedIds },
		itemsById,
		customizationsById,
		meta: {
			title: detail.title,
			description: detail.description ?? null,
			category_tag: detail.category_tag,
			settings: restSettings,
		},
	};
}

export function computeBoardAnalytics(
	board: BoardState,
	itemsById: ReadonlyMap<string, HydratedTierItem>,
	showRating: boolean,
	totalCreatorMangas: number,
): TierlistAnalyticsSummary {
	let rankedCount = 0;
	const scores: number[] = [];
	for (const row of board.rows) {
		rankedCount += row.itemIds.length;
		if (showRating) {
			for (const id of row.itemIds) {
				const score = itemsById.get(id)?.personal_rating;
				if (score !== null && score !== undefined) scores.push(score);
			}
		}
	}
	const overallAvg =
		showRating && scores.length > 0
			? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) /
				100
			: null;
	const total = Math.max(
		totalCreatorMangas,
		rankedCount + board.poolIds.length + board.excludedIds.length,
	);
	return {
		total_creator_mangas: total,
		ranked_count: rankedCount,
		unranked_count: board.poolIds.length,
		excluded_count: board.excludedIds.length,
		completion_pct:
			total > 0 ? Math.round((rankedCount / total) * 1000) / 10 : 0,
		overall_ranked_avg_rating: overallAvg,
	};
}

export function buildCreatorTierlistUpdatePayload(
	board: BoardState,
	customizationsById: ReadonlyMap<string, ItemCustomization>,
	meta: CreatorBoardMeta,
	expectedRevision: number,
): UpdateTierlistPayload {
	return {
		title: meta.title,
		description: meta.description ?? null,
		category_tag: meta.category_tag,
		settings: {
			...meta.settings,
			role_filter: "all",
			excluded_manga_ids: [...board.excludedIds],
		},
		tiers: board.rows.map((row) => ({
			row_id: row.id,
			label: row.label,
			color_key: row.colorKey,
			description: row.description,
			items: row.itemIds.map((mangaId) => {
				const custom = customizationsById.get(mangaId);
				return {
					manga_id: mangaId,
					selected_cover_art_id: custom?.selected_cover_art_id ?? null,
					selected_minio_key: custom?.selected_minio_key ?? null,
					note: custom?.note ?? null,
				};
			}),
		})),
		expected_revision: expectedRevision,
	};
}

export function hydrateTierlistDetailFromBoard(
	baseDetail: TierlistDetail,
	board: BoardState,
	itemsById: ReadonlyMap<string, HydratedTierItem>,
	customizationsById: ReadonlyMap<string, ItemCustomization>,
	meta: CreatorBoardMeta,
	revision: number,
): TierlistDetail {
	const mergeItem = (mangaId: string): HydratedTierItem | null => {
		const item = itemsById.get(mangaId);
		if (!item) return null;
		const custom = customizationsById.get(mangaId);
		if (!custom) return item;
		return {
			...item,
			selected_cover_art_id:
				custom.selected_cover_art_id ?? item.selected_cover_art_id ?? null,
			selected_minio_key:
				custom.selected_minio_key ?? item.selected_minio_key ?? null,
			note: custom.note ?? null,
		};
	};

	const tiers: HydratedTierRow[] = board.rows.map((row) => {
		const items = row.itemIds
			.map(mergeItem)
			.filter((i): i is HydratedTierItem => i !== null);
		const scores = items
			.map((i) => i.personal_rating)
			.filter((s): s is number => s !== null && s !== undefined);
		const averageRating =
			meta.settings.show_rating && scores.length > 0
				? Math.round(
						(scores.reduce((a, b) => a + b, 0) / scores.length) * 100,
					) / 100
				: null;
		return {
			row_id: row.id,
			label: row.label,
			color_key: row.colorKey,
			description: row.description,
			items,
			item_count: items.length,
			average_rating: averageRating,
		};
	});

	const unrankedPool = board.poolIds
		.map(mergeItem)
		.filter((i): i is HydratedTierItem => i !== null);
	const excludedPool = board.excludedIds
		.map(mergeItem)
		.filter((i): i is HydratedTierItem => i !== null);

	return {
		...baseDetail,
		title: meta.title,
		description: meta.description ?? null,
		category_tag: meta.category_tag,
		revision,
		settings: {
			...meta.settings,
			role_filter: "all",
			excluded_manga_ids: [...board.excludedIds],
		},
		tiers,
		unranked_pool: unrankedPool,
		excluded_pool: excludedPool,
		analytics: computeBoardAnalytics(
			board,
			itemsById,
			meta.settings.show_rating,
			baseDetail.analytics.total_creator_mangas,
		),
	};
}

export function matchesCreatorRoleFilter(
	itemRole: "author" | "artist" | "both" | undefined,
	filter: CreatorRoleFilter,
): boolean {
	if (filter === "all") return true;
	const role = itemRole ?? "both";
	return (
		role === filter ||
		(role === "both" && (filter === "author" || filter === "artist"))
	);
}

export interface GeneralBoardMeta {
	title: string;
	description?: string | null;
	settings: TierboardSettings;
}

export function isGeneralMetaEqual(
	a: GeneralBoardMeta | undefined,
	b: GeneralBoardMeta | undefined,
): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.title === b.title &&
		(a.description ?? null) === (b.description ?? null) &&
		a.settings.card_aspect === b.settings.card_aspect &&
		a.settings.card_size === b.settings.card_size &&
		a.settings.show_title === b.settings.show_title &&
		a.settings.show_rating === b.settings.show_rating
	);
}

export function tierboardDetailToBoardState(detail: TierboardDetail): {
	board: BoardState;
	itemsById: Map<string, TierboardHydratedItem>;
	customizationsById: Map<string, ItemCustomization>;
	meta: GeneralBoardMeta;
} {
	const itemsById = new Map<string, TierboardHydratedItem>();
	const customizationsById = new Map<string, ItemCustomization>();

	const recordItem = (item: TierboardHydratedItem) => {
		itemsById.set(item.manga_id, item);
		customizationsById.set(item.manga_id, {
			selected_cover_art_id: item.selected_cover_art_id ?? null,
			selected_minio_key: item.selected_minio_key ?? null,
			note: item.note ?? null,
		});
	};

	const rows = detail.tiers.map((row) => {
		for (const item of row.items) recordItem(item);
		return {
			id: row.row_id,
			label: row.label,
			colorKey: row.color_key,
			description: row.description ?? null,
			itemIds: row.items.map((i) => i.manga_id),
		};
	});

	for (const item of detail.unranked_pool) recordItem(item);
	for (const item of detail.excluded_pool) recordItem(item);

	return {
		board: {
			rows,
			poolIds: detail.unranked_pool.map((i) => i.manga_id),
			excludedIds: detail.excluded_pool.map((i) => i.manga_id),
		},
		itemsById,
		customizationsById,
		meta: {
			title: detail.title,
			description: detail.description ?? null,
			settings: { ...detail.settings },
		},
	};
}

export function buildTierboardUpdatePayload(
	board: BoardState,
	customizationsById: ReadonlyMap<string, ItemCustomization>,
	meta: GeneralBoardMeta,
	expectedRevision: number,
): TierboardUpdatePayload {
	return {
		title: meta.title,
		description: meta.description ?? null,
		settings: { ...meta.settings },
		excluded_ids: [...board.excludedIds],
		tiers: board.rows.map((row) => ({
			row_id: row.id,
			label: row.label,
			color_key: row.colorKey,
			description: row.description,
			items: row.itemIds.map((mangaId) => {
				const custom = customizationsById.get(mangaId);
				return {
					manga_id: mangaId,
					selected_cover_art_id: custom?.selected_cover_art_id ?? null,
					selected_minio_key: custom?.selected_minio_key ?? null,
					note: custom?.note ?? null,
				};
			}),
		})),
		expected_revision: expectedRevision,
	};
}

export function hydrateTierboardDetailFromBoard(
	baseDetail: TierboardDetail,
	board: BoardState,
	itemsById: ReadonlyMap<string, TierboardHydratedItem>,
	customizationsById: ReadonlyMap<string, ItemCustomization>,
	meta: GeneralBoardMeta,
	revision: number,
): TierboardDetail {
	const mergeItem = (id: string): TierboardHydratedItem | null => {
		const item = itemsById.get(id);
		if (!item) return null;
		const custom = customizationsById.get(id);
		if (!custom) return item;
		return {
			...item,
			selected_cover_art_id:
				custom.selected_cover_art_id ?? item.selected_cover_art_id ?? null,
			selected_minio_key:
				custom.selected_minio_key ?? item.selected_minio_key ?? null,
			note: custom.note ?? null,
		};
	};

	const tiers = board.rows.map((row) => {
		const items = row.itemIds
			.map(mergeItem)
			.filter((i): i is TierboardHydratedItem => i !== null);
		const scores = items
			.map((i) => i.personal_rating)
			.filter((s): s is number => s !== null && s !== undefined);
		const average_rating =
			meta.settings.show_rating && scores.length > 0
				? Math.round(
						(scores.reduce((a, b) => a + b, 0) / scores.length) * 100,
					) / 100
				: null;
		return {
			row_id: row.id,
			label: row.label,
			color_key: row.colorKey,
			description: row.description,
			items,
			item_count: items.length,
			average_rating,
		};
	});

	const unranked_pool = board.poolIds
		.map(mergeItem)
		.filter((i): i is TierboardHydratedItem => i !== null);
	const excluded_pool = board.excludedIds
		.map(mergeItem)
		.filter((i): i is TierboardHydratedItem => i !== null);

	const rankedCount = tiers.reduce((sum, r) => sum + r.items.length, 0);
	const totalActive = rankedCount + unranked_pool.length;
	return {
		...baseDetail,
		title: meta.title,
		description: meta.description ?? null,
		revision,
		settings: { ...meta.settings },
		tiers,
		unranked_pool,
		excluded_pool,
		analytics: {
			total_members: totalActive,
			ranked_count: rankedCount,
			unranked_count: unranked_pool.length,
			excluded_count: excluded_pool.length,
			completion_pct:
				totalActive > 0
					? Math.round((rankedCount / totalActive) * 1000) / 10
					: 0,
		},
	};
}
