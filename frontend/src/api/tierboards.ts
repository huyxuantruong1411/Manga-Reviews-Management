import type {
	PoolFilter,
	TierboardCreatePayload,
	TierboardDetail,
	TierboardImportPayload,
	TierboardImportPreviewResponse,
	TierboardPoolPreviewResponse,
	TierboardSummaryItem,
	TierboardSyncPayload,
	TierboardSyncPreviewResponse,
	TierboardUpdatePayload,
} from "../types/tierboard";
import client from "./client";

export async function previewTierboardPool(
	filter: PoolFilter,
	signal?: AbortSignal,
): Promise<TierboardPoolPreviewResponse> {
	const res = await client.post<TierboardPoolPreviewResponse>(
		"/api/tierboards/pool-preview",
		{ filter },
		{ signal },
	);
	return res.data;
}

export async function listTierboards(
	signal?: AbortSignal,
): Promise<TierboardSummaryItem[]> {
	const res = await client.get<TierboardSummaryItem[]>("/api/tierboards", {
		signal,
	});
	return res.data;
}

export async function getTierboard(
	boardId: string,
	signal?: AbortSignal,
): Promise<TierboardDetail> {
	const res = await client.get<TierboardDetail>(`/api/tierboards/${boardId}`, {
		signal,
	});
	return res.data;
}

export async function createTierboard(
	payload: TierboardCreatePayload,
): Promise<TierboardDetail> {
	const res = await client.post<TierboardDetail>("/api/tierboards", payload);
	return res.data;
}

export async function updateTierboard(
	boardId: string,
	payload: TierboardUpdatePayload,
): Promise<TierboardDetail> {
	const res = await client.put<TierboardDetail>(
		`/api/tierboards/${boardId}`,
		payload,
	);
	return res.data;
}

export async function deleteTierboard(boardId: string): Promise<void> {
	await client.delete(`/api/tierboards/${boardId}`);
}

export async function cloneTierboard(
	boardId: string,
	newTitle?: string,
): Promise<TierboardDetail> {
	const res = await client.post<TierboardDetail>(
		`/api/tierboards/${boardId}/clone`,
		{ new_title: newTitle },
	);
	return res.data;
}

export async function autoSeedTierboard(
	boardId: string,
): Promise<TierboardDetail> {
	const res = await client.post<TierboardDetail>(
		`/api/tierboards/${boardId}/auto-seed`,
	);
	return res.data;
}

export async function previewTierboardImport(
	boardId: string,
	mangaIds: string[],
): Promise<TierboardImportPreviewResponse> {
	const res = await client.post<TierboardImportPreviewResponse>(
		`/api/tierboards/${boardId}/import-preview`,
		{ manga_ids: mangaIds },
	);
	return res.data;
}

export async function importTierboardItems(
	boardId: string,
	payload: TierboardImportPayload,
): Promise<TierboardDetail> {
	const res = await client.post<TierboardDetail>(
		`/api/tierboards/${boardId}/import`,
		payload,
	);
	return res.data;
}

export async function previewTierboardSync(
	boardId: string,
	filter?: PoolFilter | null,
): Promise<TierboardSyncPreviewResponse> {
	const res = await client.post<TierboardSyncPreviewResponse>(
		`/api/tierboards/${boardId}/sync-preview`,
		{ filter: filter ?? undefined },
	);
	return res.data;
}

export async function syncTierboard(
	boardId: string,
	payload: TierboardSyncPayload,
): Promise<TierboardDetail> {
	const res = await client.post<TierboardDetail>(
		`/api/tierboards/${boardId}/sync`,
		payload,
	);
	return res.data;
}
