import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import client, { apiErrorMessage } from "@/api/client";
import type { MangaInsightProfileRow } from "@/types/insights";

export const MAX_BATCH_SIZE = 50;
const BATCH_CONCURRENCY = 3;

export type ActionOutcomeStatus = "succeeded" | "stale_conflict" | "failed";

export interface ActionOutcome {
	mangaId: string;
	status: ActionOutcomeStatus;
	message: string;
}

export interface BatchProgress {
	running: boolean;
	total: number;
	completed: number;
	succeeded: number;
	conflicts: number;
	failed: number;
	results: ActionOutcome[];
}

function readIdSet(key: string): Set<string> {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return new Set();
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
	} catch {
		return new Set();
	}
}

function writeIdSet(key: string, values: Set<string>): void {
	try {
		localStorage.setItem(key, JSON.stringify(Array.from(values)));
	} catch {
		// Ignore localStorage quota issues
	}
}

export interface UpdateMangaActionInput {
	kind: "status" | "rating" | "enrich" | "sync";
	manga: MangaInsightProfileRow;
	targetStatus?: string;
	targetRating?: number;
}

export function useInsightActions(releaseId: string | null) {
	const doneKey = `insights:done:${releaseId ?? "default"}`;
	const dismissedKey = `insights:dismissed:${releaseId ?? "default"}`;

	const [doneIds, setDoneIds] = useState<Set<string>>(() => readIdSet(doneKey));
	const [dismissedIds, setDismissedIds] = useState<Set<string>>(() =>
		readIdSet(dismissedKey),
	);
	const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
	const [batchProgress, setBatchProgress] = useState<BatchProgress>({
		running: false,
		total: 0,
		completed: 0,
		succeeded: 0,
		conflicts: 0,
		failed: 0,
		results: [],
	});

	useEffect(() => {
		setDoneIds(readIdSet(doneKey));
		setDismissedIds(readIdSet(dismissedKey));
	}, [doneKey, dismissedKey]);

	const markDone = useCallback(
		(mangaId: string) => {
			setDoneIds((prev) => {
				const next = new Set(prev);
				next.add(mangaId);
				writeIdSet(doneKey, next);
				return next;
			});
		},
		[doneKey],
	);

	const dismissInsight = useCallback(
		(insightId: string) => {
			setDismissedIds((prev) => {
				const next = new Set(prev);
				next.add(insightId);
				writeIdSet(dismissedKey, next);
				return next;
			});
			toast.success("Đã ẩn insight trong phiên bản snapshot này");
		},
		[dismissedKey],
	);

	const executeSingleAction = useCallback(
		async (
			input: UpdateMangaActionInput,
			silent = false,
		): Promise<ActionOutcome> => {
			const mangaId = input.manga.manga_id;
			setBusyIds((prev) => new Set(prev).add(mangaId));
			try {
				// Step 1: Pre-flight live read to detect changes since snapshot
				const liveResp = await client.get(
					`/api/manga/${encodeURIComponent(mangaId)}`,
				);
				const live = liveResp.data as {
					read_status?: string | null;
					personal_rating?: number | null;
				};

				if (
					input.kind === "status" &&
					live.read_status &&
					live.read_status !== input.manga.read_status
				) {
					const msg = `Đã thay đổi kể từ snapshot (live: ${live.read_status})`;
					if (!silent) toast.warning(msg);
					return { mangaId, status: "stale_conflict", message: msg };
				}
				if (
					input.kind === "rating" &&
					live.personal_rating !== null &&
					live.personal_rating !== undefined &&
					input.manga.personal_rating === null
				) {
					const msg = `Đã được chấm điểm (${live.personal_rating}/10) sau snapshot`;
					if (!silent) toast.warning(msg);
					return { mangaId, status: "stale_conflict", message: msg };
				}

				// Step 2: Execute via operational business API (never /api/analytics-lab/*)
				if (input.kind === "status" && input.targetStatus) {
					const formData = new FormData();
					formData.append(
						"metadata",
						JSON.stringify({ read_status: input.targetStatus }),
					);
					await client.put(
						`/api/manga/${encodeURIComponent(mangaId)}`,
						formData,
						{
							headers: { "Content-Type": "multipart/form-data" },
						},
					);
					markDone(mangaId);
					const msg = `Đã chuyển "${input.manga.manga_title}" từ ${input.manga.read_status} → ${input.targetStatus}. Sẽ phản ánh sau lần chạy pipeline tới.`;
					if (!silent) toast.success(msg);
					return { mangaId, status: "succeeded", message: msg };
				}

				if (input.kind === "rating" && typeof input.targetRating === "number") {
					const formData = new FormData();
					formData.append(
						"metadata",
						JSON.stringify({ personal_rating: input.targetRating }),
					);
					await client.put(
						`/api/manga/${encodeURIComponent(mangaId)}`,
						formData,
						{
							headers: { "Content-Type": "multipart/form-data" },
						},
					);
					markDone(mangaId);
					const msg = `Đã chấm ${input.targetRating}/10 cho "${input.manga.manga_title}". Sẽ phản ánh sau lần chạy pipeline tới.`;
					if (!silent) toast.success(msg);
					return { mangaId, status: "succeeded", message: msg };
				}

				if (input.kind === "enrich") {
					await client.post(
						`/api/manga/${encodeURIComponent(mangaId)}/enrich-trackers`,
					);
					markDone(mangaId);
					const msg = `Đã đồng bộ tracker cho "${input.manga.manga_title}".`;
					if (!silent) toast.success(msg);
					return { mangaId, status: "succeeded", message: msg };
				}

				if (input.kind === "sync") {
					await client.post(`/api/manga/${encodeURIComponent(mangaId)}/sync`);
					markDone(mangaId);
					const msg = `Đã đồng bộ metadata MangaDex cho "${input.manga.manga_title}".`;
					if (!silent) toast.success(msg);
					return { mangaId, status: "succeeded", message: msg };
				}

				return {
					mangaId,
					status: "failed",
					message: "Tham số hành động không hợp lệ",
				};
			} catch (err) {
				const msg = apiErrorMessage(err, "Thao tác thất bại");
				if (!silent) toast.error(msg);
				return { mangaId, status: "failed", message: msg };
			} finally {
				setBusyIds((prev) => {
					const next = new Set(prev);
					next.delete(mangaId);
					return next;
				});
			}
		},
		[markDone],
	);

	const executeBatch = useCallback(
		async (inputs: UpdateMangaActionInput[]) => {
			const limited = inputs.slice(0, MAX_BATCH_SIZE);
			if (limited.length === 0) return;

			setBatchProgress({
				running: true,
				total: limited.length,
				completed: 0,
				succeeded: 0,
				conflicts: 0,
				failed: 0,
				results: [],
			});

			let cursor = 0;
			const results: ActionOutcome[] = [];
			let succeeded = 0;
			let conflicts = 0;
			let failed = 0;

			const worker = async () => {
				while (cursor < limited.length) {
					const idx = cursor;
					cursor += 1;
					const item = limited[idx];
					const outcome = await executeSingleAction(item, true);
					results.push(outcome);
					if (outcome.status === "succeeded") succeeded += 1;
					else if (outcome.status === "stale_conflict") conflicts += 1;
					else failed += 1;

					setBatchProgress({
						running: true,
						total: limited.length,
						completed: results.length,
						succeeded,
						conflicts,
						failed,
						results: [...results],
					});
				}
			};

			const workers = Array.from(
				{ length: Math.min(BATCH_CONCURRENCY, limited.length) },
				() => worker(),
			);
			await Promise.all(workers);

			setBatchProgress({
				running: false,
				total: limited.length,
				completed: results.length,
				succeeded,
				conflicts,
				failed,
				results,
			});
			toast.success(
				`Hoàn tất xử lý hàng loạt: ${succeeded} thành công, ${conflicts} bỏ qua (conflict), ${failed} lỗi.`,
			);
		},
		[executeSingleAction],
	);

	const resetBatchSummary = useCallback(() => {
		setBatchProgress({
			running: false,
			total: 0,
			completed: 0,
			succeeded: 0,
			conflicts: 0,
			failed: 0,
			results: [],
		});
	}, []);

	return {
		doneIds,
		dismissedIds,
		busyIds,
		batchProgress,
		markDone,
		dismissInsight,
		executeSingleAction,
		executeBatch,
		resetBatchSummary,
	};
}
