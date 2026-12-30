import type React from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useLocation } from "react-router-dom";
import { semanticApi } from "@/api/semantic";
import { useRegisterShortcuts } from "@/hooks/useShortcuts";
import {
	type ClientActionTrace,
	type ClientTransferProgress,
	clearClientActions,
	getClientActions,
	getClientTransfers,
	subscribeClientActions,
	subscribeClientTransfers,
} from "@/lib/activityBus";
import type { ActivityEventDTO, ActivitySnapshotDTO } from "@/types/semantic";

export type ActivityDrawerTab = "live" | "logs" | "runtime" | "actions";
export type ActivityDrawerHeight = "sm" | "md" | "lg";

export interface ActivitySummary {
	mode: "idle" | "running" | "stalled" | "error";
	activeCount: number;
	stalledCount: number;
	pendingActionsCount: number;
	headline: string;
	subline: string;
}

interface ActivityContextValue {
	drawerOpen: boolean;
	setDrawerOpen: (open: boolean) => void;
	toggleDrawer: () => void;
	activeTab: ActivityDrawerTab;
	setActiveTab: (tab: ActivityDrawerTab) => void;
	openDrawerAt: (tab: ActivityDrawerTab) => void;
	drawerHeight: ActivityDrawerHeight;
	setDrawerHeight: (h: ActivityDrawerHeight) => void;
	snapshot: ActivitySnapshotDTO | null;
	semanticAvailable: boolean;
	events: ActivityEventDTO[];
	unifiedEvents: ActivityEventDTO[];
	actions: ClientActionTrace[];
	transfers: ClientTransferProgress[];
	sseConnected: boolean;
	summary: ActivitySummary;
	latestUnseenError: ClientActionTrace | null;
	dismissError: () => void;
	refreshSnapshot: () => Promise<void>;
	clearAllLogs: () => void;
}

const ActivityContext = createContext<ActivityContextValue | null>(null);

const MAX_EVENTS = 250;

export function parseUtcDate(iso: string | null | undefined): Date | null {
	if (!iso) return null;
	const raw = iso.trim();
	if (!raw) return null;
	const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
	const normalized =
		!hasTz && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)
			? `${raw.replace(" ", "T")}Z`
			: raw.replace(" ", "T");
	const d = new Date(normalized);
	return Number.isNaN(d.getTime()) ? null : d;
}

export function formatHeartbeatAge(
	seconds: number | null | undefined,
	isoFallback?: string | null,
): string {
	let s = seconds;
	if (s == null && isoFallback) {
		const dt = parseUtcDate(isoFallback);
		if (dt) {
			s = Math.max(0, Math.round((Date.now() - dt.getTime()) / 1000));
		}
	}
	if (s == null) return "—";
	if (s < 60) return `${s}s trước`;
	if (s < 3600) return `${Math.floor(s / 60)}p ${s % 60}s trước`;
	return `${Math.floor(s / 3600)}g ${Math.floor((s % 3600) / 60)}p trước`;
}

function normalizeSnapshot(raw: unknown): ActivitySnapshotDTO | null {
	if (!raw || typeof raw !== "object") return null;
	const obj = raw as Record<string, unknown>;
	const workerRaw = obj.worker;
	if (!workerRaw || typeof workerRaw !== "object") return null;
	const w = workerRaw as Record<string, unknown>;
	if (
		!w.services ||
		typeof w.services !== "object" ||
		!w.queues ||
		typeof w.queues !== "object"
	) {
		return null;
	}
	return {
		worker: {
			...(w as unknown as ActivitySnapshotDTO["worker"]),
			log_tail: Array.isArray(w.log_tail) ? w.log_tail : [],
		},
		active_pipelines: Array.isArray(obj.active_pipelines)
			? (obj.active_pipelines as ActivitySnapshotDTO["active_pipelines"])
			: [],
		active_curations: Array.isArray(obj.active_curations)
			? (obj.active_curations as ActivitySnapshotDTO["active_curations"])
			: [],
		active_jobs: Array.isArray(obj.active_jobs)
			? (obj.active_jobs as ActivitySnapshotDTO["active_jobs"])
			: [],
		active_ops: Array.isArray(obj.active_ops)
			? (obj.active_ops as ActivitySnapshotDTO["active_ops"])
			: [],
		active_exports: Array.isArray(obj.active_exports)
			? (obj.active_exports as ActivitySnapshotDTO["active_exports"])
			: [],
		events: Array.isArray(obj.events)
			? (obj.events as ActivitySnapshotDTO["events"])
			: [],
	};
}

export const ActivityProvider: React.FC<{ children: React.ReactNode }> = ({
	children,
}) => {
	const location = useLocation();
	const isDedicatedReaderRoute = /^\/manga\/[^/]+\/read\//.test(
		location.pathname,
	);
	const [drawerOpen, setDrawerOpen] = useState(false);
	const [activeTab, setActiveTab] = useState<ActivityDrawerTab>("live");
	const [drawerHeight, setDrawerHeight] = useState<ActivityDrawerHeight>("md");
	const [snapshot, setSnapshot] = useState<ActivitySnapshotDTO | null>(null);
	const [semanticAvailable, setSemanticAvailable] = useState(true);
	const [serverEvents, setServerEvents] = useState<ActivityEventDTO[]>([]);
	const [sseConnected, setSseConnected] = useState(false);
	const [dismissedErrorId, setDismissedErrorId] = useState<string | null>(null);
	const clearedBeforeTsRef = useRef<string | null>(null);

	const actions = useSyncExternalStore(
		subscribeClientActions,
		getClientActions,
		getClientActions,
	);
	const transfers = useSyncExternalStore(
		subscribeClientTransfers,
		getClientTransfers,
		getClientTransfers,
	);

	const mergeEvents = useCallback((incoming: ActivityEventDTO[]) => {
		if (!incoming.length) return;
		setServerEvents((prev) => {
			const cutoff = clearedBeforeTsRef.current;
			const map = new Map<string, ActivityEventDTO>();
			for (const item of prev) {
				if (cutoff && item.ts <= cutoff) continue;
				map.set(item.id, item);
			}
			for (const item of incoming) {
				if (!item?.id) continue;
				if (cutoff && item.ts <= cutoff) continue;
				map.set(item.id, item);
			}
			return Array.from(map.values())
				.sort((a, b) => a.ts.localeCompare(b.ts))
				.slice(-MAX_EVENTS);
		});
	}, []);

	const refreshSnapshot = useCallback(async () => {
		if (isDedicatedReaderRoute) {
			return;
		}
		try {
			const data = await semanticApi.getActivitySnapshot(120);
			const normalized = normalizeSnapshot(data);
			if (!normalized) {
				setSemanticAvailable(false);
				return;
			}
			setSemanticAvailable(true);
			setSnapshot(normalized);
			if (normalized.events.length > 0) {
				mergeEvents(normalized.events);
			}
		} catch {
			// Expected when Semantic Lab is disabled (503) or backend is temporarily unreachable
			setSemanticAvailable(false);
		}
	}, [isDedicatedReaderRoute, mergeEvents]);

	const hasActiveServerWork = useMemo(() => {
		if (!snapshot) return false;
		return (
			(snapshot.active_pipelines?.length ?? 0) > 0 ||
			(snapshot.active_curations?.length ?? 0) > 0 ||
			(snapshot.active_jobs?.length ?? 0) > 0 ||
			(snapshot.active_ops?.length ?? 0) > 0 ||
			(snapshot.active_exports?.length ?? 0) > 0
		);
	}, [snapshot]);

	const hasPendingActions = useMemo(
		() => actions.some((a) => a.status === "pending"),
		[actions],
	);
	const hasActiveTransfers = transfers.length > 0;

	// Initial load + listen for Global Settings / Tab 8 config changes
	useEffect(() => {
		if (isDedicatedReaderRoute) {
			return;
		}
		void refreshSnapshot();
		const onConfigChanged = () => {
			setSemanticAvailable(true);
			void refreshSnapshot();
		};
		window.addEventListener("semantic:config-changed", onConfigChanged);
		return () => {
			window.removeEventListener("semantic:config-changed", onConfigChanged);
		};
	}, [isDedicatedReaderRoute, refreshSnapshot]);

	// Adaptive polling: fast (3s) while active or drawer open; gentle (15s) when idle
	useEffect(() => {
		if (isDedicatedReaderRoute) {
			return;
		}
		if (!semanticAvailable && !drawerOpen && !hasPendingActions) {
			return;
		}
		const intervalMs =
			drawerOpen ||
			hasActiveServerWork ||
			hasPendingActions ||
			hasActiveTransfers
				? 3000
				: 15000;
		const id = window.setInterval(() => {
			void refreshSnapshot();
		}, intervalMs);
		return () => window.clearInterval(id);
	}, [
		isDedicatedReaderRoute,
		semanticAvailable,
		drawerOpen,
		hasActiveServerWork,
		hasPendingActions,
		hasActiveTransfers,
		refreshSnapshot,
	]);

	// SSE bridge when drawer is open or any work/request/download is actively running
	useEffect(() => {
		if (
			isDedicatedReaderRoute ||
			!semanticAvailable ||
			(!drawerOpen &&
				!hasActiveServerWork &&
				!hasPendingActions &&
				!hasActiveTransfers)
		) {
			setSseConnected(false);
			return;
		}
		if (typeof EventSource === "undefined") {
			return;
		}
		let closed = false;
		const es = new EventSource(semanticApi.getActivityStreamUrl());
		es.onopen = () => {
			if (!closed) setSseConnected(true);
		};
		es.onmessage = (msg) => {
			if (closed) return;
			try {
				const parsed = JSON.parse(msg.data) as {
					type?: string;
					events?: ActivityEventDTO[];
					event?: ActivityEventDTO;
				};
				if (parsed.type === "snapshot" && Array.isArray(parsed.events)) {
					mergeEvents(parsed.events);
				} else if (parsed.type === "event" && parsed.event) {
					mergeEvents([parsed.event]);
				}
			} catch {
				// Ignore malformed frames
			}
		};
		es.onerror = () => {
			if (!closed) setSseConnected(false);
		};
		return () => {
			closed = true;
			setSseConnected(false);
			es.close();
		};
	}, [
		isDedicatedReaderRoute,
		semanticAvailable,
		drawerOpen,
		hasActiveServerWork,
		hasPendingActions,
		hasActiveTransfers,
		mergeEvents,
	]);

	// Global keyboard shortcut Ctrl+` via unified shortcut registry
	useRegisterShortcuts([
		{
			id: "global.activity-drawer",
			scope: "global",
			keys: "mod+`",
			label: "Mở/đóng Nhật ký trực tiếp",
			group: "Điều hướng",
			allowInInput: false,
			ignoreModalGuard: true,
			handler: (e) => {
				e.preventDefault();
				setDrawerOpen((prev) => !prev);
			},
		},
	]);

	const toggleDrawer = useCallback(() => {
		setDrawerOpen((prev) => !prev);
	}, []);

	const openDrawerAt = useCallback((tab: ActivityDrawerTab) => {
		setActiveTab(tab);
		setDrawerOpen(true);
	}, []);

	const latestUnseenError = useMemo<ClientActionTrace | null>(() => {
		const head = actions[0];
		if (head?.status !== "error" || head.id === dismissedErrorId) {
			return null;
		}
		return head;
	}, [actions, dismissedErrorId]);

	const dismissError = useCallback(() => {
		if (latestUnseenError) {
			setDismissedErrorId(latestUnseenError.id);
		}
	}, [latestUnseenError]);

	const clearAllLogs = useCallback(() => {
		clearedBeforeTsRef.current = new Date().toISOString();
		setDismissedErrorId(null);
		setServerEvents([]);
		clearClientActions();
	}, []);

	// Merge client UI/API actions + backend telemetry events chronologically
	const unifiedEvents = useMemo<ActivityEventDTO[]>(() => {
		const uiEvents: ActivityEventDTO[] = actions.map((a) => ({
			id: a.id,
			ts: a.ts,
			source: "ui",
			level:
				a.status === "error"
					? "error"
					: a.status === "pending"
						? "info"
						: "info",
			message:
				a.status === "pending"
					? `[Đang gửi] ${a.label}${a.payloadSummary ? ` · ${a.payloadSummary}` : ""}`
					: a.status === "error"
						? `[Lỗi ${a.httpStatus != null ? `HTTP ${a.httpStatus}` : "Mạng"}] ${a.label}: ${a.errorDetail ?? "Thất bại"}${a.durationMs != null ? ` (${a.durationMs}ms)` : ""}`
						: `[HTTP ${a.httpStatus ?? 200}] ${a.label}${a.durationMs != null ? ` (${a.durationMs}ms)` : ""}${a.requestId ? ` · req=${a.requestId.slice(0, 8)}` : ""}`,
		}));
		return [...serverEvents, ...uiEvents]
			.sort((a, b) => a.ts.localeCompare(b.ts))
			.slice(-MAX_EVENTS);
	}, [serverEvents, actions]);

	const summary = useMemo<ActivitySummary>(() => {
		const pipelines = snapshot?.active_pipelines ?? [];
		const curations = snapshot?.active_curations ?? [];
		const jobs = snapshot?.active_jobs ?? [];
		const ops = snapshot?.active_ops ?? [];
		const exportsActive = snapshot?.active_exports ?? [];
		const stalledPipelines = pipelines.filter((p) => p.is_stalled);
		const stalledJobs = jobs.filter((j) => j.is_stalled);
		const totalStalled = stalledPipelines.length + stalledJobs.length;
		const pendingActionsCount = actions.filter(
			(a) => a.status === "pending",
		).length;
		const activeCount =
			pipelines.length +
			curations.length +
			jobs.length +
			ops.length +
			exportsActive.length +
			transfers.length +
			pendingActionsCount;

		if (totalStalled > 0) {
			if (stalledPipelines.length > 0) {
				const first = stalledPipelines[0];
				const age = formatHeartbeatAge(
					first.seconds_since_heartbeat,
					first.heartbeat_at,
				);
				return {
					mode: "stalled",
					activeCount,
					stalledCount: totalStalled,
					pendingActionsCount,
					headline: `Treo (${age}): ${first.name}`,
					subline:
						first.stall_reason ?? "Bấm để mở Console và giải phóng khóa Redis.",
				};
			}
			const firstJob = stalledJobs[0];
			const age = formatHeartbeatAge(
				firstJob.seconds_since_heartbeat,
				firstJob.heartbeat_at,
			);
			return {
				mode: "stalled",
				activeCount,
				stalledCount: totalStalled,
				pendingActionsCount,
				headline: `Treo (${age}): ${firstJob.name || firstJob.job_id}`,
				subline:
					firstJob.stall_reason ??
					"Bấm để mở Console để khôi phục hoặc hủy job.",
			};
		}

		if (pipelines.length > 0) {
			const p = pipelines[0];
			const stepText =
				p.current_step_label ||
				(p.state === "waiting_review"
					? "Đang chờ duyệt REVIEW"
					: "Đang điều phối pipeline…");
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline: `${p.name} (${p.overall_progress_pct}%)`,
				subline: stepText,
			};
		}

		if (curations.length > 0) {
			const c = curations[0];
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline: `Tinh tuyển (${c.progress_pct ?? 0}%)`,
				subline: c.current_step_label || "Đang quét tinh tuyển trang…",
			};
		}

		if (jobs.length > 0) {
			const j = jobs[0];
			const done = (j.progress?.done ?? 0) + (j.progress?.reused ?? 0);
			const total = Math.max(1, j.totals?.units_total ?? 1);
			const pct = Math.min(100, Math.round((done / total) * 100));
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline: `${j.name || j.job_id} (${pct}%)`,
				subline: j.active_stage
					? `Stage ${j.active_stage}`
					: "Đang trích xuất đặc trưng…",
			};
		}

		if (exportsActive.length > 0) {
			const ex = exportsActive[0];
			const countText =
				ex.total > 0 ? ` (${ex.current}/${ex.total} ${ex.unit})` : "";
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline: `Đóng gói ${ex.progress_pct}%`,
				subline: `${ex.step_label}${countText}`,
			};
		}

		if (transfers.length > 0) {
			const tr = transfers[0];
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline:
					tr.phase === "preparing"
						? `Đang tạo ${tr.filename}`
						: `Đang tải ${tr.filename} (${tr.progressPct}%)`,
				subline: tr.phaseLabel,
			};
		}

		if (ops.length > 0) {
			const o = ops[0];
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline: `Tác vụ ${o.kind}`,
				subline: "Đang thực thi chẩn đoán / cài đặt…",
			};
		}

		if (pendingActionsCount > 0) {
			const firstPending = actions.find((a) => a.status === "pending");
			return {
				mode: "running",
				activeCount,
				stalledCount: 0,
				pendingActionsCount,
				headline: firstPending?.label ?? "Đang xử lý yêu cầu…",
				subline: "Đang chờ phản hồi máy chủ…",
			};
		}

		if (latestUnseenError) {
			return {
				mode: "error",
				activeCount: 0,
				stalledCount: 0,
				pendingActionsCount: 0,
				headline:
					latestUnseenError.httpStatus != null
						? `Lỗi HTTP ${latestUnseenError.httpStatus}`
						: "Mất kết nối API",
				subline: `${latestUnseenError.label}${latestUnseenError.errorDetail ? ` — ${latestUnseenError.errorDetail}` : ""}`,
			};
		}

		return {
			mode: "idle",
			activeCount: 0,
			stalledCount: 0,
			pendingActionsCount: 0,
			headline: "Nhật ký trực tiếp",
			subline: actions[0]
				? `Gần nhất: ${actions[0].label}`
				: "Sẵn sàng theo dõi mọi thao tác & tiến trình",
		};
	}, [snapshot, actions, transfers, latestUnseenError]);

	const value = useMemo<ActivityContextValue>(
		() => ({
			drawerOpen,
			setDrawerOpen,
			toggleDrawer,
			activeTab,
			setActiveTab,
			openDrawerAt,
			drawerHeight,
			setDrawerHeight,
			snapshot,
			semanticAvailable,
			events: serverEvents,
			unifiedEvents,
			actions,
			transfers,
			sseConnected,
			summary,
			latestUnseenError,
			dismissError,
			refreshSnapshot,
			clearAllLogs,
		}),
		[
			drawerOpen,
			toggleDrawer,
			activeTab,
			openDrawerAt,
			drawerHeight,
			snapshot,
			semanticAvailable,
			serverEvents,
			unifiedEvents,
			actions,
			transfers,
			sseConnected,
			summary,
			latestUnseenError,
			dismissError,
			refreshSnapshot,
			clearAllLogs,
		],
	);

	return (
		<ActivityContext.Provider value={value}>
			{children}
		</ActivityContext.Provider>
	);
};

export function useActivityTracker(): ActivityContextValue {
	const ctx = useContext(ActivityContext);
	if (!ctx) {
		throw new Error(
			"useActivityTracker must be used inside <ActivityProvider>",
		);
	}
	return ctx;
}

export function useOptionalActivityTracker(): ActivityContextValue | null {
	return useContext(ActivityContext);
}
