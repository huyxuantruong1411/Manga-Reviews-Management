import axios from "axios";
import {
	CheckCircle2,
	CheckSquare,
	ChevronDown,
	ChevronUp,
	Clock,
	Database,
	Edit2,
	Eye,
	FilterX,
	History,
	Image as ImageIcon,
	Layers,
	ListChecks,
	Loader2,
	Pause,
	Play,
	Plus,
	RefreshCw,
	Search,
	Settings,
	SlidersHorizontal,
	Square,
	Terminal,
	Trash2,
	X,
	XCircle,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import React, {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	AnimatedTabPanel,
	AnimatedTabPill,
} from "@/components/motion/MotionPrimitives";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/PageHeader";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useDeferredSwitch } from "@/hooks/useDeferredSwitch";
import client from "../api/client";
import { TableRowsSkeleton } from "../components/loading/PageSkeletons";
import { BlurredCover } from "../components/ui/BlurredCover";
import { GroupedTagSelector } from "../components/ui/GroupedTagSelector";
import { Skeleton } from "../components/ui/skeleton";
import { useAlert } from "../hooks/useAlert";
import { useConfirm } from "../hooks/useConfirm";
import { useMangaBlur } from "../hooks/useMangaBlur";

interface SyncPool {
	_id: string;
	name: string;
	description: string | null;
	enabled: boolean;
	filters: {
		read_statuses: string[];
		exclude_read_statuses: string[];
		publish_statuses: string[];
		content_ratings: string[];
		demographics: string[];
		tags: string[];
		exclude_tags: string[];
		original_languages: string[];
	};
	sync_options: {
		sync_metadata: boolean;
		sync_covers: boolean;
		sync_recommendations: boolean;
		sync_trackers?: boolean;
	};
	schedule: {
		type: "manual" | "interval";
		interval_hours: number | null;
	};
	last_synced_at: string | null;
}

interface SyncLog {
	_id: string;
	sync_config_id: string | null;
	manga_id: string;
	mangadex_id: string;
	manga_title: string;
	operation: string;
	status: "pending" | "running" | "completed" | "failed";
	details: {
		covers_synced: number;
		covers_failed: number;
		recommendations_found: number;
		errors: string[];
	};
	started_at: string;
	completed_at: string | null;
}

interface SyncRunItem {
	title: string;
	manga_id: string;
	status: "completed" | "failed";
	details: string;
}

interface SyncRun {
	_id: string;
	name: string;
	type: string;
	status: "running" | "completed" | "failed" | "cancelled";
	total_count: number;
	completed_count: number;
	failed_count: number;
	sync_options: {
		sync_metadata: boolean;
		sync_covers: boolean;
		sync_recommendations: boolean;
		sync_trackers?: boolean;
	};
	started_at: string;
	completed_at: string | null;
	logs: string[];
	items: SyncRunItem[];
}

interface SyncStats {
	total_synced_mangas: number;
	total_covers: number;
	total_recommendations_cached: number;
	last_synced_at: string | null;
}

interface LocalManga {
	_id: string;
	title: string;
	mangadex_id: string | null;
	status?: string;
	read_status?: string;
	content_rating?: string | null;
	cover_censored?: boolean;
	cover_url?: string | null;
}

interface Tag {
	_id: string;
	name: { en: string; vi?: string | null };
	group?: string;
}

type WorkspaceTab = "pools" | "batch" | "history" | "settings";

const RESOLUTION_OPTIONS = [
	{
		value: "original",
		title: "Original Quality",
		subtitle: "Lưu nguyên bản từ MangaDex, nét nhất cho trình đọc và Zoom.",
		badge: "Khuyên dùng",
	},
	{
		value: "512",
		title: "512px Balanced",
		subtitle: "Cân bằng dung lượng MinIO và tốc độ tải cho thư viện lớn.",
		badge: "Tiết kiệm",
	},
	{
		value: "256",
		title: "256px Compact",
		subtitle: "Tải nhanh nhất và tiết kiệm tối đa dung lượng lưu trữ.",
		badge: "Nhẹ",
	},
] as const;

export const SyncManagerPage: React.FC = () => {
	const { showAlert } = useAlert();
	const { confirm } = useConfirm();
	const { shouldBlur } = useMangaBlur();

	// Workspace navigation state
	const [activeWorkspaceTab, setActiveWorkspaceTab] =
		useState<WorkspaceTab>("pools");
	const {
		renderedKey: renderedWorkspaceTab,
		isSwitching: isWorkspaceSwitching,
	} = useDeferredSwitch(activeWorkspaceTab, {
		enabled: true,
		minSkeletonMs: 70,
	});

	// Core States
	const [pools, setPools] = useState<SyncPool[]>([]);
	const [logs, setLogs] = useState<SyncLog[]>([]);
	const [stats, setStats] = useState<SyncStats | null>(null);
	const [resolution, setResolution] = useState("original");
	const [tags, setTags] = useState<Tag[]>([]);

	const [loadingPools, setLoadingPools] = useState(true);
	const [loadingLogs, setLoadingLogs] = useState(true);
	const [savingSettings, setSavingSettings] = useState(false);
	const [executingPoolId, setExecutingPoolId] = useState<string | null>(null);

	// Pool Directory & Inspector states
	const [selectedPool, setSelectedPool] = useState<SyncPool | null>(null);
	const selectedPoolIdRef = useRef<string | null>(null);
	const [poolPreviewMangas, setPoolPreviewMangas] = useState<LocalManga[]>([]);
	const [loadingPoolPreview, setLoadingPoolPreview] = useState(false);

	const [poolSearch, setPoolSearch] = useState("");
	const [poolStatusFilter, setPoolStatusFilter] = useState<
		"all" | "enabled" | "disabled"
	>("all");
	const [poolPage, setPoolPage] = useState(1);
	const [poolPageSize, setPoolPageSize] = useState(6);

	const [poolPreviewSearch, setPoolPreviewSearch] = useState("");
	const [poolPreviewStatusFilter, setPoolPreviewStatusFilter] = useState("all");
	const [poolPreviewPage, setPoolPreviewPage] = useState(1);
	const [poolPreviewPageSize, setPoolPreviewPageSize] = useState(8);

	// Load All System Manga state
	const [loadingAllLocal, setLoadingAllLocal] = useState(false);

	// History Logs & Runs Tabs + Filtering + Pagination
	const [activeHistoryTab, setActiveHistoryTab] = useState<"items" | "runs">(
		"items",
	);
	const [syncRuns, setSyncRuns] = useState<SyncRun[]>([]);
	const [loadingRuns, setLoadingRuns] = useState(false);
	const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
	const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

	const [logSearch, setLogSearch] = useState("");
	const [logStatusFilter, setLogStatusFilter] = useState("all");
	const [logOpFilter, setLogOpFilter] = useState("all");
	const [logPage, setLogPage] = useState(1);
	const [logPageSize, setLogPageSize] = useState(15);

	const [runSearch, setRunSearch] = useState("");
	const [runStatusFilter, setRunStatusFilter] = useState("all");
	const [runTypeFilter, setRunTypeFilter] = useState("all");
	const [runPage, setRunPage] = useState(1);
	const [runPageSize, setRunPageSize] = useState(10);

	// Inside expanded SyncRun items filter + pagination
	const [expandedRunItemSearch, setExpandedRunItemSearch] = useState("");
	const [expandedRunItemStatus, setExpandedRunItemStatus] = useState<
		"all" | "completed" | "failed"
	>("all");
	const [expandedRunItemPage, setExpandedRunItemPage] = useState(1);

	// Sequential Sync Runner States
	const [isRunnerOpen, setIsRunnerOpen] = useState(false);
	const [runnerTitle, setRunnerTitle] = useState("");
	const [runnerMangas, setRunnerMangas] = useState<LocalManga[]>([]);
	const [runnerIndex, setRunnerIndex] = useState(0);
	const [runnerStatus, setRunnerStatus] = useState<
		"idle" | "running" | "paused" | "completed" | "cancelled"
	>("idle");
	const [runnerStats, setRunnerStats] = useState({
		completed: 0,
		failed: 0,
		coversSynced: 0,
		recsSynced: 0,
		apiRequests: 0,
	});
	const [runnerLogs, setRunnerLogs] = useState<string[]>([]);
	const [runnerElapsed, setRunnerElapsed] = useState(0);

	// Concurrency & Workers Configuration
	const [concurrency, setConcurrency] = useState(5);
	const [activeWorkersCount, setActiveWorkersCount] = useState(0);
	const [selectedConcurrency, setSelectedConcurrency] = useState(5);

	// Runner Refs to control synchronous loop
	const runnerIsPausedRef = useRef(false);
	const runnerCancelledRef = useRef(false);
	const activeTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const workerControllersRef = useRef<{ [workerId: number]: AbortController }>(
		{},
	);
	const queueRef = useRef<number[]>([]);
	const activeWorkersRef = useRef<number>(0);

	// Batch Sync States
	const [searchQuery, setSearchQuery] = useState("");
	const [batchPublishFilter, setBatchPublishFilter] = useState("all");
	const [batchReadFilter, setBatchReadFilter] = useState("all");
	const [batchPage, setBatchPage] = useState(1);
	const [batchPageSize, setBatchPageSize] = useState(15);
	const [localMangas, setLocalMangas] = useState<LocalManga[]>([]);
	const [loadingBatchMangas, setLoadingBatchMangas] = useState(false);
	const [selectedMangaIds, setSelectedMangaIds] = useState<string[]>([]);
	const [batchOptions, setBatchOptions] = useState({
		sync_metadata: true,
		sync_covers: false,
		sync_recommendations: false,
		sync_trackers: false,
	});
	const [batchSyncing, setBatchSyncing] = useState(false);

	// Preview Modal
	const [isPreviewOpen, setIsPreviewOpen] = useState(false);
	const [previewPoolName, setPreviewPoolName] = useState("");
	const [previewMangas, setPreviewMangas] = useState<LocalManga[]>([]);
	const [loadingPreview, setLoadingPreview] = useState(false);
	const [modalPreviewSearch, setModalPreviewSearch] = useState("");
	const [modalPreviewPage, setModalPreviewPage] = useState(1);

	// Pool Modal States
	const [isPoolModalOpen, setIsPoolModalOpen] = useState(false);
	const [editingPool, setEditingPool] = useState<SyncPool | null>(null);
	const [poolName, setPoolName] = useState("");
	const [poolDesc, setPoolDesc] = useState("");
	const [poolEnabled, setPoolEnabled] = useState(true);

	// Pool Filters Form State
	const [poolReadStatuses, setPoolReadStatuses] = useState<string[]>([]);
	const [poolPublishStatuses, setPoolPublishStatuses] = useState<string[]>([]);
	const [poolContentRatings, setPoolContentRatings] = useState<string[]>([]);
	const [poolDemographics, setPoolDemographics] = useState<string[]>([]);
	const [poolTagsInclude, setPoolTagsInclude] = useState<string[]>([]);
	const [poolTagsExclude, setPoolTagsExclude] = useState<string[]>([]);
	const [poolLanguages, setPoolLanguages] = useState<string[]>([]);

	// Pool Sync Options Form State
	const [poolSyncOptions, setPoolSyncOptions] = useState({
		sync_metadata: true,
		sync_covers: false,
		sync_recommendations: false,
		sync_trackers: false,
	});

	// Pool Schedule
	const [scheduleType, setScheduleType] = useState<"manual" | "interval">(
		"manual",
	);
	const [intervalHours, setIntervalHours] = useState<number | "">("");

	// Keep ref synced for auto-selection checks
	useEffect(() => {
		selectedPoolIdRef.current = selectedPool?._id ?? null;
	}, [selectedPool]);

	// Escape handler for Modals
	useEffect(() => {
		if (!isPreviewOpen && !isPoolModalOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (isPreviewOpen) setIsPreviewOpen(false);
				if (isPoolModalOpen) setIsPoolModalOpen(false);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isPreviewOpen, isPoolModalOpen]);

	// Load preview data when a pool is selected
	const handleSelectPool = useCallback(async (pool: SyncPool) => {
		setSelectedPool(pool);
		setPoolPreviewSearch("");
		setPoolPreviewStatusFilter("all");
		setPoolPreviewPage(1);
		try {
			setLoadingPoolPreview(true);
			const res = await client.post(`/api/sync/pools/${pool._id}/preview`);
			setPoolPreviewMangas(res.data || []);
		} catch (err) {
			console.error("Failed to load pool preview:", err);
			setPoolPreviewMangas([]);
		} finally {
			setLoadingPoolPreview(false);
		}
	}, []);

	// Fetch functions
	const fetchStats = useCallback(async () => {
		try {
			const res = await client.get("/api/sync/stats");
			setStats(res.data);
		} catch (err) {
			console.error("Failed to load stats:", err);
		}
	}, []);

	const fetchSettings = useCallback(async () => {
		try {
			const res = await client.get("/api/sync/settings");
			setResolution(res.data.cover_resolution || "original");
		} catch (err) {
			console.error("Failed to load settings:", err);
		}
	}, []);

	const fetchPools = useCallback(async () => {
		try {
			setLoadingPools(true);
			const res = await client.get("/api/sync/pools");
			const poolList: SyncPool[] = Array.isArray(res.data) ? res.data : [];
			setPools(poolList);

			const currentId = selectedPoolIdRef.current;
			const matchingCurrent = currentId
				? poolList.find((p) => p._id === currentId)
				: null;

			if (matchingCurrent) {
				setSelectedPool(matchingCurrent);
			} else if (poolList.length > 0) {
				void handleSelectPool(poolList[0]);
			} else {
				setSelectedPool(null);
				setPoolPreviewMangas([]);
			}
		} catch (err) {
			console.error("Failed to load pools:", err);
		} finally {
			setLoadingPools(false);
		}
	}, [handleSelectPool]);

	const fetchLogs = useCallback(async () => {
		try {
			setLoadingLogs(true);
			const res = await client.get("/api/sync/logs", {
				params: { limit: 200 },
			});
			setLogs(Array.isArray(res.data) ? res.data : []);
		} catch (err) {
			console.error("Failed to load sync logs:", err);
		} finally {
			setLoadingLogs(false);
		}
	}, []);

	const fetchSyncRuns = useCallback(async () => {
		try {
			setLoadingRuns(true);
			const res = await client.get("/api/sync/runs", {
				params: { limit: 100 },
			});
			setSyncRuns(Array.isArray(res.data) ? res.data : []);
		} catch (err) {
			console.error("Failed to load sync runs:", err);
		} finally {
			setLoadingRuns(false);
		}
	}, []);

	const fetchTags = useCallback(async () => {
		try {
			const res = await client.get("/api/tags/");
			setTags(Array.isArray(res.data) ? res.data : []);
		} catch (err) {
			console.error("Failed to fetch tags:", err);
		}
	}, []);

	const fetchLocalMangas = useCallback(async () => {
		try {
			setLoadingBatchMangas(true);
			const res = await client.get("/api/manga/", {
				params: { search: searchQuery, limit: 200 },
			});
			const items: LocalManga[] = Array.isArray(res.data?.items)
				? res.data.items
				: [];
			const syncable = items.filter((m) => m.mangadex_id !== null);
			setLocalMangas(syncable);
		} catch (err) {
			console.error("Failed to load local mangas:", err);
		} finally {
			setLoadingBatchMangas(false);
		}
	}, [searchQuery]);

	useEffect(() => {
		void fetchStats();
		void fetchSettings();
		void fetchPools();
		void fetchLogs();
		void fetchSyncRuns();
		void fetchTags();
	}, [
		fetchLogs,
		fetchPools,
		fetchSettings,
		fetchStats,
		fetchSyncRuns,
		fetchTags,
	]);

	useEffect(() => {
		void fetchLocalMangas();
	}, [fetchLocalMangas]);

	// Reset pagination indices on filter changes
	useEffect(() => {
		setPoolPage(1);
	}, [poolSearch, poolStatusFilter, poolPageSize]);

	useEffect(() => {
		setPoolPreviewPage(1);
	}, [poolPreviewSearch, poolPreviewStatusFilter, poolPreviewPageSize]);

	useEffect(() => {
		setBatchPage(1);
	}, [searchQuery, batchPublishFilter, batchReadFilter, batchPageSize]);

	useEffect(() => {
		setLogPage(1);
	}, [logSearch, logStatusFilter, logOpFilter, logPageSize]);

	useEffect(() => {
		setRunPage(1);
	}, [runSearch, runStatusFilter, runTypeFilter, runPageSize]);

	useEffect(() => {
		setExpandedRunItemPage(1);
	}, [expandedRunId, expandedRunItemSearch, expandedRunItemStatus]);

	useEffect(() => {
		setModalPreviewPage(1);
	}, [modalPreviewSearch, isPreviewOpen]);

	// Filtered & Paginated Data Computations
	const filteredPools = useMemo(() => {
		const q = poolSearch.trim().toLowerCase();
		return pools.filter((pool) => {
			if (poolStatusFilter === "enabled" && !pool.enabled) return false;
			if (poolStatusFilter === "disabled" && pool.enabled) return false;
			if (q) {
				const hitName = pool.name.toLowerCase().includes(q);
				const hitDesc = (pool.description || "").toLowerCase().includes(q);
				if (!hitName && !hitDesc) return false;
			}
			return true;
		});
	}, [pools, poolSearch, poolStatusFilter]);

	const paginatedPools = useMemo(() => {
		const start = (poolPage - 1) * poolPageSize;
		return filteredPools.slice(start, start + poolPageSize);
	}, [filteredPools, poolPage, poolPageSize]);

	const filteredPoolPreviewMangas = useMemo(() => {
		const q = poolPreviewSearch.trim().toLowerCase();
		return poolPreviewMangas.filter((m) => {
			if (
				poolPreviewStatusFilter !== "all" &&
				(m.status || "unknown").toLowerCase() !== poolPreviewStatusFilter
			) {
				return false;
			}
			if (q && !m.title.toLowerCase().includes(q)) return false;
			return true;
		});
	}, [poolPreviewMangas, poolPreviewSearch, poolPreviewStatusFilter]);

	const paginatedPoolPreviewMangas = useMemo(() => {
		const start = (poolPreviewPage - 1) * poolPreviewPageSize;
		return filteredPoolPreviewMangas.slice(start, start + poolPreviewPageSize);
	}, [filteredPoolPreviewMangas, poolPreviewPage, poolPreviewPageSize]);

	const filteredBatchMangas = useMemo(() => {
		return localMangas.filter((m) => {
			if (
				batchPublishFilter !== "all" &&
				(m.status || "unknown").toLowerCase() !== batchPublishFilter
			) {
				return false;
			}
			if (
				batchReadFilter !== "all" &&
				(m.read_status || "unread").toLowerCase() !== batchReadFilter
			) {
				return false;
			}
			return true;
		});
	}, [localMangas, batchPublishFilter, batchReadFilter]);

	const paginatedBatchMangas = useMemo(() => {
		const start = (batchPage - 1) * batchPageSize;
		return filteredBatchMangas.slice(start, start + batchPageSize);
	}, [filteredBatchMangas, batchPage, batchPageSize]);

	const distinctLogOperations = useMemo(() => {
		const set = new Set<string>();
		for (const l of logs) {
			if (l.operation) set.add(l.operation);
		}
		return Array.from(set).sort();
	}, [logs]);

	const filteredLogs = useMemo(() => {
		const q = logSearch.trim().toLowerCase();
		return logs.filter((log) => {
			if (logStatusFilter !== "all" && log.status !== logStatusFilter) {
				return false;
			}
			if (logOpFilter !== "all" && log.operation !== logOpFilter) {
				return false;
			}
			if (q) {
				const hitTitle = (log.manga_title || "").toLowerCase().includes(q);
				const hitDex = (log.mangadex_id || "").toLowerCase().includes(q);
				if (!hitTitle && !hitDex) return false;
			}
			return true;
		});
	}, [logs, logSearch, logStatusFilter, logOpFilter]);

	const paginatedLogs = useMemo(() => {
		const start = (logPage - 1) * logPageSize;
		return filteredLogs.slice(start, start + logPageSize);
	}, [filteredLogs, logPage, logPageSize]);

	const filteredRuns = useMemo(() => {
		const q = runSearch.trim().toLowerCase();
		return syncRuns.filter((run) => {
			if (runStatusFilter !== "all" && run.status !== runStatusFilter) {
				return false;
			}
			if (runTypeFilter !== "all" && run.type !== runTypeFilter) {
				return false;
			}
			if (q && !run.name.toLowerCase().includes(q)) {
				return false;
			}
			return true;
		});
	}, [syncRuns, runSearch, runStatusFilter, runTypeFilter]);

	const paginatedRuns = useMemo(() => {
		const start = (runPage - 1) * runPageSize;
		return filteredRuns.slice(start, start + runPageSize);
	}, [filteredRuns, runPage, runPageSize]);

	const filteredModalPreviewMangas = useMemo(() => {
		const q = modalPreviewSearch.trim().toLowerCase();
		if (!q) return previewMangas;
		return previewMangas.filter((m) => m.title.toLowerCase().includes(q));
	}, [previewMangas, modalPreviewSearch]);

	const paginatedModalPreviewMangas = useMemo(() => {
		const modalPageSize = 12;
		const start = (modalPreviewPage - 1) * modalPageSize;
		return filteredModalPreviewMangas.slice(start, start + modalPageSize);
	}, [filteredModalPreviewMangas, modalPreviewPage]);

	// Load and select all library manga (override pagination limit)
	const handleLoadAndSelectAll = async () => {
		try {
			setLoadingAllLocal(true);
			showAlert({
				title: "Loading Library Titles",
				message: "Fetching all synced titles from database...",
				type: "info",
			});
			const res = await client.get("/api/manga/", {
				params: { limit: 10000 },
			});
			const synclable = (res.data.items || []).filter(
				(m: LocalManga) => m.mangadex_id !== null,
			);
			setLocalMangas(synclable);
			setSelectedMangaIds(synclable.map((m: LocalManga) => m._id));
			showAlert({
				title: "Select All Complete",
				message: `Successfully loaded and selected all ${synclable.length} syncable titles.`,
				type: "success",
			});
		} catch (err) {
			console.error("Failed to load all local mangas:", err);
			showAlert({
				title: "Error",
				message: "Failed to retrieve all titles from database.",
				type: "error",
			});
		} finally {
			setLoadingAllLocal(false);
		}
	};

	// Control commands for the sequential sync runner
	const pauseRunner = () => {
		runnerIsPausedRef.current = true;
		setRunnerLogs((prev) => [
			...prev,
			`[${new Date().toLocaleTimeString()}] Sync paused by user. Aborting active requests...`,
		]);
		Object.values(workerControllersRef.current).forEach((c) => c.abort());
		setRunnerStatus("paused");
	};

	const resumeRunner = () => {
		runnerIsPausedRef.current = false;
		setRunnerLogs((prev) => [
			...prev,
			`[${new Date().toLocaleTimeString()}] Sync resumed.`,
		]);
		setRunnerStatus("running");
	};

	const cancelRunner = async () => {
		runnerCancelledRef.current = true;
		runnerIsPausedRef.current = false;
		if (activeTimerRef.current) {
			clearInterval(activeTimerRef.current);
			activeTimerRef.current = null;
		}
		setRunnerLogs((prev) => [
			...prev,
			`[${new Date().toLocaleTimeString()}] Cancelling sync run. Aborting active requests...`,
		]);
		Object.values(workerControllersRef.current).forEach((c) => c.abort());
		setRunnerStatus("cancelled");
	};

	// Trigger Sequential Sync from either a Pool or Batch
	const triggerSequentialSync = async (
		mangasToSync: LocalManga[],
		options: Record<string, boolean>,
		name: string,
		type: "pool" | "batch",
	) => {
		if (mangasToSync.length === 0) return;

		runnerIsPausedRef.current = false;
		runnerCancelledRef.current = false;

		queueRef.current = Array.from(
			{ length: mangasToSync.length },
			(_, idx) => idx,
		);
		workerControllersRef.current = {};

		const workerCount = concurrency;
		setSelectedConcurrency(workerCount);
		activeWorkersRef.current = workerCount;
		setActiveWorkersCount(workerCount);

		setIsRunnerOpen(true);
		setRunnerTitle(name);
		setRunnerMangas(mangasToSync);
		setRunnerIndex(0);
		setRunnerStatus("running");
		setRunnerElapsed(0);
		setRunnerStats({
			completed: 0,
			failed: 0,
			coversSynced: 0,
			recsSynced: 0,
			apiRequests: 0,
		});
		setRunnerLogs([
			`[${new Date().toLocaleTimeString()}] Starting sequential sync for '${name}' (${mangasToSync.length} titles) with ${workerCount} workers...`,
		]);

		let runId: string | null = null;
		try {
			const runRes = await client.post("/api/sync/runs", {
				name,
				type,
				total_count: mangasToSync.length,
				sync_options: options,
			});
			runId = runRes.data._id || runRes.data.id;
		} catch (err) {
			console.error("Failed to create sync run log:", err);
		}

		activeTimerRef.current = setInterval(() => {
			if (!runnerIsPausedRef.current) {
				setRunnerElapsed((prev) => prev + 1);
			}
		}, 1000);

		(async () => {
			let completedCount = 0;
			let failedCount = 0;
			let coversSyncedCount = 0;
			let recsSyncedCount = 0;
			let apiRequestsCount = 0;
			const logsAccumulator = [
				`Starting sequential sync for '${name}' (${mangasToSync.length} titles) with ${workerCount} workers...`,
			];
			const itemsTracker: SyncRunItem[] = [];

			const updateDB = async (
				finalStatus: string,
				finalLogs: string[],
				finalItems: SyncRunItem[],
			) => {
				if (!runId) return;
				try {
					await client.put(`/api/sync/runs/${runId}`, {
						status: finalStatus,
						completed_count: completedCount,
						failed_count: failedCount,
						logs: finalLogs,
						items: finalItems,
					});
				} catch (dbErr) {
					console.error("Failed to update sync run in DB:", dbErr);
				}
			};

			const runWorker = async (workerId: number) => {
				let localDelay = Math.max(300, 1500 / workerCount);

				while (true) {
					while (runnerIsPausedRef.current) {
						await new Promise((resolve) => setTimeout(resolve, 500));
						if (runnerCancelledRef.current) break;
					}

					if (runnerCancelledRef.current) {
						break;
					}

					const mangaIndex = queueRef.current.shift();
					if (mangaIndex === undefined) {
						break;
					}

					const currentManga = mangasToSync[mangaIndex];

					const startMsg = `[Worker ${workerId + 1}] Syncing '${currentManga.title}'...`;
					logsAccumulator.push(startMsg);
					setRunnerLogs((prev) => [
						...prev,
						`[${new Date().toLocaleTimeString()}] ${startMsg}`,
					]);

					apiRequestsCount++;
					setRunnerStats((prev) => ({
						...prev,
						apiRequests: apiRequestsCount,
					}));

					let success = false;
					let itemDetails = "";
					let cov = 0;
					let rec = 0;

					try {
						const controller = new AbortController();
						workerControllersRef.current[workerId] = controller;

						await new Promise<void>((resolve, reject) => {
							const timeout = setTimeout(resolve, localDelay);
							controller.signal.addEventListener("abort", () => {
								clearTimeout(timeout);
								reject(new DOMException("Aborted", "AbortError"));
							});
						});

						const res = await client.post(
							"/api/sync/single",
							{
								manga_id: currentManga._id,
								options,
							},
							{
								signal: controller.signal,
							},
						);

						if (res.data.status === "completed") {
							success = true;
							completedCount++;
							cov = res.data.details?.covers_synced || 0;
							rec = res.data.details?.recommendations_found || 0;
							coversSyncedCount += cov;
							recsSyncedCount += rec;

							itemDetails = `Success (Covers: ${cov}, Recs: ${rec})`;

							const successMsg = `[Worker ${workerId + 1}] Successfully synced '${currentManga.title}'.`;
							logsAccumulator.push(successMsg);
							setRunnerLogs((prev) => [
								...prev,
								`[${new Date().toLocaleTimeString()}] ${successMsg}`,
							]);

							localDelay = Math.max(300, localDelay * 0.9);
						} else {
							const errList = res.data.details?.errors || ["Sync failed"];
							const isSpecificMangaError = errList.some((err: string) => {
								const lower = err.toLowerCase();
								return (
									lower.includes("404") ||
									lower.includes("not found") ||
									lower.includes("no manga found")
								);
							});

							if (isSpecificMangaError) {
								failedCount++;
								itemDetails = `Failed: ${errList.join(", ")}`;

								const failMsg = `[Worker ${workerId + 1}] Failed to sync '${currentManga.title}': ${errList.join(", ")}`;
								logsAccumulator.push(failMsg);
								setRunnerLogs((prev) => [
									...prev,
									`[${new Date().toLocaleTimeString()}] ${failMsg}`,
								]);

								localDelay = Math.max(300, localDelay * 0.9);
							} else {
								const retryMsg = `[Worker ${workerId + 1}] Transient error on '${currentManga.title}': ${errList.join(", ")}. Retrying...`;
								logsAccumulator.push(retryMsg);
								setRunnerLogs((prev) => [
									...prev,
									`[${new Date().toLocaleTimeString()}] ${retryMsg}`,
								]);

								localDelay = Math.min(25000, localDelay * 2.5);
								queueRef.current.unshift(mangaIndex);
								delete workerControllersRef.current[workerId];
								continue;
							}
						}
					} catch (syncErr: unknown) {
						const errObj = syncErr as {
							name?: string;
							code?: string;
							message?: string;
							response?: { status?: number; data?: { detail?: unknown } };
						};
						if (
							axios.isCancel(syncErr) ||
							errObj.name === "AbortError" ||
							errObj.name === "CanceledError" ||
							errObj.code === "ERR_CANCELED"
						) {
							queueRef.current.unshift(mangaIndex);
							delete workerControllersRef.current[workerId];

							if (runnerCancelledRef.current) break;
							continue;
						}

						const rawErrMsg =
							errObj.response?.data?.detail ||
							errObj.message ||
							"Network error";
						const errMsgStr = Array.isArray(rawErrMsg)
							? rawErrMsg.join(", ")
							: String(rawErrMsg);
						const lowerError = errMsgStr.toLowerCase();
						const isSpecificMangaError =
							errObj.response?.status === 404 ||
							lowerError.includes("404") ||
							lowerError.includes("not found") ||
							lowerError.includes("no manga found");

						if (isSpecificMangaError) {
							failedCount++;
							itemDetails = `Error: ${errMsgStr}`;

							const errorMsg = `[Worker ${workerId + 1}] Error syncing '${currentManga.title}': ${errMsgStr}`;
							logsAccumulator.push(errorMsg);
							setRunnerLogs((prev) => [
								...prev,
								`[${new Date().toLocaleTimeString()}] ${errorMsg}`,
							]);

							localDelay = Math.max(300, localDelay * 0.9);
						} else {
							const errorMsg = `[Worker ${workerId + 1}] Transient error syncing '${currentManga.title}': ${errMsgStr}. Retrying...`;
							logsAccumulator.push(errorMsg);
							setRunnerLogs((prev) => [
								...prev,
								`[${new Date().toLocaleTimeString()}] ${errorMsg}`,
							]);

							const isRateLimited =
								errObj.response?.status === 429 ||
								lowerError.includes("429") ||
								lowerError.includes("rate limit") ||
								lowerError.includes("too many requests");

							const isForbiddenOrBlock =
								errObj.response?.status === 403 ||
								lowerError.includes("403") ||
								lowerError.includes("forbidden") ||
								lowerError.includes("blocked") ||
								lowerError.includes("captcha") ||
								lowerError.includes("cloudflare");

							const isOverloaded =
								errObj.response?.status === 503 ||
								errObj.response?.status === 502 ||
								lowerError.includes("503") ||
								lowerError.includes("502") ||
								lowerError.includes("overload") ||
								lowerError.includes("service unavailable") ||
								lowerError.includes("timeout");

							if (isRateLimited || isForbiddenOrBlock || isOverloaded) {
								localDelay = Math.min(25000, localDelay * 2.5);

								if (activeWorkersRef.current > 1) {
									activeWorkersRef.current--;
									setActiveWorkersCount(activeWorkersRef.current);

									const retireMsg = `[Worker ${workerId + 1}] Encountered rate limit/block/overload. Retiring worker to reduce API load. Active workers remaining: ${activeWorkersRef.current}`;
									logsAccumulator.push(retireMsg);
									setRunnerLogs((prev) => [
										...prev,
										`[${new Date().toLocaleTimeString()}] ${retireMsg}`,
									]);

									queueRef.current.unshift(mangaIndex);
									delete workerControllersRef.current[workerId];
									break;
								}
							} else {
								localDelay = Math.min(20000, localDelay * 1.5);
							}

							queueRef.current.unshift(mangaIndex);
							delete workerControllersRef.current[workerId];
							continue;
						}
					}

					delete workerControllersRef.current[workerId];

					setRunnerStats({
						completed: completedCount,
						failed: failedCount,
						coversSynced: coversSyncedCount,
						recsSynced: recsSyncedCount,
						apiRequests: apiRequestsCount,
					});

					setRunnerIndex(completedCount + failedCount);

					itemsTracker.push({
						title: currentManga.title,
						manga_id: currentManga._id,
						status: success ? "completed" : "failed",
						details: itemDetails,
					});

					await updateDB("running", logsAccumulator, itemsTracker);
				}
			};

			const workers = [];
			for (let w = 0; w < workerCount; w++) {
				workers.push(runWorker(w));
			}
			await Promise.all(workers);

			if (activeTimerRef.current) clearInterval(activeTimerRef.current);

			if (runnerCancelledRef.current) {
				const cancelMsg = "Sync run cancelled by user.";
				logsAccumulator.push(cancelMsg);
				setRunnerLogs((prev) => [
					...prev,
					`[${new Date().toLocaleTimeString()}] ${cancelMsg}`,
				]);
				setRunnerStatus("cancelled");
				await updateDB("cancelled", logsAccumulator, itemsTracker);
			} else {
				const doneMsg = `Sync run completed. ${completedCount} succeeded, ${failedCount} failed.`;
				logsAccumulator.push(doneMsg);
				setRunnerLogs((prev) => [
					...prev,
					`[${new Date().toLocaleTimeString()}] ${doneMsg}`,
				]);
				setRunnerStatus("completed");
				await updateDB("completed", logsAccumulator, itemsTracker);
			}
			void fetchStats();
			void fetchLogs();
			void fetchSyncRuns();
		})();
	};

	// Handle Settings Save
	const handleSaveSettings = async () => {
		try {
			setSavingSettings(true);
			await client.put("/api/sync/settings", { cover_resolution: resolution });
			showAlert({
				title: "Settings Saved",
				message: `Global sync resolution set to ${resolution === "original" ? "Original" : `${resolution}px`}.`,
				type: "success",
			});
			void fetchStats();
		} catch (err) {
			console.error("Failed to save settings:", err);
			showAlert({
				title: "Error",
				message: "Failed to update resolution settings.",
				type: "error",
			});
		} finally {
			setSavingSettings(false);
		}
	};

	// Trigger Pool Sync
	const handleExecutePool = async (poolId: string, name: string) => {
		try {
			setExecutingPoolId(poolId);
			showAlert({
				title: "Sync Process Started",
				message: `Sync pool '${name}' has been triggered in the background. Check Sync Logs & Runs.`,
				type: "info",
			});
			await client.post(`/api/sync/pools/${poolId}/execute`);

			setTimeout(() => {
				void fetchStats();
				void fetchLogs();
			}, 1000);
		} catch (err) {
			console.error("Failed to execute pool:", err);
			showAlert({
				title: "Trigger Failed",
				message: "Failed to trigger sync pool execution.",
				type: "error",
			});
		} finally {
			setExecutingPoolId(null);
		}
	};

	// Preview Pool matching titles (Modal)
	const handlePreviewPool = async (poolId: string, name: string) => {
		try {
			setLoadingPreview(true);
			setPreviewPoolName(name);
			setModalPreviewSearch("");
			setIsPreviewOpen(true);
			const res = await client.post(`/api/sync/pools/${poolId}/preview`);
			setPreviewMangas(res.data || []);
		} catch (err) {
			console.error("Failed to preview pool:", err);
			showAlert({
				title: "Preview Failed",
				message: "Failed to preview matching titles.",
				type: "error",
			});
			setIsPreviewOpen(false);
		} finally {
			setLoadingPreview(false);
		}
	};

	// Toggle Pool enabled status
	const handleTogglePool = async (pool: SyncPool) => {
		try {
			const updatedConfig = {
				name: pool.name,
				description: pool.description,
				enabled: !pool.enabled,
				filters: pool.filters,
				sync_options: pool.sync_options,
				schedule: pool.schedule,
			};
			await client.put(`/api/sync/pools/${pool._id}`, updatedConfig);
			setPools((prev) =>
				prev.map((p) =>
					p._id === pool._id ? { ...p, enabled: !pool.enabled } : p,
				),
			);
			if (selectedPool?._id === pool._id) {
				setSelectedPool((prev) =>
					prev ? { ...prev, enabled: !pool.enabled } : null,
				);
			}
			showAlert({
				title: `Pool ${!pool.enabled ? "Enabled" : "Disabled"}`,
				message: `Sync pool '${pool.name}' status has been updated.`,
				type: "success",
			});
		} catch (err) {
			console.error("Failed to toggle pool:", err);
		}
	};

	// Delete Pool
	const handleDeletePool = async (poolId: string, name: string) => {
		const ok = await confirm({
			title: `Xóa Sync Pool '${name}'?`,
			message: `Are you sure you want to delete sync pool '${name}'?`,
			confirmLabel: "Xóa Pool",
			cancelLabel: "Hủy",
			variant: "danger",
		});
		if (!ok) return;
		try {
			await client.delete(`/api/sync/pools/${poolId}`);
			const remaining = pools.filter((p) => p._id !== poolId);
			setPools(remaining);
			if (selectedPool?._id === poolId) {
				if (remaining.length > 0) {
					void handleSelectPool(remaining[0]);
				} else {
					setSelectedPool(null);
					setPoolPreviewMangas([]);
				}
			}
			showAlert({
				title: "Pool Deleted",
				message: `'${name}' pool has been removed.`,
				type: "success",
			});
		} catch (err) {
			console.error("Failed to delete pool:", err);
		}
	};

	// Abort all backend background active tasks
	const handleAbortAllBackground = async () => {
		const ok = await confirm({
			title: "Dừng toàn bộ tiến trình Sync?",
			message:
				"Are you sure you want to immediately abort ALL background synchronization processes? This will stop any active server-side sync tasks.",
			confirmLabel: "Dừng toàn bộ",
			cancelLabel: "Tiếp tục chạy",
			variant: "warning",
		});
		if (!ok) return;
		try {
			const res = await client.post("/api/sync/abort-active");
			showAlert({
				title: "Sync Aborted",
				message:
					res.data.message || "Successfully cancelled active background tasks.",
				type: "success",
			});
			void fetchStats();
			void fetchLogs();
			void fetchSyncRuns();
		} catch (err: unknown) {
			const errObj = err as { response?: { data?: { detail?: string } } };
			console.error("Failed to abort background tasks:", err);
			showAlert({
				title: "Abort Failed",
				message:
					errObj.response?.data?.detail ||
					"An error occurred while attempting to abort background tasks.",
				type: "error",
			});
		}
	};

	// Handle Edit/Create Modal Opening
	const handleOpenPoolModal = (pool: SyncPool | null = null) => {
		if (pool) {
			setEditingPool(pool);
			setPoolName(pool.name);
			setPoolDesc(pool.description || "");
			setPoolEnabled(pool.enabled);
			setPoolReadStatuses(pool.filters?.read_statuses || []);
			setPoolPublishStatuses(pool.filters?.publish_statuses || []);
			setPoolContentRatings(pool.filters?.content_ratings || []);
			setPoolDemographics(pool.filters?.demographics || []);
			setPoolTagsInclude(pool.filters?.tags || []);
			setPoolTagsExclude(pool.filters?.exclude_tags || []);
			setPoolLanguages(pool.filters?.original_languages || []);
			setPoolSyncOptions({
				sync_metadata: !!pool.sync_options?.sync_metadata,
				sync_covers: !!pool.sync_options?.sync_covers,
				sync_recommendations: !!pool.sync_options?.sync_recommendations,
				sync_trackers: !!pool.sync_options?.sync_trackers,
			});
			setScheduleType(
				pool.schedule?.type === "interval" ? "interval" : "manual",
			);
			setIntervalHours(pool.schedule?.interval_hours || "");
		} else {
			setEditingPool(null);
			setPoolName("");
			setPoolDesc("");
			setPoolEnabled(true);
			setPoolReadStatuses([]);
			setPoolPublishStatuses([]);
			setPoolContentRatings([]);
			setPoolDemographics([]);
			setPoolTagsInclude([]);
			setPoolTagsExclude([]);
			setPoolLanguages([]);
			setPoolSyncOptions({
				sync_metadata: true,
				sync_covers: false,
				sync_recommendations: false,
				sync_trackers: false,
			});
			setScheduleType("manual");
			setIntervalHours("");
		}

		setIsPoolModalOpen(true);
	};

	// Save Pool Configuration
	const handleSavePool = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!poolName.trim()) return;

		const payload = {
			name: poolName.trim(),
			description: poolDesc.trim() || null,
			enabled: poolEnabled,
			filters: {
				read_statuses: poolReadStatuses,
				exclude_read_statuses: [],
				publish_statuses: poolPublishStatuses,
				content_ratings: poolContentRatings,
				demographics: poolDemographics,
				tags: poolTagsInclude,
				exclude_tags: poolTagsExclude,
				original_languages: poolLanguages,
			},
			sync_options: poolSyncOptions,
			schedule: {
				type: scheduleType,
				interval_hours:
					scheduleType === "interval" && intervalHours !== ""
						? Number(intervalHours)
						: null,
			},
		};

		try {
			if (editingPool) {
				const res = await client.put(
					`/api/sync/pools/${editingPool._id}`,
					payload,
				);
				setPools((prev) =>
					prev.map((p) => (p._id === editingPool._id ? res.data : p)),
				);
				if (selectedPool?._id === editingPool._id) {
					void handleSelectPool(res.data);
				}
				showAlert({
					title: "Pool Updated",
					message: `Pool '${payload.name}' saved successfully.`,
					type: "success",
				});
			} else {
				const res = await client.post("/api/sync/pools", payload);
				setPools((prev) => [...prev, res.data]);
				void handleSelectPool(res.data);
				showAlert({
					title: "Pool Created",
					message: `Pool '${payload.name}' created successfully.`,
					type: "success",
				});
			}
			setIsPoolModalOpen(false);
		} catch (err) {
			console.error("Failed to save pool:", err);
			showAlert({
				title: "Save Failed",
				message: "An error occurred while saving the pool.",
				type: "error",
			});
		}
	};

	// Batch Sync execution
	const handleTriggerBatch = async () => {
		if (selectedMangaIds.length === 0) return;
		try {
			setBatchSyncing(true);
			showAlert({
				title: "Batch Sync Triggered",
				message: `Queued ${selectedMangaIds.length} titles for background synchronization.`,
				type: "info",
			});
			await client.post("/api/sync/batch", {
				manga_ids: selectedMangaIds,
				options: batchOptions,
			});

			setSelectedMangaIds([]);

			setTimeout(() => {
				void fetchStats();
				void fetchLogs();
			}, 1000);
		} catch (err) {
			console.error("Failed to trigger batch sync:", err);
		} finally {
			setBatchSyncing(false);
		}
	};

	const toggleSelectManga = (id: string) => {
		setSelectedMangaIds((prev) =>
			prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
		);
	};

	const toggleSelectAllFilteredBatch = () => {
		const filteredIds = filteredBatchMangas.map((m) => m._id);
		const allSelected =
			filteredIds.length > 0 &&
			filteredIds.every((id) => selectedMangaIds.includes(id));
		if (allSelected) {
			const set = new Set(filteredIds);
			setSelectedMangaIds((prev) => prev.filter((id) => !set.has(id)));
		} else {
			setSelectedMangaIds((prev) =>
				Array.from(new Set([...prev, ...filteredIds])),
			);
		}
	};

	const handleRefreshAll = () => {
		void fetchStats();
		void fetchPools();
		void fetchLogs();
		void fetchSyncRuns();
	};

	const getLogStatusBadge = (status: string) => {
		switch (status) {
			case "running":
				return (
					<span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400 rounded-full border border-blue-500/30">
						<Loader2 size={12} className="animate-spin" />
						Running
					</span>
				);
			case "completed":
				return (
					<span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 rounded-full border border-emerald-500/30">
						<CheckCircle2 size={12} />
						Completed
					</span>
				);
			case "failed":
				return (
					<span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 rounded-full border border-rose-500/30">
						<XCircle size={12} />
						Failed
					</span>
				);
			case "cancelled":
				return (
					<span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 rounded-full border border-amber-500/30">
						<XCircle size={12} />
						Cancelled
					</span>
				);
			default:
				return (
					<span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-zinc-500/15 text-zinc-600 dark:text-zinc-300 rounded-full border border-zinc-500/30">
						<Clock size={12} />
						Queued
					</span>
				);
		}
	};

	const getPoolTargetBadges = (opts: SyncPool["sync_options"]) => {
		const pills: Array<{ label: string; tone: string }> = [];
		if (opts.sync_metadata) {
			pills.push({
				label: "Metadata",
				tone: "bg-orange-500/10 text-[var(--brand-orange)] border-orange-500/25",
			});
		}
		if (opts.sync_covers) {
			pills.push({
				label: "Covers",
				tone: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25",
			});
		}
		if (opts.sync_recommendations) {
			pills.push({
				label: "Recs",
				tone: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/25",
			});
		}
		if (opts.sync_trackers) {
			pills.push({
				label: "Trackers",
				tone: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/25",
			});
		}
		return pills;
	};

	const getPoolFilterChips = (filters: SyncPool["filters"]) => {
		const chips: string[] = [];
		if (filters.read_statuses?.length) {
			chips.push(`${filters.read_statuses.length} Read`);
		}
		if (filters.publish_statuses?.length) {
			chips.push(`${filters.publish_statuses.length} Status`);
		}
		if (filters.tags?.length) {
			chips.push(`${filters.tags.length} Tags`);
		}
		if (filters.original_languages?.length) {
			chips.push(`${filters.original_languages.length} Lang`);
		}
		if (filters.content_ratings?.length) {
			chips.push(`${filters.content_ratings.length} Rating`);
		}
		return chips;
	};

	const runnerProgressPercent =
		runnerMangas.length > 0
			? Math.min(100, Math.round((runnerIndex / runnerMangas.length) * 100))
			: 0;

	const workspaceTabs: Array<{
		id: WorkspaceTab;
		label: string;
		icon: React.ReactNode;
		badge?: string | number;
	}> = [
		{
			id: "pools",
			label: "Sync Pools",
			icon: <Layers size={15} />,
			badge: pools.length,
		},
		{
			id: "batch",
			label: "Manual Batch Sync",
			icon: <ListChecks size={15} />,
			badge: selectedMangaIds.length > 0 ? selectedMangaIds.length : undefined,
		},
		{
			id: "history",
			label: "Sync Logs & Runs",
			icon: <History size={15} />,
			badge: logs.length + syncRuns.length,
		},
		{
			id: "settings",
			label: "Settings",
			icon: <SlidersHorizontal size={15} />,
		},
	];

	return (
		<div className="w-full space-y-6 pb-16">
			{/* Unified SaaS Page Header */}
			<PageHeader
				icon={<RefreshCw size={22} />}
				title="Sync Manager"
				description="Điều phối đồng bộ metadata, ảnh bìa, gợi ý và tracker hàng loạt từ MangaDex theo chuẩn SaaS."
				badges={
					<Badge variant="outline" className="text-xs font-semibold">
						{pools.filter((p) => p.enabled).length}/{pools.length} pools active
					</Badge>
				}
				actions={
					<>
						<button
							type="button"
							onClick={handleRefreshAll}
							className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3.5 py-2 text-xs font-bold text-[var(--text-primary)] hover:border-[var(--brand-orange)] transition cursor-pointer"
							title="Làm mới toàn bộ dữ liệu Sync Manager"
						>
							<RefreshCw size={14} />
							<span>Refresh</span>
						</button>
						<button
							type="button"
							onClick={handleAbortAllBackground}
							className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 transition cursor-pointer"
						>
							<XCircle size={14} />
							<span>Abort All Background Tasks</span>
						</button>
						<button
							type="button"
							onClick={() => handleOpenPoolModal(null)}
							className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm transition cursor-pointer"
						>
							<Plus size={15} />
							<span>Create Pool</span>
						</button>
					</>
				}
			/>

			{/* 4-Column Compact KPI Metric Strip */}
			<div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
				<Card className="border-[var(--border-primary)] bg-[var(--bg-card)] py-0 shadow-xs">
					<CardContent className="p-4 flex items-center gap-3.5">
						<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-[var(--brand-orange)] border border-orange-500/20">
							<Database size={20} />
						</div>
						<div className="min-w-0">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block">
								Synced Titles
							</span>
							<strong className="text-2xl font-extrabold font-spartan tabular-nums text-[var(--text-primary)]">
								{(stats?.total_synced_mangas ?? 0).toLocaleString()}
							</strong>
						</div>
					</CardContent>
				</Card>

				<Card className="border-[var(--border-primary)] bg-[var(--bg-card)] py-0 shadow-xs">
					<CardContent className="p-4 flex items-center gap-3.5">
						<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/20">
							<ImageIcon size={20} />
						</div>
						<div className="min-w-0">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block">
								Covers Cached
							</span>
							<strong className="text-2xl font-extrabold font-spartan tabular-nums text-[var(--text-primary)]">
								{(stats?.total_covers ?? 0).toLocaleString()}
							</strong>
						</div>
					</CardContent>
				</Card>

				<Card className="border-[var(--border-primary)] bg-[var(--bg-card)] py-0 shadow-xs">
					<CardContent className="p-4 flex items-center gap-3.5">
						<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-500/10 text-blue-500 border border-blue-500/20">
							<Layers size={20} />
						</div>
						<div className="min-w-0">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block">
								Recommendations
							</span>
							<strong className="text-2xl font-extrabold font-spartan tabular-nums text-[var(--text-primary)]">
								{(stats?.total_recommendations_cached ?? 0).toLocaleString()}
							</strong>
						</div>
					</CardContent>
				</Card>

				<Card className="border-[var(--border-primary)] bg-[var(--bg-card)] py-0 shadow-xs">
					<CardContent className="p-4 flex items-center gap-3.5">
						<div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-zinc-500/10 text-[var(--text-secondary)] border border-[var(--border-primary)]">
							<Clock size={20} />
						</div>
						<div className="min-w-0">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block">
								Last Synced
							</span>
							<strong className="text-sm font-bold text-[var(--text-primary)] block truncate mt-0.5">
								{stats?.last_synced_at
									? new Date(stats.last_synced_at).toLocaleString(undefined, {
											month: "short",
											day: "numeric",
											hour: "2-digit",
											minute: "2-digit",
										})
									: "Never"}
							</strong>
						</div>
					</CardContent>
				</Card>
			</div>

			{/* Unified Workspace Tabs */}
			<LayoutGroup id="sync-manager-workspace-tabs">
				<div
					role="tablist"
					aria-label="Sync Manager Workspaces"
					className="flex flex-wrap items-center gap-1 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-card)] p-1.5 shadow-xs"
				>
					{workspaceTabs.map((tab) => {
						const isActive = activeWorkspaceTab === tab.id;
						return (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={isActive}
								onClick={() => setActiveWorkspaceTab(tab.id)}
								className={`relative inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
									isActive
										? "text-white"
										: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
								}`}
							>
								{isActive && (
									<AnimatedTabPill
										layoutId="sync-manager-workspace-tab"
										className="rounded-xl bg-[var(--brand-orange)] shadow-sm"
									/>
								)}
								<span className="relative z-10 flex items-center gap-1.5">
									{tab.icon}
									<span>{tab.label}</span>
								</span>
								{tab.badge !== undefined && (
									<span
										className={`relative z-10 rounded-full px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums ${
											isActive
												? "bg-white/20 text-white"
												: "bg-[var(--bg-primary)] text-[var(--text-secondary)] border border-[var(--border-primary)]"
										}`}
									>
										{tab.badge}
									</span>
								)}
							</button>
						);
					})}
				</div>
			</LayoutGroup>

			{/* Workspace Tab Panels */}
			{isWorkspaceSwitching ? (
				<AnimatedTabPanel tabKey={`skeleton-${activeWorkspaceTab}`}>
					<TableRowsSkeleton rows={6} cols={5} />
				</AnimatedTabPanel>
			) : (
				<AnimatedTabPanel tabKey={`content-${renderedWorkspaceTab}`}>
					{/* TAB 1: SYNC POOLS MASTER-DETAIL WORKSPACE */}
					{renderedWorkspaceTab === "pools" && (
						<div className="space-y-4">
							{loadingPools ? (
								<div
									role="status"
									aria-busy="true"
									className="grid grid-cols-1 lg:grid-cols-12 gap-6"
								>
									<span className="sr-only">
										Đang tải danh sách pool đồng bộ...
									</span>
									<div className="lg:col-span-5 space-y-3">
										{Array.from({ length: 3 }, (_, i) => `skel-pool-${i}`).map(
											(k) => (
												<div
													key={k}
													className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl p-4 space-y-3"
												>
													<Skeleton className="h-5 w-44 rounded" />
													<Skeleton className="h-4 w-full rounded" />
													<Skeleton className="h-8 w-full rounded-xl" />
												</div>
											),
										)}
									</div>
									<div className="lg:col-span-7 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl p-6 space-y-4">
										<Skeleton className="h-7 w-56 rounded" />
										<Skeleton className="h-24 w-full rounded-xl" />
										<Skeleton className="h-48 w-full rounded-xl" />
									</div>
								</div>
							) : pools.length === 0 ? (
								<Card className="border-[var(--border-primary)] bg-[var(--bg-card)] py-0">
									<CardContent className="py-14 flex flex-col items-center justify-center text-center space-y-3">
										<div className="h-14 w-14 rounded-2xl bg-orange-500/10 text-[var(--brand-orange)] flex items-center justify-center">
											<Layers size={28} />
										</div>
										<div className="space-y-1">
											<h3 className="text-base font-bold text-[var(--text-primary)]">
												No Sync Pools Yet
											</h3>
											<p className="text-xs text-[var(--text-secondary)] max-w-sm">
												Create filter-based Sync Pools to batch update metadata,
												covers, recommendations, and trackers in one click.
											</p>
										</div>
										<button
											type="button"
											onClick={() => handleOpenPoolModal(null)}
											className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm transition cursor-pointer"
										>
											<Plus size={14} />
											<span>Create First Pool</span>
										</button>
									</CardContent>
								</Card>
							) : (
								<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
									{/* Left Column: Pool Directory */}
									<div className="lg:col-span-5 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-5 shadow-xs space-y-4">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div>
												<h2 className="text-base font-bold text-[var(--text-primary)]">
													Pool Directory
												</h2>
												<p className="text-xs text-[var(--text-secondary)]">
													{filteredPools.length} / {pools.length} pools matching
												</p>
											</div>
											<button
												type="button"
												onClick={() => handleOpenPoolModal(null)}
												className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] px-2.5 py-1.5 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
											>
												<Plus size={13} />
												<span>Add</span>
											</button>
										</div>

										{/* Pool Directory Filter Toolbar */}
										<div className="flex flex-col sm:flex-row gap-2">
											<div className="relative flex-1">
												<Search
													size={15}
													className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
												/>
												<input
													type="text"
													value={poolSearch}
													onChange={(e) => setPoolSearch(e.target.value)}
													placeholder="Tìm tên hoặc mô tả pool..."
													aria-label="Tìm Sync Pool"
													className="w-full rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
												/>
											</div>
											<select
												value={poolStatusFilter}
												onChange={(e) =>
													setPoolStatusFilter(
														e.target.value as "all" | "enabled" | "disabled",
													)
												}
												aria-label="Lọc trạng thái Pool"
												className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
											>
												<option value="all">Tất cả</option>
												<option value="enabled">Đang bật</option>
												<option value="disabled">Đang tắt</option>
											</select>
										</div>

										{/* Pool Cards */}
										{filteredPools.length === 0 ? (
											<div className="rounded-2xl border border-dashed border-[var(--border-primary)] p-8 text-center space-y-2">
												<p className="text-xs font-semibold text-[var(--text-secondary)]">
													Không tìm thấy Sync Pool nào khớp bộ lọc.
												</p>
												<button
													type="button"
													onClick={() => {
														setPoolSearch("");
														setPoolStatusFilter("all");
													}}
													className="inline-flex items-center gap-1 text-xs font-bold text-[var(--brand-orange)] hover:underline cursor-pointer"
												>
													<FilterX size={13} />
													<span>Xóa bộ lọc</span>
												</button>
											</div>
										) : (
											<div className="space-y-3">
												{paginatedPools.map((pool) => {
													const isExecuting = executingPoolId === pool._id;
													const isSelected = selectedPool?._id === pool._id;
													const filterChips = getPoolFilterChips(pool.filters);
													const targetBadges = getPoolTargetBadges(
														pool.sync_options,
													);

													return (
														<div
															key={pool._id}
															role="button"
															tabIndex={0}
															onClick={() => void handleSelectPool(pool)}
															onKeyDown={(e) => {
																if (e.key === "Enter" || e.key === " ") {
																	e.preventDefault();
																	void handleSelectPool(pool);
																}
															}}
															className={`rounded-2xl border p-4 transition-all cursor-pointer space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-orange)] ${
																isSelected
																	? "border-[var(--brand-orange)] bg-orange-500/5 shadow-sm ring-1 ring-[var(--brand-orange)]/40"
																	: pool.enabled
																		? "border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)]/60"
																		: "border-[var(--border-primary)]/60 bg-[var(--bg-primary)] opacity-75 hover:opacity-100"
															}`}
														>
															<div className="flex items-start justify-between gap-3">
																<div className="min-w-0 space-y-1">
																	<div className="flex items-center gap-2 flex-wrap">
																		<h3 className="font-bold text-sm text-[var(--text-primary)] truncate">
																			{pool.name}
																		</h3>
																		<span
																			className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
																				pool.enabled
																					? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
																					: "bg-zinc-500/15 text-[var(--text-secondary)]"
																			}`}
																		>
																			{pool.enabled ? "Active" : "Disabled"}
																		</span>
																	</div>
																	<p className="text-xs text-[var(--text-secondary)] line-clamp-2">
																		{pool.description ||
																			"No description provided."}
																	</p>
																</div>

																<button
																	type="button"
																	aria-label={`Bật/tắt pool ${pool.name}`}
																	onClick={(e) => {
																		e.stopPropagation();
																		void handleTogglePool(pool);
																	}}
																	className={`w-10 h-6 shrink-0 rounded-full p-0.5 transition-colors duration-200 cursor-pointer ${
																		pool.enabled
																			? "bg-[var(--brand-orange)]"
																			: "bg-zinc-300 dark:bg-zinc-700"
																	}`}
																>
																	<div
																		className={`bg-white w-5 h-5 rounded-full shadow-sm transform transition-transform duration-200 ${
																			pool.enabled
																				? "translate-x-4"
																				: "translate-x-0"
																		}`}
																	/>
																</button>
															</div>

															{/* Targets & Filter Chips */}
															<div className="flex flex-wrap items-center gap-1.5">
																{targetBadges.map((b) => (
																	<span
																		key={b.label}
																		className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${b.tone}`}
																	>
																		{b.label}
																	</span>
																))}
																{filterChips.length > 0 ? (
																	filterChips.map((chip) => (
																		<span
																			key={chip}
																			className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-primary)] text-[10px] font-semibold text-[var(--text-secondary)]"
																		>
																			{chip}
																		</span>
																	))
																) : (
																	<span className="text-[10px] text-[var(--text-secondary)] italic">
																		All synced titles
																	</span>
																)}
															</div>

															{/* Footer actions */}
															<div
																className="pt-2.5 border-t border-[var(--border-primary)]/60 flex items-center justify-between gap-2"
																onClick={(e) => e.stopPropagation()}
															>
																<div className="flex items-center gap-1">
																	<button
																		type="button"
																		onClick={() =>
																			void handlePreviewPool(
																				pool._id,
																				pool.name,
																			)
																		}
																		title="Preview Matching Titles"
																		aria-label={`Preview pool ${pool.name}`}
																		className="p-1.5 rounded-lg border border-[var(--border-primary)] hover:border-[var(--brand-orange)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
																	>
																		<Eye size={13} />
																	</button>
																	<button
																		type="button"
																		onClick={() => handleOpenPoolModal(pool)}
																		title="Edit Pool"
																		aria-label={`Edit pool ${pool.name}`}
																		className="p-1.5 rounded-lg border border-[var(--border-primary)] hover:border-[var(--brand-orange)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
																	>
																		<Edit2 size={13} />
																	</button>
																	<button
																		type="button"
																		onClick={() =>
																			void handleDeletePool(pool._id, pool.name)
																		}
																		title="Delete Pool"
																		aria-label={`Delete pool ${pool.name}`}
																		className="p-1.5 rounded-lg border border-rose-500/25 hover:border-rose-500 text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
																	>
																		<Trash2 size={13} />
																	</button>
																</div>

																<button
																	type="button"
																	onClick={() =>
																		void handleExecutePool(pool._id, pool.name)
																	}
																	disabled={isExecuting || !pool.enabled}
																	className="inline-flex items-center gap-1 rounded-xl bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] disabled:opacity-45 px-3 py-1.5 text-xs font-bold text-primary-foreground shadow-xs transition cursor-pointer"
																>
																	{isExecuting ? (
																		<Loader2
																			size={12}
																			className="animate-spin"
																		/>
																	) : (
																		<Play size={12} />
																	)}
																	<span>Execute</span>
																</button>
															</div>
														</div>
													);
												})}
											</div>
										)}

										<PaginationBar
											currentPage={poolPage}
											totalItems={filteredPools.length}
											pageSize={poolPageSize}
											onPageChange={setPoolPage}
											pageSizeOptions={[6, 12, 24]}
											onPageSizeChange={setPoolPageSize}
											itemLabel="pools"
											compact
										/>
									</div>

									{/* Right Column: Selected Pool Inspector & Matching Titles Explorer */}
									<div className="lg:col-span-7 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-xs space-y-5">
										{selectedPool ? (
											<>
												<div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[var(--border-primary)] pb-4">
													<div className="min-w-0 space-y-1.5">
														<div className="flex items-center gap-2 flex-wrap">
															<h2 className="text-xl font-extrabold text-[var(--text-primary)] truncate">
																{selectedPool.name}
															</h2>
															<span
																className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
																	selectedPool.enabled
																		? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
																		: "bg-zinc-500/15 text-[var(--text-secondary)] border border-zinc-500/30"
																}`}
															>
																{selectedPool.enabled ? "Active" : "Disabled"}
															</span>
														</div>
														<p className="text-xs text-[var(--text-secondary)]">
															{selectedPool.description ||
																"No description configured for this pool."}
														</p>
														<div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-[var(--text-secondary)]">
															<span>
																Schedule:{" "}
																<strong className="text-[var(--text-primary)]">
																	{selectedPool.schedule?.type === "interval"
																		? "Manual only (interval disabled)"
																		: "Manual Run"}
																</strong>
															</span>
															<span>•</span>
															<span>
																Last run:{" "}
																<strong className="text-[var(--text-primary)]">
																	{selectedPool.last_synced_at
																		? new Date(
																				selectedPool.last_synced_at,
																			).toLocaleString()
																		: "Never"}
																</strong>
															</span>
														</div>
													</div>

													<div className="flex items-center gap-2 shrink-0">
														<button
															type="button"
															onClick={() => handleOpenPoolModal(selectedPool)}
															className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
														>
															<Edit2 size={13} />
															<span>Edit</span>
														</button>
														<button
															type="button"
															onClick={() =>
																void handlePreviewPool(
																	selectedPool._id,
																	selectedPool.name,
																)
															}
															className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
														>
															<Eye size={13} />
															<span>Popout</span>
														</button>
													</div>
												</div>

												{/* Configuration Summary Strip */}
												<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
													<div className="rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-3.5 space-y-2">
														<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block">
															Sync Targets
														</span>
														<div className="flex flex-wrap gap-1.5">
															{getPoolTargetBadges(selectedPool.sync_options)
																.length > 0 ? (
																getPoolTargetBadges(
																	selectedPool.sync_options,
																).map((b) => (
																	<span
																		key={b.label}
																		className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${b.tone}`}
																	>
																		{b.label}
																	</span>
																))
															) : (
																<span className="text-xs text-[var(--text-secondary)] italic">
																	No sync targets enabled
																</span>
															)}
														</div>
													</div>
													<div className="rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-3.5 space-y-2">
														<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)] block">
															Filter Scope
														</span>
														<div className="flex flex-wrap gap-1.5">
															{getPoolFilterChips(selectedPool.filters).length >
															0 ? (
																getPoolFilterChips(selectedPool.filters).map(
																	(chip) => (
																		<span
																			key={chip}
																			className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-primary)] text-[11px] font-semibold text-[var(--text-primary)]"
																		>
																			{chip}
																		</span>
																	),
																)
															) : (
																<span className="text-xs text-[var(--text-secondary)]">
																	Matches all synced MangaDex titles
																</span>
															)}
														</div>
													</div>
												</div>

												{/* Matching Titles Explorer */}
												<div className="space-y-3">
													<div className="flex flex-wrap items-center justify-between gap-2">
														<div className="flex items-center gap-2">
															<h3 className="text-sm font-bold text-[var(--text-primary)]">
																Matching Titles
															</h3>
															<Badge
																variant="secondary"
																className="font-mono text-xs tabular-nums"
															>
																{loadingPoolPreview
																	? "..."
																	: filteredPoolPreviewMangas.length}
															</Badge>
														</div>

														<div className="flex flex-wrap items-center gap-2">
															<div className="relative">
																<Search
																	size={14}
																	className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
																/>
																<input
																	type="text"
																	value={poolPreviewSearch}
																	onChange={(e) =>
																		setPoolPreviewSearch(e.target.value)
																	}
																	placeholder="Lọc theo tên manga..."
																	aria-label="Tìm truyện khớp pool"
																	className="w-44 sm:w-52 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] pl-8 pr-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
																/>
															</div>
															<select
																value={poolPreviewStatusFilter}
																onChange={(e) =>
																	setPoolPreviewStatusFilter(e.target.value)
																}
																aria-label="Lọc trạng thái phát hành"
																className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
															>
																<option value="all">Mọi trạng thái</option>
																<option value="ongoing">Ongoing</option>
																<option value="completed">Completed</option>
																<option value="hiatus">Hiatus</option>
																<option value="cancelled">Cancelled</option>
															</select>
														</div>
													</div>

													{loadingPoolPreview ? (
														<div
															role="status"
															aria-busy="true"
															className="space-y-2 py-2"
														>
															<span className="sr-only">
																Đang tải danh sách truyện khớp pool...
															</span>
															{Array.from(
																{ length: 4 },
																(_, i) => `skel-pool-prev-${i}`,
															).map((k) => (
																<div
																	key={k}
																	className="flex items-center gap-3 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-2.5"
																>
																	<Skeleton className="h-10 w-8 rounded shrink-0" />
																	<div className="flex-1 space-y-1.5">
																		<Skeleton className="h-3.5 w-2/3 rounded" />
																		<Skeleton className="h-3 w-1/3 rounded" />
																	</div>
																</div>
															))}
														</div>
													) : filteredPoolPreviewMangas.length === 0 ? (
														<div className="rounded-2xl border border-dashed border-[var(--border-primary)] py-8 text-center text-xs text-[var(--text-secondary)]">
															No matching library titles found.
														</div>
													) : (
														<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
															{paginatedPoolPreviewMangas.map((manga) => (
																<div
																	key={manga._id}
																	className="flex items-center gap-3 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-2.5"
																>
																	{manga.cover_url ? (
																		<div className="h-11 w-8 rounded-md overflow-hidden shrink-0 border border-[var(--border-primary)]">
																			<BlurredCover
																				src={manga.cover_url}
																				alt={manga.title}
																				censored={manga.cover_censored}
																				contentRating={manga.content_rating}
																				shouldBlur={
																					Boolean(manga.cover_censored) ||
																					shouldBlur(manga)
																				}
																				showCensoredTitle={false}
																				className="h-full w-full object-cover"
																			/>
																		</div>
																	) : (
																		<div className="flex h-11 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-100 dark:bg-zinc-800 text-[var(--text-secondary)]">
																			<Layers size={14} />
																		</div>
																	)}
																	<div className="min-w-0 flex-1">
																		<span
																			className="block truncate text-xs font-bold text-[var(--text-primary)]"
																			title={manga.title}
																		>
																			{manga.title}
																		</span>
																		<span className="block truncate text-[11px] text-[var(--text-secondary)] capitalize mt-0.5">
																			{manga.status || "unknown"} •{" "}
																			{(
																				manga.read_status || "unread"
																			).replaceAll("_", " ")}
																		</span>
																	</div>
																</div>
															))}
														</div>
													)}

													<PaginationBar
														currentPage={poolPreviewPage}
														totalItems={filteredPoolPreviewMangas.length}
														pageSize={poolPreviewPageSize}
														onPageChange={setPoolPreviewPage}
														pageSizeOptions={[8, 16, 32]}
														onPageSizeChange={setPoolPreviewPageSize}
														itemLabel="truyện"
														compact
													/>
												</div>

												{/* Execution Footer Bar */}
												<div className="pt-4 border-t border-[var(--border-primary)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
													<div className="flex items-center gap-2">
														<span className="text-xs font-bold text-[var(--text-secondary)]">
															Workers:
														</span>
														<input
															type="number"
															min={1}
															max={50}
															value={concurrency}
															onChange={(e) =>
																setConcurrency(
																	Math.max(
																		1,
																		Math.min(50, Number(e.target.value) || 1),
																	),
																)
															}
															aria-label="Số worker đồng thời"
															className="w-16 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] px-2.5 py-1.5 text-center text-xs font-bold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
														/>
														<span className="text-xs text-[var(--text-secondary)] font-mono">
															(x{concurrency})
														</span>
													</div>

													<div className="flex flex-wrap items-center gap-2">
														<button
															type="button"
															onClick={() =>
																void handleExecutePool(
																	selectedPool._id,
																	selectedPool.name,
																)
															}
															disabled={
																executingPoolId === selectedPool._id ||
																!selectedPool.enabled
															}
															className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] disabled:opacity-50 px-4 py-2 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
														>
															<Layers size={14} />
															<span>Queue Backend</span>
														</button>
														<button
															type="button"
															onClick={() =>
																void triggerSequentialSync(
																	poolPreviewMangas,
																	selectedPool.sync_options,
																	selectedPool.name,
																	"pool",
																)
															}
															disabled={
																poolPreviewMangas.length === 0 ||
																!selectedPool.enabled
															}
															className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] disabled:opacity-50 px-4 py-2 text-xs font-bold text-primary-foreground shadow-sm transition cursor-pointer"
														>
															<Play size={14} />
															<span>
																Sequential Sync ({poolPreviewMangas.length})
															</span>
														</button>
													</div>
												</div>
											</>
										) : (
											<div className="flex flex-col items-center justify-center py-16 text-center">
												<Terminal
													size={34}
													className="text-[var(--text-secondary)] mb-2"
												/>
												<h3 className="text-sm font-bold text-[var(--text-primary)]">
													No Pool Selected
												</h3>
												<p className="text-xs text-[var(--text-secondary)] mt-1 max-w-xs">
													Click any pool card on the left to inspect matching
													titles and trigger synchronization.
												</p>
											</div>
										)}
									</div>
								</div>
							)}
						</div>
					)}

					{/* TAB 2: MANUAL BATCH SYNC */}
					{renderedWorkspaceTab === "batch" && (
						<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
							{/* Library Selector (8 cols) */}
							<div className="lg:col-span-8 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-xs space-y-4">
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div>
										<h2 className="text-lg font-bold text-[var(--text-primary)]">
											Manual Batch Selection
										</h2>
										<p className="text-xs text-[var(--text-secondary)]">
											Tìm kiếm, lọc và chọn các truyện cụ thể để đồng bộ thủ
											công.
										</p>
									</div>
									<div className="flex items-center gap-2">
										<Badge
											variant="secondary"
											className="font-mono tabular-nums"
										>
											{selectedMangaIds.length} selected
										</Badge>
										{selectedMangaIds.length > 0 && (
											<button
												type="button"
												onClick={() => setSelectedMangaIds([])}
												className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-primary)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
											>
												<X size={12} />
												<span>Clear</span>
											</button>
										)}
									</div>
								</div>

								{/* Filter Bar */}
								<div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
									<div className="relative sm:col-span-6">
										<Search
											size={15}
											className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
										/>
										<input
											type="text"
											value={searchQuery}
											onChange={(e) => setSearchQuery(e.target.value)}
											placeholder="Tìm theo tên truyện, tác giả, họa sĩ..."
											aria-label="Tìm manga trong batch"
											className="w-full rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
										/>
									</div>
									<select
										value={batchPublishFilter}
										onChange={(e) => setBatchPublishFilter(e.target.value)}
										aria-label="Lọc trạng thái phát hành"
										className="sm:col-span-3 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
									>
										<option value="all">Publish: Tất cả</option>
										<option value="ongoing">Ongoing</option>
										<option value="completed">Completed</option>
										<option value="hiatus">Hiatus</option>
										<option value="cancelled">Cancelled</option>
									</select>
									<select
										value={batchReadFilter}
										onChange={(e) => setBatchReadFilter(e.target.value)}
										aria-label="Lọc trạng thái đọc"
										className="sm:col-span-3 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
									>
										<option value="all">Read: Tất cả</option>
										<option value="unread">Unread</option>
										<option value="reading">Reading</option>
										<option value="completed">Completed</option>
										<option value="on_hold">On Hold</option>
										<option value="dropped">Dropped</option>
										<option value="plan_to_read">Plan to Read</option>
										<option value="re_reading">Re-reading</option>
									</select>
								</div>

								{/* Batch Quick Actions */}
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-2">
										<button
											type="button"
											onClick={toggleSelectAllFilteredBatch}
											className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
										>
											{filteredBatchMangas.length > 0 &&
											filteredBatchMangas.every((m) =>
												selectedMangaIds.includes(m._id),
											)
												? `Deselect Filtered (${filteredBatchMangas.length})`
												: `Select Filtered (${filteredBatchMangas.length})`}
										</button>
										<button
											type="button"
											onClick={() => void handleLoadAndSelectAll()}
											disabled={loadingAllLocal}
											className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] disabled:opacity-50 px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
										>
											{loadingAllLocal && (
												<Loader2 size={12} className="animate-spin" />
											)}
											<span>Load & Select All in System</span>
										</button>
									</div>
									<span className="text-xs text-[var(--text-secondary)]">
										{filteredBatchMangas.length} syncable titles
									</span>
								</div>

								{/* List */}
								{loadingBatchMangas ? (
									<TableRowsSkeleton
										rows={5}
										cols={3}
										label="Đang tải danh sách manga..."
									/>
								) : filteredBatchMangas.length === 0 ? (
									<div className="rounded-2xl border border-dashed border-[var(--border-primary)] py-12 text-center text-xs text-[var(--text-secondary)]">
										No matching titles found in local library.
									</div>
								) : (
									<div className="divide-y divide-[var(--border-primary)]/50 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] overflow-hidden">
										{paginatedBatchMangas.map((manga) => {
											const isSelected = selectedMangaIds.includes(manga._id);
											return (
												<div
													key={manga._id}
													role="button"
													tabIndex={0}
													onClick={() => toggleSelectManga(manga._id)}
													onKeyDown={(e) => {
														if (e.key === "Enter" || e.key === " ") {
															e.preventDefault();
															toggleSelectManga(manga._id);
														}
													}}
													className={`flex items-center justify-between gap-3 px-4 py-3 transition cursor-pointer ${
														isSelected
															? "bg-orange-500/5"
															: "hover:bg-[var(--bg-card)]"
													}`}
												>
													<div className="flex items-center gap-3 min-w-0">
														<span className="text-[var(--brand-orange)] shrink-0">
															{isSelected ? (
																<CheckSquare size={18} />
															) : (
																<Square
																	size={18}
																	className="text-[var(--text-secondary)]"
																/>
															)}
														</span>
														<div className="min-w-0">
															<span className="font-bold text-sm text-[var(--text-primary)] block truncate">
																{manga.title}
															</span>
															<span className="text-[11px] text-[var(--text-secondary)] capitalize">
																Publish: {manga.status || "unknown"} • Read:{" "}
																{(manga.read_status || "unread").replaceAll(
																	"_",
																	" ",
																)}
															</span>
														</div>
													</div>
												</div>
											);
										})}
									</div>
								)}

								<PaginationBar
									currentPage={batchPage}
									totalItems={filteredBatchMangas.length}
									pageSize={batchPageSize}
									onPageChange={setBatchPage}
									pageSizeOptions={[15, 30, 50]}
									onPageSizeChange={setBatchPageSize}
									itemLabel="truyện"
								/>
							</div>

							{/* Sync Options & Trigger Panel (4 cols) */}
							<div className="lg:col-span-4 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-xs space-y-5 lg:sticky lg:top-24">
								<div>
									<h3 className="text-lg font-bold text-[var(--text-primary)]">
										Sync Options
									</h3>
									<p className="text-xs text-[var(--text-secondary)]">
										Chọn loại dữ liệu sẽ cập nhật cho danh sách đã chọn.
									</p>
								</div>

								<div className="space-y-2.5">
									<label className="flex items-start gap-3 p-3 border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)]/40 rounded-2xl cursor-pointer select-none transition">
										<input
											type="checkbox"
											checked={batchOptions.sync_metadata}
											onChange={() =>
												setBatchOptions((prev) => ({
													...prev,
													sync_metadata: !prev.sync_metadata,
												}))
											}
											className="mt-0.5 accent-[var(--brand-orange)]"
										/>
										<div>
											<strong className="text-xs text-[var(--text-primary)] block">
												Sync Metadata
											</strong>
											<span className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
												Synopsis, tags, author, publish status,
												volumes/chapters.
											</span>
										</div>
									</label>

									<label className="flex items-start gap-3 p-3 border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)]/40 rounded-2xl cursor-pointer select-none transition">
										<input
											type="checkbox"
											checked={batchOptions.sync_covers}
											onChange={() =>
												setBatchOptions((prev) => ({
													...prev,
													sync_covers: !prev.sync_covers,
												}))
											}
											className="mt-0.5 accent-[var(--brand-orange)]"
										/>
										<div>
											<strong className="text-xs text-[var(--text-primary)] block">
												Sync Cover Art Gallery
											</strong>
											<span className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
												Tải toàn bộ cover arts từ MangaDex và cập nhật ảnh bìa
												chính.
											</span>
										</div>
									</label>

									<label className="flex items-start gap-3 p-3 border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)]/40 rounded-2xl cursor-pointer select-none transition">
										<input
											type="checkbox"
											checked={batchOptions.sync_recommendations}
											onChange={() =>
												setBatchOptions((prev) => ({
													...prev,
													sync_recommendations: !prev.sync_recommendations,
												}))
											}
											className="mt-0.5 accent-[var(--brand-orange)]"
										/>
										<div>
											<strong className="text-xs text-[var(--text-primary)] block">
												Sync Recommendations
											</strong>
											<span className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
												Làm mới danh sách truyện tương tự và cache vào DB.
											</span>
										</div>
									</label>

									<label className="flex items-start gap-3 p-3 border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-purple-500/40 rounded-2xl cursor-pointer select-none transition">
										<input
											type="checkbox"
											checked={batchOptions.sync_trackers}
											onChange={() =>
												setBatchOptions((prev) => ({
													...prev,
													sync_trackers: !prev.sync_trackers,
												}))
											}
											className="mt-0.5 accent-purple-500"
										/>
										<div>
											<strong className="text-xs text-[var(--text-primary)] block">
												Sync Tracker Metadata
											</strong>
											<span className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
												Bổ sung ngày phát hành, điểm số từ AniList &
												MyAnimeList.
											</span>
										</div>
									</label>
								</div>

								<div className="flex items-center justify-between py-2 border-t border-[var(--border-primary)]">
									<span className="text-xs font-bold text-[var(--text-secondary)]">
										Sync Speed (Workers):
									</span>
									<div className="flex items-center gap-1.5">
										<input
											type="number"
											min={1}
											max={50}
											value={concurrency}
											onChange={(e) =>
												setConcurrency(
													Math.max(
														1,
														Math.min(50, Number(e.target.value) || 1),
													),
												)
											}
											className="w-16 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] px-2 py-1 text-center text-xs font-bold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
										/>
										<span className="text-xs font-mono text-[var(--text-secondary)]">
											(x{concurrency})
										</span>
									</div>
								</div>

								<div className="flex flex-col sm:flex-row lg:flex-col gap-2">
									<button
										type="button"
										onClick={handleTriggerBatch}
										disabled={
											batchSyncing ||
											selectedMangaIds.length === 0 ||
											(!batchOptions.sync_metadata &&
												!batchOptions.sync_covers &&
												!batchOptions.sync_recommendations &&
												!batchOptions.sync_trackers)
										}
										className="w-full py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] disabled:opacity-50 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
									>
										Queue Backend
									</button>
									<button
										type="button"
										onClick={() => {
											const selectedMangas = localMangas.filter((m) =>
												selectedMangaIds.includes(m._id),
											);
											void triggerSequentialSync(
												selectedMangas,
												batchOptions,
												`Batch of ${selectedMangaIds.length} titles`,
												"batch",
											);
										}}
										disabled={
											selectedMangaIds.length === 0 ||
											(!batchOptions.sync_metadata &&
												!batchOptions.sync_covers &&
												!batchOptions.sync_recommendations &&
												!batchOptions.sync_trackers)
										}
										className="w-full py-2.5 rounded-xl bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] disabled:opacity-50 text-xs font-bold text-primary-foreground shadow-sm transition cursor-pointer flex items-center justify-center gap-1.5"
									>
										<Play size={14} />
										<span>Sequential Sync ({selectedMangaIds.length})</span>
									</button>
								</div>
							</div>
						</div>
					)}

					{/* TAB 3: SYNC LOGS & RUNS HISTORY (WITH FILTERS & PAGINATION) */}
					{renderedWorkspaceTab === "history" && (
						<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-xs space-y-5">
							<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-primary)] pb-4">
								<LayoutGroup id="sync-history-subtabs">
									<div
										role="tablist"
										aria-label="Sync History Sub-tabs"
										className="inline-flex items-center gap-1 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-1"
									>
										<button
											type="button"
											role="tab"
											aria-selected={activeHistoryTab === "items"}
											onClick={() => setActiveHistoryTab("items")}
											className={`relative rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
												activeHistoryTab === "items"
													? "text-white"
													: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
											}`}
										>
											{activeHistoryTab === "items" && (
												<AnimatedTabPill
													layoutId="sync-history-subtab"
													className="rounded-xl bg-[var(--brand-orange)] shadow-sm"
												/>
											)}
											<span className="relative z-10">
												Item Sync Logs ({logs.length})
											</span>
										</button>
										<button
											type="button"
											role="tab"
											aria-selected={activeHistoryTab === "runs"}
											onClick={() => {
												setActiveHistoryTab("runs");
												void fetchSyncRuns();
											}}
											className={`relative rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
												activeHistoryTab === "runs"
													? "text-white"
													: "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
											}`}
										>
											{activeHistoryTab === "runs" && (
												<AnimatedTabPill
													layoutId="sync-history-subtab"
													className="rounded-xl bg-[var(--brand-orange)] shadow-sm"
												/>
											)}
											<span className="relative z-10">
												Sync Runs History ({syncRuns.length})
											</span>
										</button>
									</div>
								</LayoutGroup>

								<button
									type="button"
									onClick={() =>
										activeHistoryTab === "items"
											? void fetchLogs()
											: void fetchSyncRuns()
									}
									className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] transition cursor-pointer self-start sm:self-auto"
									title="Làm mới nhật ký"
								>
									<RefreshCw size={14} />
									<span>Refresh</span>
								</button>
							</div>

							<AnimatedTabPanel tabKey={activeHistoryTab}>
								{/* Sub-tab 1: Detailed Item Logs */}
								{activeHistoryTab === "items" && (
									<div className="space-y-4">
										{/* Filter Toolbar */}
										<div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-3">
											<div className="relative flex-1 min-w-52">
												<Search
													size={15}
													className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
												/>
												<input
													type="text"
													value={logSearch}
													onChange={(e) => setLogSearch(e.target.value)}
													placeholder="Tìm theo tên truyện hoặc MangaDex ID..."
													aria-label="Tìm item sync logs"
													className="w-full rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
												/>
											</div>
											<select
												value={logStatusFilter}
												onChange={(e) => setLogStatusFilter(e.target.value)}
												aria-label="Lọc trạng thái sync log"
												className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
											>
												<option value="all">Mọi trạng thái</option>
												<option value="completed">Completed</option>
												<option value="failed">Failed</option>
												<option value="running">Running</option>
												<option value="pending">Queued</option>
											</select>
											<select
												value={logOpFilter}
												onChange={(e) => setLogOpFilter(e.target.value)}
												aria-label="Lọc tác vụ sync log"
												className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
											>
												<option value="all">Mọi tác vụ</option>
												{distinctLogOperations.map((op) => (
													<option key={op} value={op}>
														{op}
													</option>
												))}
											</select>
											{(logSearch ||
												logStatusFilter !== "all" ||
												logOpFilter !== "all") && (
												<button
													type="button"
													onClick={() => {
														setLogSearch("");
														setLogStatusFilter("all");
														setLogOpFilter("all");
													}}
													className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3 py-2 text-xs font-bold text-[var(--brand-orange)] hover:border-[var(--brand-orange)] transition cursor-pointer"
												>
													<FilterX size={13} />
													<span>Reset</span>
												</button>
											)}
										</div>

										{loadingLogs ? (
											<TableRowsSkeleton
												rows={5}
												cols={5}
												label="Đang tải lịch sử đồng bộ..."
											/>
										) : filteredLogs.length === 0 ? (
											<div className="rounded-2xl border border-dashed border-[var(--border-primary)] py-12 text-center text-xs text-[var(--text-secondary)]">
												{logs.length === 0
													? "No single item synchronization logs recorded yet."
													: "Không có sync log nào khớp bộ lọc hiện tại."}
											</div>
										) : (
											<div className="border border-[var(--border-primary)] rounded-2xl overflow-hidden bg-[var(--bg-primary)]">
												<div className="overflow-x-auto">
													<table className="w-full text-left border-collapse text-sm">
														<thead>
															<tr className="bg-[var(--bg-card)] text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider border-b border-[var(--border-primary)]">
																<th className="p-4">Title</th>
																<th className="p-4">Operation</th>
																<th className="p-4">Started At</th>
																<th className="p-4">Status</th>
																<th className="p-4 text-right">Details</th>
															</tr>
														</thead>
														<tbody className="divide-y divide-[var(--border-primary)]/40 font-medium text-[var(--text-primary)]">
															{paginatedLogs.map((log) => {
																const isExpanded = expandedLogId === log._id;
																const logDate = new Date(
																	log.started_at,
																).toLocaleString();
																const hasDetails =
																	log.details.covers_synced > 0 ||
																	log.details.covers_failed > 0 ||
																	log.details.recommendations_found > 0 ||
																	log.details.errors.length > 0;

																return (
																	<React.Fragment key={log._id}>
																		<tr className="hover:bg-[var(--bg-card)]/70 transition">
																			<td className="p-4">
																				<span className="font-bold block truncate max-w-[240px]">
																					{log.manga_title}
																				</span>
																				<span className="text-[11px] font-mono text-[var(--text-secondary)] block truncate">
																					{log.mangadex_id}
																				</span>
																			</td>
																			<td className="p-4 capitalize text-xs text-[var(--text-secondary)]">
																				{log.operation}
																			</td>
																			<td className="p-4 text-xs text-[var(--text-secondary)] tabular-nums">
																				{logDate}
																			</td>
																			<td className="p-4">
																				{getLogStatusBadge(log.status)}
																			</td>
																			<td className="p-4 text-right">
																				{hasDetails && (
																					<button
																						type="button"
																						aria-label="Xem chi tiết log"
																						onClick={() =>
																							setExpandedLogId(
																								isExpanded ? null : log._id,
																							)
																						}
																						className="p-1.5 hover:bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition cursor-pointer"
																					>
																						{isExpanded ? (
																							<ChevronUp size={16} />
																						) : (
																							<ChevronDown size={16} />
																						)}
																					</button>
																				)}
																			</td>
																		</tr>
																		{isExpanded && (
																			<tr className="bg-[var(--bg-card)]/60">
																				<td
																					colSpan={5}
																					className="p-4 border-t border-[var(--border-primary)]/40 text-xs space-y-2"
																				>
																					<div className="grid grid-cols-3 gap-4 pb-2 border-b border-[var(--border-primary)]/30">
																						<div>
																							<strong className="text-[var(--text-secondary)] uppercase block tracking-wider">
																								Covers Synced
																							</strong>
																							<span className="font-bold text-[var(--text-primary)] tabular-nums">
																								{log.details.covers_synced}
																							</span>
																						</div>
																						<div>
																							<strong className="text-[var(--text-secondary)] uppercase block tracking-wider">
																								Covers Failed
																							</strong>
																							<span
																								className={`font-bold tabular-nums ${log.details.covers_failed > 0 ? "text-rose-500" : "text-[var(--text-primary)]"}`}
																							>
																								{log.details.covers_failed}
																							</span>
																						</div>
																						<div>
																							<strong className="text-[var(--text-secondary)] uppercase block tracking-wider">
																								Recommendations Found
																							</strong>
																							<span className="font-bold text-[var(--text-primary)] tabular-nums">
																								{
																									log.details
																										.recommendations_found
																								}
																							</span>
																						</div>
																					</div>

																					{log.details.errors &&
																						log.details.errors.length > 0 && (
																							<div className="space-y-1">
																								<strong className="text-rose-500 block uppercase tracking-wider">
																									Errors Recorded
																								</strong>
																								<ul className="list-disc pl-5 space-y-1 text-rose-500 font-mono text-[11px]">
																									{log.details.errors.map(
																										(err, index) => (
																											<li key={index}>{err}</li>
																										),
																									)}
																								</ul>
																							</div>
																						)}
																				</td>
																			</tr>
																		)}
																	</React.Fragment>
																);
															})}
														</tbody>
													</table>
												</div>
											</div>
										)}

										<PaginationBar
											currentPage={logPage}
											totalItems={filteredLogs.length}
											pageSize={logPageSize}
											onPageChange={setLogPage}
											pageSizeOptions={[10, 15, 25, 50]}
											onPageSizeChange={setLogPageSize}
											itemLabel="logs"
										/>
									</div>
								)}

								{/* Sub-tab 2: Sync Runs History */}
								{activeHistoryTab === "runs" && (
									<div className="space-y-4">
										{/* Filter Toolbar */}
										<div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-3">
											<div className="relative flex-1 min-w-52">
												<Search
													size={15}
													className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
												/>
												<input
													type="text"
													value={runSearch}
													onChange={(e) => setRunSearch(e.target.value)}
													placeholder="Tìm theo tên Sync Run..."
													aria-label="Tìm sync runs"
													className="w-full rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
												/>
											</div>
											<select
												value={runStatusFilter}
												onChange={(e) => setRunStatusFilter(e.target.value)}
												aria-label="Lọc trạng thái sync run"
												className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
											>
												<option value="all">Mọi trạng thái</option>
												<option value="completed">Completed</option>
												<option value="failed">Failed</option>
												<option value="cancelled">Cancelled</option>
												<option value="running">Running</option>
											</select>
											<select
												value={runTypeFilter}
												onChange={(e) => setRunTypeFilter(e.target.value)}
												aria-label="Lọc loại sync run"
												className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
											>
												<option value="all">Mọi loại</option>
												<option value="pool">Pool Run</option>
												<option value="batch">Manual Batch</option>
											</select>
											{(runSearch ||
												runStatusFilter !== "all" ||
												runTypeFilter !== "all") && (
												<button
													type="button"
													onClick={() => {
														setRunSearch("");
														setRunStatusFilter("all");
														setRunTypeFilter("all");
													}}
													className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-3 py-2 text-xs font-bold text-[var(--brand-orange)] hover:border-[var(--brand-orange)] transition cursor-pointer"
												>
													<FilterX size={13} />
													<span>Reset</span>
												</button>
											)}
										</div>

										{loadingRuns ? (
											<TableRowsSkeleton
												rows={5}
												cols={6}
												label="Đang tải danh sách các lần chạy đồng bộ..."
											/>
										) : filteredRuns.length === 0 ? (
											<div className="rounded-2xl border border-dashed border-[var(--border-primary)] py-12 text-center text-xs text-[var(--text-secondary)]">
												{syncRuns.length === 0
													? "No pool or batch sync runs recorded yet."
													: "Không có Sync Run nào khớp bộ lọc hiện tại."}
											</div>
										) : (
											<div className="border border-[var(--border-primary)] rounded-2xl overflow-hidden bg-[var(--bg-primary)]">
												<div className="overflow-x-auto">
													<table className="w-full text-left border-collapse text-sm">
														<thead>
															<tr className="bg-[var(--bg-card)] text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider border-b border-[var(--border-primary)]">
																<th className="p-4">Run Name & Type</th>
																<th className="p-4">Sync Targets</th>
																<th className="p-4">Manga Progress</th>
																<th className="p-4">Started At</th>
																<th className="p-4">Status</th>
																<th className="p-4 text-right">Details</th>
															</tr>
														</thead>
														<tbody className="divide-y divide-[var(--border-primary)]/40 font-medium text-[var(--text-primary)]">
															{paginatedRuns.map((run) => {
																const isExpanded = expandedRunId === run._id;
																const runDate = new Date(
																	run.started_at,
																).toLocaleString();
																const durationSec = run.completed_at
																	? Math.round(
																			(new Date(run.completed_at).getTime() -
																				new Date(run.started_at).getTime()) /
																				1000,
																		)
																	: Math.round(
																			(Date.now() -
																				new Date(run.started_at).getTime()) /
																				1000,
																		);

																const formatDuration = (sec: number) => {
																	const safe = Math.max(0, sec);
																	const m = Math.floor(safe / 60);
																	const s = safe % 60;
																	return `${m}:${s < 10 ? "0" : ""}${s}`;
																};

																const activeOptions = [
																	run.sync_options.sync_metadata
																		? "Metadata"
																		: null,
																	run.sync_options.sync_covers
																		? "Covers"
																		: null,
																	run.sync_options.sync_recommendations
																		? "Recs"
																		: null,
																	run.sync_options.sync_trackers
																		? "Trackers"
																		: null,
																]
																	.filter(Boolean)
																	.join(", ");

																const runItems = run.items || [];
																const filteredRunItems = isExpanded
																	? runItems.filter((item) => {
																			if (
																				expandedRunItemStatus !== "all" &&
																				item.status !== expandedRunItemStatus
																			) {
																				return false;
																			}
																			if (
																				expandedRunItemSearch.trim() &&
																				!item.title
																					.toLowerCase()
																					.includes(
																						expandedRunItemSearch
																							.trim()
																							.toLowerCase(),
																					)
																			) {
																				return false;
																			}
																			return true;
																		})
																	: [];
																const runItemsPageSize = 9;
																const paginatedRunItems =
																	filteredRunItems.slice(
																		(expandedRunItemPage - 1) *
																			runItemsPageSize,
																		expandedRunItemPage * runItemsPageSize,
																	);

																return (
																	<React.Fragment key={run._id}>
																		<tr className="hover:bg-[var(--bg-card)]/70 transition">
																			<td className="p-4">
																				<span
																					className="font-bold block truncate max-w-[220px]"
																					title={run.name}
																				>
																					{run.name}
																				</span>
																				<span className="text-[11px] text-[var(--text-secondary)] font-semibold uppercase block">
																					{run.type === "pool"
																						? "Pool Run"
																						: "Manual Batch"}
																				</span>
																			</td>
																			<td className="p-4 text-xs text-[var(--text-secondary)]">
																				{activeOptions || "None"}
																			</td>
																			<td className="p-4 text-xs text-[var(--text-secondary)]">
																				<span className="font-bold text-[var(--text-primary)] tabular-nums">
																					{run.completed_count +
																						run.failed_count}
																				</span>{" "}
																				/ {run.total_count} titles
																				<span className="text-[11px] text-[var(--text-secondary)] block">
																					Succeeded: {run.completed_count},
																					Failed: {run.failed_count}
																				</span>
																			</td>
																			<td className="p-4 text-xs text-[var(--text-secondary)]">
																				<div className="tabular-nums">
																					{runDate}
																				</div>
																				<div className="text-[11px] font-mono mt-0.5">
																					Duration:{" "}
																					{formatDuration(durationSec)}
																				</div>
																			</td>
																			<td className="p-4">
																				{getLogStatusBadge(run.status)}
																			</td>
																			<td className="p-4 text-right">
																				<button
																					type="button"
																					aria-label="Xem chi tiết Sync Run"
																					onClick={() => {
																						setExpandedRunItemSearch("");
																						setExpandedRunItemStatus("all");
																						setExpandedRunId(
																							isExpanded ? null : run._id,
																						);
																					}}
																					className="p-1.5 hover:bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-lg transition cursor-pointer"
																				>
																					{isExpanded ? (
																						<ChevronUp size={16} />
																					) : (
																						<ChevronDown size={16} />
																					)}
																				</button>
																			</td>
																		</tr>
																		{isExpanded && (
																			<tr className="bg-[var(--bg-card)]/60">
																				<td
																					colSpan={6}
																					className="p-5 border-t border-[var(--border-primary)]/40 space-y-4"
																				>
																					<div className="space-y-1.5">
																						<span className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block">
																							Terminal Outputs Log
																						</span>
																						<div className="h-44 bg-zinc-950 text-green-400 font-mono text-[11px] p-4 rounded-xl overflow-y-auto border border-zinc-800 space-y-0.5 select-text">
																							{run.logs &&
																							run.logs.length > 0 ? (
																								run.logs.map((logLine, idx) => (
																									<div
																										key={idx}
																										className="leading-normal whitespace-pre-wrap"
																									>
																										{logLine}
																									</div>
																								))
																							) : (
																								<div className="text-zinc-500 italic">
																									No terminal logs recorded for
																									this sync.
																								</div>
																							)}
																						</div>
																					</div>

																					{runItems.length > 0 && (
																						<div className="space-y-3">
																							<div className="flex flex-wrap items-center justify-between gap-2">
																								<span className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
																									Titles Processed (
																									{filteredRunItems.length} /{" "}
																									{runItems.length})
																								</span>
																								<div className="flex flex-wrap items-center gap-2">
																									<input
																										type="text"
																										value={
																											expandedRunItemSearch
																										}
																										onChange={(e) =>
																											setExpandedRunItemSearch(
																												e.target.value,
																											)
																										}
																										placeholder="Lọc tên truyện..."
																										aria-label="Lọc truyện trong Sync Run"
																										className="w-40 rounded-lg border border-[var(--border-primary)] bg-[var(--bg-primary)] px-2.5 py-1 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
																									/>
																									<select
																										value={
																											expandedRunItemStatus
																										}
																										onChange={(e) =>
																											setExpandedRunItemStatus(
																												e.target.value as
																													| "all"
																													| "completed"
																													| "failed",
																											)
																										}
																										aria-label="Lọc kết quả truyện"
																										className="rounded-lg border border-[var(--border-primary)] bg-[var(--bg-primary)] px-2 py-1 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none cursor-pointer"
																									>
																										<option value="all">
																											All
																										</option>
																										<option value="completed">
																											Completed
																										</option>
																										<option value="failed">
																											Failed
																										</option>
																									</select>
																								</div>
																							</div>

																							<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
																								{paginatedRunItems.map(
																									(item, idx) => (
																										<div
																											key={`${item.manga_id}-${idx}`}
																											className="p-2.5 border border-[var(--border-primary)] bg-[var(--bg-primary)] rounded-xl flex items-center justify-between gap-3 text-xs"
																										>
																											<div className="min-w-0">
																												<span
																													className="font-bold text-[var(--text-primary)] block truncate"
																													title={item.title}
																												>
																													{item.title}
																												</span>
																												<span className="text-[11px] text-[var(--text-secondary)] block truncate mt-0.5">
																													{item.details}
																												</span>
																											</div>
																											<span
																												className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold uppercase shrink-0 ${
																													item.status ===
																													"completed"
																														? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
																														: "bg-rose-500/15 text-rose-600 dark:text-rose-400"
																												}`}
																											>
																												{item.status}
																											</span>
																										</div>
																									),
																								)}
																							</div>

																							<PaginationBar
																								currentPage={
																									expandedRunItemPage
																								}
																								totalItems={
																									filteredRunItems.length
																								}
																								pageSize={runItemsPageSize}
																								onPageChange={
																									setExpandedRunItemPage
																								}
																								itemLabel="truyện"
																								compact
																							/>
																						</div>
																					)}
																				</td>
																			</tr>
																		)}
																	</React.Fragment>
																);
															})}
														</tbody>
													</table>
												</div>
											</div>
										)}

										<PaginationBar
											currentPage={runPage}
											totalItems={filteredRuns.length}
											pageSize={runPageSize}
											onPageChange={setRunPage}
											pageSizeOptions={[10, 20, 50]}
											onPageSizeChange={setRunPageSize}
											itemLabel="runs"
										/>
									</div>
								)}
							</AnimatedTabPanel>
						</div>
					)}

					{/* TAB 4: GLOBAL SETTINGS */}
					{renderedWorkspaceTab === "settings" && (
						<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
							<div className="lg:col-span-7 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-xs space-y-5">
								<div className="flex items-start gap-3">
									<div className="p-2.5 rounded-xl bg-orange-500/10 text-[var(--brand-orange)] border border-orange-500/20">
										<Settings size={20} />
									</div>
									<div>
										<h2 className="text-lg font-bold text-[var(--text-primary)]">
											Cover Art Sync Resolution
										</h2>
										<p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-0.5">
											Chọn độ phân giải mặc định khi tải và lưu Cover Arts từ
											MangaDex về MinIO.
										</p>
									</div>
								</div>

								<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
									{RESOLUTION_OPTIONS.map((opt) => {
										const active = resolution === opt.value;
										return (
											<button
												key={opt.value}
												type="button"
												onClick={() => setResolution(opt.value)}
												className={`rounded-2xl border p-4 text-left transition cursor-pointer space-y-2 ${
													active
														? "border-[var(--brand-orange)] bg-orange-500/5 ring-1 ring-[var(--brand-orange)]/40"
														: "border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)]/50"
												}`}
											>
												<div className="flex items-center justify-between gap-2">
													<span className="font-bold text-sm text-[var(--text-primary)]">
														{opt.title}
													</span>
													<span
														className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
															active
																? "bg-[var(--brand-orange)] text-primary-foreground"
																: "bg-[var(--bg-card)] text-[var(--text-secondary)] border border-[var(--border-primary)]"
														}`}
													>
														{opt.badge}
													</span>
												</div>
												<p className="text-xs text-[var(--text-secondary)] leading-relaxed">
													{opt.subtitle}
												</p>
											</button>
										);
									})}
								</div>

								<div className="pt-2 flex justify-end">
									<button
										type="button"
										onClick={() => void handleSaveSettings()}
										disabled={savingSettings}
										className="inline-flex items-center gap-2 rounded-xl bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] disabled:opacity-50 px-5 py-2.5 text-xs font-bold text-primary-foreground shadow-sm transition cursor-pointer"
									>
										{savingSettings && (
											<Loader2 size={14} className="animate-spin" />
										)}
										<span>Save Settings</span>
									</button>
								</div>
							</div>

							<div className="lg:col-span-5 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-xs space-y-4">
								<div className="flex items-start gap-3">
									<div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-500 border border-blue-500/20">
										<SlidersHorizontal size={20} />
									</div>
									<div>
										<h3 className="text-base font-bold text-[var(--text-primary)]">
											Sequential Runner Concurrency
										</h3>
										<p className="text-xs text-[var(--text-secondary)] leading-relaxed mt-0.5">
											Điều chỉnh số worker song song mặc định cho các phiên
											Sequential Sync (tự giảm tốc khi gặp rate-limit MangaDex).
										</p>
									</div>
								</div>

								<div className="flex items-center justify-between rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-primary)] p-4">
									<div>
										<span className="text-xs font-bold text-[var(--text-primary)] block">
											Concurrent Workers
										</span>
										<span className="text-[11px] text-[var(--text-secondary)]">
											Giới hạn cho phép: 1 – 50 workers
										</span>
									</div>
									<div className="flex items-center gap-2">
										<input
											type="number"
											min={1}
											max={50}
											value={concurrency}
											onChange={(e) =>
												setConcurrency(
													Math.max(
														1,
														Math.min(50, Number(e.target.value) || 1),
													),
												)
											}
											aria-label="Mặc định số worker"
											className="w-16 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-card)] px-2.5 py-1.5 text-center text-xs font-bold text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
										/>
										<span className="text-xs font-mono text-[var(--text-secondary)]">
											(x{concurrency})
										</span>
									</div>
								</div>
							</div>
						</div>
					)}
				</AnimatedTabPanel>
			)}

			{/* MODAL 1: PREVIEW MATCHING TITLES */}
			{isPreviewOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label={`Preview: ${previewPoolName}`}
					onClick={(e) => {
						if (e.target === e.currentTarget) setIsPreviewOpen(false);
					}}
					className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
				>
					<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-xl max-h-[85vh] flex flex-col p-6 space-y-4 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
						<div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-3">
							<div>
								<h3 className="text-lg font-bold text-[var(--text-primary)]">
									Preview: {previewPoolName}
								</h3>
								<p className="text-xs text-[var(--text-secondary)] mt-0.5">
									{filteredModalPreviewMangas.length} matching titles in pool
									filters
								</p>
							</div>
							<button
								type="button"
								aria-label="Close preview"
								onClick={() => setIsPreviewOpen(false)}
								className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
							>
								<X size={18} />
							</button>
						</div>

						{!loadingPreview && previewMangas.length > 0 && (
							<div className="relative">
								<Search
									size={14}
									className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
								/>
								<input
									type="text"
									value={modalPreviewSearch}
									onChange={(e) => setModalPreviewSearch(e.target.value)}
									placeholder="Lọc nhanh tên truyện trong preview..."
									className="w-full rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] pl-9 pr-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--brand-orange)] focus:outline-none"
								/>
							</div>
						)}

						<div className="flex-1 overflow-y-auto space-y-2 pr-1">
							{loadingPreview ? (
								<div role="status" aria-busy="true" className="space-y-2 py-2">
									<span className="sr-only">
										Đang nạp danh sách xem trước manga...
									</span>
									{Array.from({ length: 4 }, (_, i) => `skel-prev-${i}`).map(
										(k) => (
											<div
												key={k}
												className="p-3 border border-[var(--border-primary)] bg-[var(--bg-primary)] rounded-xl flex items-center gap-3"
											>
												<Skeleton className="w-10 h-14 rounded-lg shrink-0" />
												<div className="space-y-1.5 flex-1">
													<Skeleton className="h-4 w-3/4 rounded" />
													<Skeleton className="h-3 w-1/2 rounded" />
												</div>
											</div>
										),
									)}
								</div>
							) : filteredModalPreviewMangas.length === 0 ? (
								<div className="text-center py-8 text-xs text-[var(--text-secondary)] italic">
									No local titles match this pool&apos;s filter parameters.
								</div>
							) : (
								paginatedModalPreviewMangas.map((manga) => (
									<div
										key={manga._id}
										className="p-3 border border-[var(--border-primary)] bg-[var(--bg-primary)] rounded-xl"
									>
										<span className="font-bold text-sm text-[var(--text-primary)] block">
											{manga.title}
										</span>
										<span className="text-[11px] text-[var(--text-secondary)] font-semibold capitalize">
											{manga.status || "Unknown status"} •{" "}
											{(manga.read_status || "Unread").replaceAll("_", " ")}
										</span>
									</div>
								))
							)}
						</div>

						{!loadingPreview && filteredModalPreviewMangas.length > 0 && (
							<PaginationBar
								currentPage={modalPreviewPage}
								totalItems={filteredModalPreviewMangas.length}
								pageSize={12}
								onPageChange={setModalPreviewPage}
								itemLabel="truyện"
								compact
							/>
						)}

						<div className="pt-2 border-t border-[var(--border-primary)] flex justify-end">
							<button
								type="button"
								onClick={() => setIsPreviewOpen(false)}
								className="px-5 py-2 border border-[var(--border-primary)] rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
							>
								Close Preview
							</button>
						</div>
					</div>
				</div>
			)}

			{/* MODAL 2: CREATE / EDIT SYNC POOL */}
			{isPoolModalOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label={editingPool ? "Edit Sync Pool" : "Create Sync Pool"}
					onClick={(e) => {
						if (e.target === e.currentTarget) setIsPoolModalOpen(false);
					}}
					className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
				>
					<form
						onSubmit={handleSavePool}
						className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200"
					>
						<div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-3">
							<div>
								<h3 className="text-lg font-bold text-[var(--text-primary)]">
									{editingPool ? "Edit Sync Pool" : "Create Sync Pool"}
								</h3>
								<p className="text-xs text-[var(--text-secondary)] mt-0.5">
									Define target pool rules and schedules.
								</p>
							</div>
							<button
								type="button"
								aria-label="Close pool modal"
								onClick={() => setIsPoolModalOpen(false)}
								className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
							>
								<X size={18} />
							</button>
						</div>

						{/* Core Fields */}
						<div className="space-y-4">
							<div>
								<label className="block text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-2">
									Pool Name *
								</label>
								<input
									type="text"
									required
									value={poolName}
									onChange={(e) => setPoolName(e.target.value)}
									placeholder="e.g. Completed Titles Sync"
									className="w-full px-4 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-orange)] transition"
								/>
							</div>

							<div>
								<label className="block text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-2">
									Description
								</label>
								<textarea
									value={poolDesc}
									onChange={(e) => setPoolDesc(e.target.value)}
									placeholder="Explain pool target rules..."
									rows={2}
									className="w-full px-4 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-orange)] transition resize-none"
								/>
							</div>

							{/* Filters Settings */}
							<div className="p-4 bg-[var(--bg-primary)] rounded-2xl border border-[var(--border-primary)] space-y-4">
								<h4 className="text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
									Configure Filter Rules
								</h4>

								<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
									<div>
										<label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
											Read Statuses
										</label>
										<div className="flex flex-wrap gap-1.5">
											{[
												"unread",
												"reading",
												"completed",
												"dropped",
												"on_hold",
												"plan_to_read",
												"re_reading",
											].map((status) => {
												const active = poolReadStatuses.includes(status);
												return (
													<button
														key={status}
														type="button"
														onClick={() =>
															setPoolReadStatuses((prev) =>
																active
																	? prev.filter((s) => s !== status)
																	: [...prev, status],
															)
														}
														className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition duration-150 capitalize cursor-pointer ${
															active
																? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground"
																: "bg-[var(--bg-card)] border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400"
														}`}
													>
														{status.replace("_", " ")}
													</button>
												);
											})}
										</div>
									</div>

									<div>
										<label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
											Publish Statuses
										</label>
										<div className="flex flex-wrap gap-1.5">
											{["ongoing", "completed", "hiatus", "cancelled"].map(
												(status) => {
													const active = poolPublishStatuses.includes(status);
													return (
														<button
															key={status}
															type="button"
															onClick={() =>
																setPoolPublishStatuses((prev) =>
																	active
																		? prev.filter((s) => s !== status)
																		: [...prev, status],
																)
															}
															className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition duration-150 capitalize cursor-pointer ${
																active
																	? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground"
																	: "bg-[var(--bg-card)] border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400"
															}`}
														>
															{status}
														</button>
													);
												},
											)}
										</div>
									</div>

									<div>
										<label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
											Original Languages
										</label>
										<div className="flex flex-wrap gap-1.5">
											{["ja", "ko", "zh", "en", "vi", "ru"].map((lang) => {
												const active = poolLanguages.includes(lang);
												return (
													<button
														key={lang}
														type="button"
														onClick={() =>
															setPoolLanguages((prev) =>
																active
																	? prev.filter((l) => l !== lang)
																	: [...prev, lang],
															)
														}
														className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition duration-150 uppercase cursor-pointer ${
															active
																? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground"
																: "bg-[var(--bg-card)] border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400"
														}`}
													>
														{lang}
													</button>
												);
											})}
										</div>
									</div>

									<div>
										<label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-1.5">
											Content Ratings
										</label>
										<div className="flex flex-wrap gap-1.5">
											{["safe", "suggestive", "erotica", "pornographic"].map(
												(rating) => {
													const active = poolContentRatings.includes(rating);
													return (
														<button
															key={rating}
															type="button"
															onClick={() =>
																setPoolContentRatings((prev) =>
																	active
																		? prev.filter((r) => r !== rating)
																		: [...prev, rating],
																)
															}
															className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition duration-150 capitalize cursor-pointer ${
																active
																	? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground"
																	: "bg-[var(--bg-card)] border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400"
															}`}
														>
															{rating}
														</button>
													);
												},
											)}
										</div>
									</div>
								</div>

								{tags.length > 0 && (
									<div className="space-y-3 pt-2">
										<GroupedTagSelector
											allTags={tags}
											selectedTags={poolTagsInclude}
											onChange={setPoolTagsInclude}
											label="Include Tags"
											placeholder="Search tags to include..."
										/>
										<GroupedTagSelector
											allTags={tags}
											selectedTags={poolTagsExclude}
											onChange={setPoolTagsExclude}
											label="Exclude Tags"
											placeholder="Search tags to exclude..."
										/>
									</div>
								)}
							</div>

							{/* Sync Options & Schedule */}
							<div className="grid grid-cols-1 md:grid-cols-2 gap-6">
								<div className="space-y-3">
									<label className="block text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider">
										Sync Options
									</label>
									<div className="space-y-2">
										<label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
											<input
												type="checkbox"
												checked={poolSyncOptions.sync_metadata}
												onChange={() =>
													setPoolSyncOptions((prev) => ({
														...prev,
														sync_metadata: !prev.sync_metadata,
													}))
												}
												className="accent-[var(--brand-orange)]"
											/>
											<span>Sync Metadata</span>
										</label>
										<label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
											<input
												type="checkbox"
												checked={poolSyncOptions.sync_covers}
												onChange={() =>
													setPoolSyncOptions((prev) => ({
														...prev,
														sync_covers: !prev.sync_covers,
													}))
												}
												className="accent-[var(--brand-orange)]"
											/>
											<span>Sync Cover Arts Gallery</span>
										</label>
										<label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
											<input
												type="checkbox"
												checked={poolSyncOptions.sync_recommendations}
												onChange={() =>
													setPoolSyncOptions((prev) => ({
														...prev,
														sync_recommendations: !prev.sync_recommendations,
													}))
												}
												className="accent-[var(--brand-orange)]"
											/>
											<span>Sync Recommendations</span>
										</label>
										<label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
											<input
												type="checkbox"
												checked={poolSyncOptions.sync_trackers}
												onChange={() =>
													setPoolSyncOptions((prev) => ({
														...prev,
														sync_trackers: !prev.sync_trackers,
													}))
												}
												className="accent-purple-500"
											/>
											<span>Sync Tracker Metadata (AniList & MAL)</span>
										</label>
									</div>
								</div>

								<div className="space-y-3">
									<label className="block text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider">
										Sync Schedule
									</label>
									<div className="flex gap-4">
										<label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] cursor-pointer">
											<input
												type="radio"
												name="scheduleType"
												checked={scheduleType === "manual"}
												onChange={() => setScheduleType("manual")}
												className="accent-[var(--brand-orange)]"
											/>
											<span>Manual Trigger</span>
										</label>
										<label className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] cursor-not-allowed opacity-50">
											<input
												type="radio"
												name="scheduleType"
												checked={scheduleType === "interval"}
												disabled
												onChange={() => setScheduleType("interval")}
												className="accent-[var(--brand-orange)]"
											/>
											<span>Định kỳ (chưa hỗ trợ)</span>
										</label>
									</div>

									<p role="status" className="text-xs text-muted-foreground">
										Hiện chỉ hỗ trợ chạy thủ công. Lịch định kỳ đã lưu trước đây
										không tự chạy.
									</p>
									{scheduleType === "interval" && (
										<input
											type="number"
											required
											min="1"
											placeholder="e.g. 24"
											value={intervalHours}
											onChange={(e) =>
												setIntervalHours(
													e.target.value === "" ? "" : Number(e.target.value),
												)
											}
											className="w-28 px-3 py-1.5 rounded-lg border border-[var(--border-primary)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none"
										/>
									)}
								</div>
							</div>
						</div>

						<div className="pt-3 border-t border-[var(--border-primary)] flex justify-end space-x-3">
							<button
								type="button"
								onClick={() => setIsPoolModalOpen(false)}
								className="px-5 py-2.5 border border-[var(--border-primary)] rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
							>
								Cancel
							</button>
							<button
								type="submit"
								className="px-6 py-2.5 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground font-bold text-xs rounded-xl shadow transition cursor-pointer"
							>
								{editingPool ? "Save Changes" : "Create Pool"}
							</button>
						</div>
					</form>
				</div>
			)}

			{/* MODAL 3: SEQUENTIAL BATCH SYNC RUNNER */}
			{isRunnerOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Sequential Sync Runner"
					className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
				>
					<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-2xl flex flex-col p-6 space-y-5 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
						<div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-3">
							<div className="flex items-center gap-2">
								<Terminal className="text-[var(--brand-orange)]" size={20} />
								<div>
									<h3 className="text-lg font-extrabold text-[var(--text-primary)]">
										Sequential Sync Runner
									</h3>
									<p className="text-xs text-[var(--text-secondary)]">
										Running: {runnerTitle}
									</p>
								</div>
							</div>
							{runnerStatus !== "running" && runnerStatus !== "paused" && (
								<button
									type="button"
									aria-label="Close runner"
									onClick={() => {
										setIsRunnerOpen(false);
										void fetchStats();
										void fetchLogs();
										void fetchSyncRuns();
									}}
									className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition cursor-pointer"
								>
									<X size={18} />
								</button>
							)}
						</div>

						{/* Overall Progress Bar */}
						<div className="space-y-1.5">
							<div className="flex justify-between items-center text-xs font-bold text-[var(--text-primary)]">
								<span>Progress</span>
								<span className="tabular-nums">
									{runnerIndex} / {runnerMangas.length} Titles (
									{runnerProgressPercent}%)
								</span>
							</div>
							<div className="w-full bg-zinc-200 dark:bg-zinc-800 h-2.5 rounded-full overflow-hidden border border-[var(--border-primary)]">
								<div
									className="bg-gradient-to-r from-orange-500 to-amber-500 h-full transition-all duration-300 rounded-full"
									style={{ width: `${runnerProgressPercent}%` }}
								/>
							</div>
						</div>

						{/* Metrics Dashboard */}
						<div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[var(--bg-primary)] p-4 rounded-2xl border border-[var(--border-primary)]">
							<div>
								<span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase block">
									Elapsed Time
								</span>
								<strong className="text-sm text-[var(--text-primary)] font-extrabold font-mono tabular-nums">
									{new Date(runnerElapsed * 1000).toISOString().substr(14, 5)}
								</strong>
							</div>
							<div>
								<span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase block">
									Speed
								</span>
								<strong className="text-sm text-[var(--text-primary)] font-extrabold font-mono tabular-nums">
									{runnerElapsed > 0
										? (
												(runnerStats.completed + runnerStats.failed) /
												(runnerElapsed / 60)
											).toFixed(1)
										: "0.0"}{" "}
									/ min
								</strong>
							</div>
							<div>
								<span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase block">
									API Requests
								</span>
								<strong className="text-sm text-[var(--text-primary)] font-extrabold font-mono tabular-nums">
									{runnerStats.apiRequests}
								</strong>
							</div>
							<div>
								<span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase block">
									Active Workers
								</span>
								<strong className="text-sm text-[var(--text-primary)] font-extrabold font-mono tabular-nums">
									{runnerStatus === "running" || runnerStatus === "paused"
										? `${activeWorkersCount} / ${selectedConcurrency}`
										: "0"}
								</strong>
							</div>
							<div>
								<span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase block">
									Failed Items
								</span>
								<strong
									className={`text-sm font-extrabold font-mono tabular-nums ${runnerStats.failed > 0 ? "text-rose-500" : "text-[var(--text-primary)]"}`}
								>
									{runnerStats.failed}
								</strong>
							</div>
						</div>

						{/* Current Item Panel */}
						{runnerStatus === "running" || runnerStatus === "paused" ? (
							<div className="flex items-center gap-4 p-4 border border-[var(--border-primary)] bg-[var(--bg-primary)] rounded-2xl">
								{runnerMangas[runnerIndex]?.cover_url ? (
									<div className="w-10 h-14 rounded overflow-hidden shrink-0 border border-[var(--border-primary)]">
										<BlurredCover
											src={runnerMangas[runnerIndex].cover_url!}
											alt={runnerMangas[runnerIndex].title || "Current cover"}
											censored={runnerMangas[runnerIndex].cover_censored}
											contentRating={runnerMangas[runnerIndex].content_rating}
											shouldBlur={
												Boolean(runnerMangas[runnerIndex].cover_censored) ||
												shouldBlur(runnerMangas[runnerIndex])
											}
											showCensoredTitle={false}
											className="w-full h-full object-cover"
										/>
									</div>
								) : (
									<div className="w-10 h-14 rounded bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center shrink-0 text-[var(--text-secondary)] border border-[var(--border-primary)]">
										<Layers size={16} />
									</div>
								)}
								<div className="min-w-0 flex-1">
									<span className="text-[10px] font-extrabold text-[var(--brand-orange)] uppercase tracking-wider block">
										Currently Syncing
									</span>
									<span className="text-sm font-bold text-[var(--text-primary)] block truncate">
										{runnerMangas[runnerIndex]?.title || "Preparing..."}
									</span>
									<span className="text-xs text-[var(--text-secondary)] block truncate mt-0.5 animate-pulse">
										Processing assets from MangaDex...
									</span>
								</div>
							</div>
						) : (
							<div className="p-4 border border-[var(--border-primary)] bg-[var(--bg-primary)] rounded-2xl text-center space-y-1">
								<CheckCircle2
									className={`mx-auto ${runnerStatus === "completed" ? "text-emerald-500" : "text-[var(--text-secondary)]"}`}
									size={28}
								/>
								<h4 className="text-sm font-bold text-[var(--text-primary)] capitalize">
									Sync Run {runnerStatus}
								</h4>
								<p className="text-xs text-[var(--text-secondary)]">
									{runnerStats.completed} titles successfully synced.{" "}
									{runnerStats.failed} errors recorded.
								</p>
							</div>
						)}

						{/* Scrolling Logs Terminal */}
						<div className="space-y-1.5 flex-1 min-h-0 flex flex-col">
							<span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block">
								Terminal Outputs Log
							</span>
							<div className="h-44 bg-zinc-950 text-green-400 font-mono text-[11px] p-3 rounded-xl overflow-y-auto border border-zinc-800 space-y-0.5 select-text">
								{runnerLogs.map((logLine, idx) => (
									<div key={idx} className="leading-normal whitespace-pre-wrap">
										{logLine}
									</div>
								))}
							</div>
						</div>

						{/* Runner Control Actions */}
						<div className="pt-3 border-t border-[var(--border-primary)] flex justify-between items-center">
							<div className="flex gap-2">
								{runnerStatus === "running" && (
									<button
										type="button"
										onClick={pauseRunner}
										className="px-4 py-2 border border-[var(--border-primary)] hover:border-zinc-400 text-xs font-bold text-[var(--text-primary)] rounded-xl transition cursor-pointer flex items-center gap-1.5"
									>
										<Pause size={14} />
										<span>Pause</span>
									</button>
								)}
								{runnerStatus === "paused" && (
									<button
										type="button"
										onClick={resumeRunner}
										className="px-4 py-2 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-1.5"
									>
										<Play size={14} />
										<span>Resume</span>
									</button>
								)}
								{(runnerStatus === "running" || runnerStatus === "paused") && (
									<button
										type="button"
										onClick={() => void cancelRunner()}
										className="px-4 py-2 bg-rose-500/10 text-rose-500 border border-rose-500/25 text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-1.5"
									>
										<XCircle size={14} />
										<span>Cancel Sync</span>
									</button>
								)}
							</div>

							{(runnerStatus === "completed" ||
								runnerStatus === "cancelled") && (
								<button
									type="button"
									onClick={() => {
										setIsRunnerOpen(false);
										void fetchStats();
										void fetchLogs();
										void fetchSyncRuns();
									}}
									className="px-6 py-2 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground text-xs font-bold rounded-xl shadow transition cursor-pointer"
								>
									Close Runner
								</button>
							)}
						</div>
					</div>
				</div>
			)}
		</div>
	);
};

export default SyncManagerPage;
