import type {
	ListItemSource,
	MangaListAddFromFilterPayload,
	MangaListAddItemsResponse,
	MangaListCreatePayload,
	MangaListDetail,
	MangaListRemoveItemsResponse,
	MangaListResolvePayload,
	MangaListResolveResponse,
	MangaListSummary,
	MangaListUpdatePayload,
} from "../types/mangaList";
import client from "./client";

export async function listMangaLists(
	signal?: AbortSignal,
): Promise<MangaListSummary[]> {
	const res = await client.get<MangaListSummary[]>("/api/manga-lists", {
		signal,
	});
	return res.data;
}

export async function getMangaList(
	listId: string,
	signal?: AbortSignal,
): Promise<MangaListDetail> {
	const res = await client.get<MangaListDetail>(`/api/manga-lists/${listId}`, {
		signal,
	});
	return res.data;
}

export async function createMangaList(
	payload: MangaListCreatePayload,
): Promise<MangaListDetail> {
	const res = await client.post<MangaListDetail>("/api/manga-lists", payload);
	return res.data;
}

export async function updateMangaList(
	listId: string,
	payload: MangaListUpdatePayload,
): Promise<MangaListDetail> {
	const res = await client.patch<MangaListDetail>(
		`/api/manga-lists/${listId}`,
		payload,
	);
	return res.data;
}

export async function deleteMangaList(listId: string): Promise<void> {
	await client.delete(`/api/manga-lists/${listId}`);
}

export async function cloneMangaList(
	listId: string,
	newName?: string,
): Promise<MangaListDetail> {
	const res = await client.post<MangaListDetail>(
		`/api/manga-lists/${listId}/clone`,
		{ new_name: newName },
	);
	return res.data;
}

export async function addMangaListItems(
	listId: string,
	mangaIds: string[],
	source: ListItemSource = "manual",
	expectedRevision?: number,
): Promise<MangaListAddItemsResponse> {
	const res = await client.post<MangaListAddItemsResponse>(
		`/api/manga-lists/${listId}/items`,
		{
			manga_ids: mangaIds,
			source,
			expected_revision: expectedRevision,
		},
	);
	return res.data;
}

export async function removeMangaListItems(
	listId: string,
	mangaIds: string[],
	expectedRevision?: number,
): Promise<MangaListRemoveItemsResponse> {
	const res = await client.post<MangaListRemoveItemsResponse>(
		`/api/manga-lists/${listId}/items/remove`,
		{
			manga_ids: mangaIds,
			expected_revision: expectedRevision,
		},
	);
	return res.data;
}

export async function addMangaListItemsFromFilter(
	listId: string,
	payload: MangaListAddFromFilterPayload,
): Promise<MangaListAddItemsResponse> {
	const res = await client.post<MangaListAddItemsResponse>(
		`/api/manga-lists/${listId}/items/from-filter`,
		payload,
	);
	return res.data;
}

export async function resolveMangaListInputs(
	payload: MangaListResolvePayload,
): Promise<MangaListResolveResponse> {
	const res = await client.post<MangaListResolveResponse>(
		"/api/manga-lists/resolve",
		payload,
	);
	return res.data;
}

export async function downloadMangaListExport(
	listId: string,
	format: "json" | "csv",
	fallbackName = "manga-list",
): Promise<void> {
	const res = await client.get(`/api/manga-lists/${listId}/export`, {
		params: { format },
		responseType: "blob",
	});
	const blob = new Blob([res.data], {
		type:
			format === "csv"
				? "text/csv;charset=utf-8"
				: "application/json;charset=utf-8",
	});
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	const safeName = fallbackName.replace(/[^a-zA-Z0-9_-]+/g, "_");
	a.href = url;
	a.download = `${safeName || "manga-list"}.${format}`;
	a.click();
	URL.revokeObjectURL(url);
}
