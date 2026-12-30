import { useEffect, useMemo, useRef, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { useOptionalActivityTracker } from "@/hooks/useActivityTracker";
import type {
	ActiveExportOperationDTO,
	ActivityEventDTO,
} from "@/types/semantic";

export function createExportOperationId(prefix = "expop"): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface ExportOperationProgressState {
	operationId: string | null;
	phase: string;
	stepLabel: string;
	progressPct: number;
	current: number;
	total: number;
	unit: string;
	detail: string | null;
	elapsedSec: number;
	logs: ActivityEventDTO[];
}

export function useExportOperationProgress(
	operationId: string | null,
	isActive: boolean,
	fallbackStepLabel = "Đang gửi yêu cầu & khởi tạo trên máy chủ…",
): ExportOperationProgressState {
	const activity = useOptionalActivityTracker();
	const [polledOp, setPolledOp] = useState<ActiveExportOperationDTO | null>(
		null,
	);
	const [elapsedSec, setElapsedSec] = useState(0);
	const startedAtRef = useRef<number | null>(null);

	useEffect(() => {
		if (!isActive || !operationId) {
			startedAtRef.current = null;
			if (!isActive) {
				setPolledOp(null);
			}
			return;
		}
		if (startedAtRef.current == null) {
			startedAtRef.current = Date.now();
			setElapsedSec(0);
		}
		const timer = window.setInterval(() => {
			if (startedAtRef.current != null) {
				setElapsedSec((Date.now() - startedAtRef.current) / 1000);
			}
		}, 400);
		return () => window.clearInterval(timer);
	}, [isActive, operationId]);

	// Poll status endpoint as fallback whenever SSE is not connected
	useEffect(() => {
		if (!isActive || !operationId) return;
		let cancelled = false;

		const pollOnce = async () => {
			try {
				const data = await semanticApi.getExportOperationStatus(operationId);
				if (!cancelled && data) {
					setPolledOp(data);
				}
			} catch {
				// 404 before operation registers or network glitch — ignore while SSE/retry proceeds
			}
		};

		if (!activity?.sseConnected) {
			void pollOnce();
		}
		const intervalMs = activity?.sseConnected ? 4000 : 1200;
		const id = window.setInterval(() => {
			void pollOnce();
		}, intervalMs);

		return () => {
			cancelled = true;
			window.clearInterval(id);
		};
	}, [isActive, operationId, activity?.sseConnected]);

	const logs = useMemo<ActivityEventDTO[]>(() => {
		if (!operationId || !activity) return [];
		return activity.events
			.filter((ev) => ev.source === "export" && ev.run_id === operationId)
			.slice(-8);
	}, [activity, operationId]);

	const liveSnapshotOp = useMemo<ActiveExportOperationDTO | null>(() => {
		if (!operationId || !activity?.snapshot?.active_exports) return null;
		return (
			activity.snapshot.active_exports.find(
				(op) => op.operation_id === operationId,
			) ?? null
		);
	}, [activity?.snapshot?.active_exports, operationId]);

	return useMemo<ExportOperationProgressState>(() => {
		const latestLog = logs.length > 0 ? logs[logs.length - 1] : null;
		const bestOp = polledOp ?? liveSnapshotOp;
		const logPct =
			typeof latestLog?.metrics?.progress_pct === "number"
				? latestLog.metrics.progress_pct
				: null;

		const rawPct =
			logPct != null
				? bestOp
					? Math.max(logPct, bestOp.progress_pct)
					: logPct
				: (bestOp?.progress_pct ?? (isActive ? 3 : 0));

		const progressPct = Math.max(0, Math.min(100, Math.round(rawPct)));
		const phase =
			(typeof latestLog?.phase === "string" && latestLog.phase) ||
			bestOp?.phase ||
			"resolve";
		const stepLabel =
			(typeof latestLog?.step === "string" && latestLog.step) ||
			bestOp?.step_label ||
			fallbackStepLabel;
		const current =
			typeof latestLog?.current === "number"
				? latestLog.current
				: (bestOp?.current ?? 0);
		const total =
			typeof latestLog?.total === "number"
				? latestLog.total
				: (bestOp?.total ?? 0);
		const detail =
			(typeof latestLog?.metrics?.detail === "string" &&
				latestLog.metrics.detail) ||
			bestOp?.detail ||
			null;
		const unit = bestOp?.unit || "trang";

		return {
			operationId,
			phase,
			stepLabel,
			progressPct,
			current,
			total,
			unit,
			detail,
			elapsedSec,
			logs,
		};
	}, [
		operationId,
		logs,
		polledOp,
		liveSnapshotOp,
		isActive,
		fallbackStepLabel,
		elapsedSec,
	]);
}
