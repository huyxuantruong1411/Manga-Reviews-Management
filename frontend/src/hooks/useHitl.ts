import { useCallback, useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import type {
	CalibrationTableDTO,
	DriftListResponseDTO,
	HitlClaimItem,
	HitlListResponseDTO,
	HitlSpeakerLink,
	QaSummaryDTO,
} from "@/types/semantic";

export function useHitl(
	statusFilter: string = "open",
	reasonFilter: string = "",
) {
	const [summary, setSummary] = useState<QaSummaryDTO | null>(null);
	const [hitlList, setHitlList] = useState<HitlListResponseDTO | null>(null);
	const [calTables, setCalTables] = useState<CalibrationTableDTO[]>([]);
	const [drift, setDrift] = useState<DriftListResponseDTO | null>(null);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const reload = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [sumRes, hitlRes, calRes, driftRes] = await Promise.all([
				semanticApi.getQaSummary(),
				semanticApi.listHitlItems({
					status: statusFilter || undefined,
					reason: reasonFilter || undefined,
					limit: 50,
				}),
				semanticApi.listCalibrationTables(),
				semanticApi.getDrift(),
			]);
			setSummary(sumRes);
			setHitlList(hitlRes);
			setCalTables(calRes.tables);
			setDrift(driftRes);
		} catch (err) {
			setError(
				err instanceof Error
					? err.message
					: "Không thể tải dữ liệu QA & hàng đợi HITL.",
			);
		} finally {
			setLoading(false);
		}
	}, [reasonFilter, statusFilter]);

	useEffect(() => {
		void reload();
	}, [reload]);

	const resolveItem = useCallback(
		async (
			itemId: string,
			decision: "accept" | "edit" | "reject",
			payload?: {
				edited_claims?: HitlClaimItem[];
				edited_speaker_links?: HitlSpeakerLink[];
				note?: string;
			},
		) => {
			setBusy(true);
			setError(null);
			try {
				await semanticApi.resolveHitlItem(itemId, {
					decision,
					edited_claims: payload?.edited_claims,
					edited_speaker_links: payload?.edited_speaker_links,
					note: payload?.note,
				});
				await reload();
			} catch (err) {
				setError(
					err instanceof Error ? err.message : "Không thể xử lý mục HITL.",
				);
			} finally {
				setBusy(false);
			}
		},
		[reload],
	);

	const undoItem = useCallback(
		async (itemId: string, reason?: string) => {
			setBusy(true);
			setError(null);
			try {
				await semanticApi.undoHitlItem(itemId, {
					reason: reason?.trim() || undefined,
				});
				await reload();
			} catch (err) {
				setError(
					err instanceof Error ? err.message : "Không thể hoàn tác mục HITL.",
				);
			} finally {
				setBusy(false);
			}
		},
		[reload],
	);

	const managePublishHold = useCallback(
		async (action: "lock" | "override", reason: string) => {
			setBusy(true);
			setError(null);
			try {
				await semanticApi.managePublishHold({ action, reason });
				await reload();
			} catch (err) {
				setError(
					err instanceof Error
						? err.message
						: "Không thể cập nhật khóa xuất bản PSI.",
				);
			} finally {
				setBusy(false);
			}
		},
		[reload],
	);

	const bulkResolveByReason = useCallback(
		async (body: {
			reason: string;
			decision: "accept" | "reject";
			note?: string;
			limit?: number;
		}) => {
			setBusy(true);
			setError(null);
			try {
				const res = await semanticApi.bulkResolveHitl(body);
				await reload();
				return res;
			} catch (err) {
				setError(
					err instanceof Error
						? err.message
						: "Không thể xử lý hàng loạt mục HITL.",
				);
				throw err;
			} finally {
				setBusy(false);
			}
		},
		[reload],
	);

	return {
		summary,
		hitlList,
		calTables,
		drift,
		loading,
		busy,
		error,
		reload,
		resolveItem,
		undoItem,
		managePublishHold,
		bulkResolveByReason,
	};
}
