import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import {
	type AnalyticsPipelineMode,
	type AnalyticsPipelineStatus,
	activateRelease,
	cancelPipelineRun,
	fetchActiveManifest,
	fetchDatasetArrowBuffer,
	fetchPipelineStatus,
	fetchReleaseManifest,
	fetchReleasesList,
	type ReleaseManifest,
	type ReleaseSummaryItem,
	triggerPipelineRun,
} from "@/api/analyticsLab";
import { decodeArrowStream } from "@/lib/arrowLoader";
import { compareSemver } from "@/lib/insightScoring";
import type { ReleaseCapabilities } from "@/types/insights";

export const INSIGHTS_UI_VERSION = "1.1.0";

export function useActiveOrSelectedManifest(releaseId: string | null) {
	return useQuery<ReleaseManifest>({
		queryKey: ["analytics-lab", "manifest", releaseId ?? "active"],
		queryFn: () =>
			releaseId ? fetchReleaseManifest(releaseId) : fetchActiveManifest(),
		staleTime: releaseId ? Number.POSITIVE_INFINITY : 60_000,
		gcTime: 30 * 60_000,
		retry: 1,
	});
}

export function useReleasesList() {
	return useQuery<ReleaseSummaryItem[]>({
		queryKey: ["analytics-lab", "releases"],
		queryFn: () => fetchReleasesList(50),
		staleTime: 60_000,
		retry: 0,
	});
}

export function useArrowDataset<T extends object>(
	manifest: ReleaseManifest | null | undefined,
	datasetName: string,
	enabled = true,
) {
	const dsMeta = manifest?.datasets?.[datasetName];
	const isAvailable = Boolean(manifest && dsMeta?.enabled && enabled);

	return useQuery<T[]>({
		queryKey: [
			"analytics-lab",
			"dataset",
			manifest?.release_id ?? "",
			datasetName,
		],
		queryFn: async () => {
			if (!manifest) return [];
			const buffer = await fetchDatasetArrowBuffer(
				manifest.release_id,
				datasetName,
			);
			return decodeArrowStream<T>(buffer);
		},
		enabled: isAvailable,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 30 * 60_000,
		retry: 1,
	});
}

export function computeSnapshotAgeDays(
	snapshotDate: string | null | undefined,
): number | null {
	if (!snapshotDate) return null;
	const parsed = new Date(`${snapshotDate.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(parsed.getTime())) return null;
	const now = new Date();
	const todayUtc = Date.UTC(
		now.getUTCFullYear(),
		now.getUTCMonth(),
		now.getUTCDate(),
	);
	const diffMs = todayUtc - parsed.getTime();
	return Math.max(0, Math.floor(diffMs / 86_400_000));
}

export function useReleaseCapabilities(
	manifest: ReleaseManifest | null | undefined,
): ReleaseCapabilities | null {
	return useMemo(() => {
		if (!manifest) return null;
		const datasets = manifest.datasets ?? {};
		const hasInsightFeed = Boolean(datasets.gld_insight_feed?.enabled);
		const hasMangaProfile = Boolean(
			datasets.gld_manga_insight_profile?.enabled,
		);
		const hasFitBacktest = Boolean(datasets.gld_fit_backtest?.enabled);
		return {
			hasInsightFeed,
			hasMangaProfile,
			hasFitBacktest,
			isLegacyV1Release: !hasInsightFeed || !hasMangaProfile || !hasFitBacktest,
			snapshotAgeDays: computeSnapshotAgeDays(manifest.snapshot_date),
			requiresNewerUi:
				compareSemver(manifest.min_ui_version, INSIGHTS_UI_VERSION) > 0,
			manifest,
		};
	}, [manifest]);
}

export function usePipelineControl(opts?: {
	onReleasePublished?: (releaseId: string | null) => void;
}) {
	const queryClient = useQueryClient();
	const prevStatusRef = useRef<AnalyticsPipelineStatus["status"] | null>(null);
	const onPublishedRef = useRef(opts?.onReleasePublished);
	onPublishedRef.current = opts?.onReleasePublished;

	const statusQuery = useQuery<AnalyticsPipelineStatus>({
		queryKey: ["analytics-lab", "pipeline-status"],
		queryFn: fetchPipelineStatus,
		refetchInterval: (query) => {
			const st = query.state.data?.status;
			return st === "running" || st === "cancelling" ? 1500 : false;
		},
		retry: 0,
		staleTime: 5_000,
	});

	useEffect(() => {
		const data = statusQuery.data;
		if (!data) return;
		const prev = prevStatusRef.current;
		prevStatusRef.current = data.status;

		const wasActive = prev === "running" || prev === "cancelling";
		if (wasActive && data.status === "succeeded") {
			void queryClient.invalidateQueries({
				queryKey: ["analytics-lab", "manifest"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["analytics-lab", "releases"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["analytics-lab", "dataset"],
			});
			toast.success(
				data.last_release_id
					? `Đã cập nhật dữ liệu mới (${data.last_release_id})`
					: "Đã cập nhật dữ liệu phân tích mới",
			);
			onPublishedRef.current?.(data.last_release_id);
		} else if (wasActive && data.status === "failed") {
			toast.error(data.error_message || "Cập nhật dữ liệu thất bại");
		} else if (wasActive && data.status === "cancelled") {
			toast.info("Đã hủy cập nhật dữ liệu");
		}
	}, [statusQuery.data, queryClient]);

	const runMutation = useMutation({
		mutationFn: ({
			mode,
			forceExtract,
		}: {
			mode: AnalyticsPipelineMode;
			forceExtract: boolean;
		}) => triggerPipelineRun(mode, forceExtract),
		onSuccess: (next) => {
			queryClient.setQueryData(["analytics-lab", "pipeline-status"], next);
			prevStatusRef.current = next.status;
			toast.info(
				next.mode === "rebuild_latest"
					? "Đang tính lại từ snapshot cục bộ..."
					: "Đang trích xuất & cập nhật toàn bộ dữ liệu phân tích...",
			);
		},
		onError: (err) => {
			toast.error(
				err instanceof Error
					? err.message
					: "Không thể khởi chạy cập nhật dữ liệu",
			);
		},
	});

	const cancelMutation = useMutation({
		mutationFn: cancelPipelineRun,
		onSuccess: (next) => {
			queryClient.setQueryData(["analytics-lab", "pipeline-status"], next);
		},
		onError: (err) => {
			toast.error(
				err instanceof Error ? err.message : "Không thể hủy tiến trình",
			);
		},
	});

	const activateMutation = useMutation({
		mutationFn: (releaseId: string) => activateRelease(releaseId),
		onSuccess: (res) => {
			void queryClient.invalidateQueries({
				queryKey: ["analytics-lab", "manifest"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["analytics-lab", "releases"],
			});
			void queryClient.invalidateQueries({
				queryKey: ["analytics-lab", "dataset"],
			});
			toast.success(
				`Đã đặt ${res.active_release_id} làm phiên bản dữ liệu chính`,
			);
			onPublishedRef.current?.(res.active_release_id);
		},
		onError: (err) => {
			toast.error(
				err instanceof Error
					? err.message
					: "Không thể kích hoạt phiên bản dữ liệu",
			);
		},
	});

	const status = statusQuery.data ?? null;
	const isRunning =
		status?.status === "running" ||
		status?.status === "cancelling" ||
		runMutation.isPending;

	return {
		status,
		isRunning,
		isCancelling: cancelMutation.isPending || status?.status === "cancelling",
		isActivating: activateMutation.isPending,
		triggerRun: (mode: AnalyticsPipelineMode = "full", forceExtract = true) =>
			runMutation.mutate({ mode, forceExtract }),
		cancelRun: () => cancelMutation.mutate(),
		activateRelease: (releaseId: string) => activateMutation.mutate(releaseId),
		refetchStatus: statusQuery.refetch,
	};
}
