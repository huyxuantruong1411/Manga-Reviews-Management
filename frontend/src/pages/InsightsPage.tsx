import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	Compass,
	Database,
	GitFork,
	Layers,
	ListChecks,
	RefreshCw,
	Scale,
	ShieldCheck,
	Sparkles,
	Table2,
	Users,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import type React from "react";
import {
	lazy,
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { EntityDrawer } from "@/components/insights/shared/EntityDrawer";
import { GlobalInsightFilters } from "@/components/insights/shared/GlobalInsightFilters";
import { ReleaseFreshnessBanner } from "@/components/insights/shared/ReleaseFreshnessBanner";
import { ActionsView } from "@/components/insights/views/ActionsView";
import { ConsensusView } from "@/components/insights/views/ConsensusView";
import { CreatorsView } from "@/components/insights/views/CreatorsView";
import { EcosystemView } from "@/components/insights/views/EcosystemView";
import { JourneyView } from "@/components/insights/views/JourneyView";
import { OverviewView } from "@/components/insights/views/OverviewView";
import { QualityView } from "@/components/insights/views/QualityView";
import { SynergyView } from "@/components/insights/views/SynergyView";
import { TasteView } from "@/components/insights/views/TasteView";
import { ChartPanelSkeleton } from "@/components/loading/PageSkeletons";
import {
	AnimatedTabPanel,
	AnimatedTabPill,
} from "@/components/motion/MotionPrimitives";
import { DataState } from "@/components/patterns/DataState";
import { PageShell } from "@/components/patterns/PageShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	useActiveOrSelectedManifest,
	useArrowDataset,
	usePipelineControl,
	useReleaseCapabilities,
	useReleasesList,
} from "@/hooks/useAnalyticsLabDatasets";
import { useDeferredSwitch } from "@/hooks/useDeferredSwitch";
import { useInsightActions } from "@/hooks/useInsightActions";
import {
	parseFocusToken,
	useInsightsUrlState,
} from "@/hooks/useInsightsUrlState";
import {
	DEFAULT_POPULATION_FILTER,
	filterMangaPopulation,
	isPopulationFilterActive,
	type PopulationFilter,
} from "@/lib/dynamicChartEngine";
import {
	buildLibraryFilterUrl,
	parseActionPayload,
} from "@/lib/insightScoring";
import type {
	ActionQueueId,
	BacklogVelocityRow,
	CreatorConsistencyRow,
	EcosystemFormatRow,
	ExternalConsensusRow,
	FitBacktestRow,
	InsightFeedRow,
	InsightViewId,
	MangaInsightProfileRow,
	MetadataHealthRow,
	OcrLexicalRow,
	ReviewAspectRow,
	SeriesCompletionRow,
	TagSynergyRow,
	TasteCalibrationRow,
} from "@/types/insights";

// Strict WASM isolation: ONLY OlapExplorerView imports @perspective-dev/*
const OlapExplorerView = lazy(
	() => import("@/components/insights/views/OlapExplorerView"),
);

const insightsQueryClient = new QueryClient({
	defaultOptions: {
		queries: {
			retry: 1,
			staleTime: 60_000,
		},
	},
});

const VIEW_TABS: Array<{
	id: InsightViewId;
	label: string;
	icon: React.FC<{ className?: string }>;
}> = [
	{ id: "overview", label: "Tổng quan", icon: Sparkles },
	{ id: "ecosystem", label: "Hệ sinh thái & Format", icon: Layers },
	{ id: "taste", label: "Gu đọc", icon: Compass },
	{ id: "synergy", label: "Kết hợp tag", icon: GitFork },
	{ id: "journey", label: "Hành trình & Backlog", icon: Database },
	{ id: "creators", label: "Tác giả & Họa sĩ", icon: Users },
	{ id: "consensus", label: "So với cộng đồng", icon: Scale },
	{ id: "quality", label: "Review & Chất lượng", icon: ShieldCheck },
	{ id: "actions", label: "Trung tâm hành động", icon: ListChecks },
	{ id: "explorer", label: "OLAP Explorer", icon: Table2 },
];

const VALID_QUEUES = new Set<ActionQueueId>([
	"next_read",
	"completed_unrated",
	"stale_backlog",
	"metadata_fix",
	"tracker_enrichment",
]);

const InsightsStudioInner: React.FC = () => {
	const navigate = useNavigate();
	const {
		state,
		setView,
		setFocus,
		setScope,
		setMinRel,
		setFdrOnly,
		setPreset,
		setRelease,
	} = useInsightsUrlState();

	const [populationFilter, setPopulationFilter] = useState<PopulationFilter>(
		DEFAULT_POPULATION_FILTER,
	);
	const [activeView, setActiveView] = useState<InsightViewId>(state.view);
	useEffect(() => {
		setActiveView(state.view);
	}, [state.view]);
	const handleSelectView = useCallback(
		(view: InsightViewId, opts?: { queue?: string; sub?: string }) => {
			setActiveView(view);
			setView(view, opts);
		},
		[setView],
	);

	const manifestQuery = useActiveOrSelectedManifest(state.release);
	const releasesQuery = useReleasesList();
	const manifest = manifestQuery.data ?? null;
	const { renderedKey: renderedView, isSwitching: isViewSwitching } =
		useDeferredSwitch(activeView, {
			enabled: Boolean(manifest),
			minSkeletonMs: 75,
		});
	const capabilities = useReleaseCapabilities(manifest);
	const actions = useInsightActions(manifest?.release_id ?? null);
	const pipeline = usePipelineControl({
		onReleasePublished: () => setRelease(null),
	});

	// Identify previous release for WP6 Release Diff on overview
	const previousReleaseId = useMemo(() => {
		const list = releasesQuery.data ?? [];
		if (!manifest || list.length < 2) return null;
		const idx = list.findIndex((r) => r.release_id === manifest.release_id);
		if (idx < 0 || idx + 1 >= list.length) return null;
		const candidate = list[idx + 1];
		return candidate.has_insight_feed ? candidate.release_id : null;
	}, [releasesQuery.data, manifest]);

	const prevManifestQuery = useActiveOrSelectedManifest(
		state.view === "overview" && previousReleaseId ? previousReleaseId : null,
	);
	const prevFeedQuery = useArrowDataset<InsightFeedRow>(
		state.view === "overview" && previousReleaseId
			? prevManifestQuery.data
			: null,
		"gld_insight_feed",
		Boolean(state.view === "overview" && previousReleaseId),
	);

	// Load only datasets required by active view (never load WASM outside explorer)
	const need = (views: InsightViewId[]) => views.includes(state.view);

	const feedQuery = useArrowDataset<InsightFeedRow>(
		manifest,
		"gld_insight_feed",
		need(["overview"]),
	);
	const ecosystemQuery = useArrowDataset<EcosystemFormatRow>(
		manifest,
		"gld_ecosystem_and_format_profile",
		need(["ecosystem"]),
	);
	const backtestQuery = useArrowDataset<FitBacktestRow>(
		manifest,
		"gld_fit_backtest",
		need(["overview"]),
	);
	// Lightweight (~72KB) taste dataset powers global Tag filter options across all chart views
	const tasteQuery = useArrowDataset<TasteCalibrationRow>(
		manifest,
		"gld_taste_calibration",
		state.view !== "explorer",
	);
	const synergyQuery = useArrowDataset<TagSynergyRow>(
		manifest,
		"gld_tag_synergy",
		need(["taste", "synergy"]),
	);
	const completionQuery = useArrowDataset<SeriesCompletionRow>(
		manifest,
		"gld_series_completion_friction",
		need(["journey"]),
	);
	const velocityQuery = useArrowDataset<BacklogVelocityRow>(
		manifest,
		"gld_backlog_velocity",
		need(["journey"]),
	);
	const creatorsQuery = useArrowDataset<CreatorConsistencyRow>(
		manifest,
		"gld_creator_consistency",
		need(["creators"]),
	);
	const consensusQuery = useArrowDataset<ExternalConsensusRow>(
		manifest,
		"gld_external_consensus_gap",
		need(["overview", "consensus"]),
	);
	const aspectQuery = useArrowDataset<ReviewAspectRow>(
		manifest,
		"gld_review_aspect_profile",
		need(["quality"]),
	);
	const metadataQuery = useArrowDataset<MetadataHealthRow>(
		manifest,
		"gld_metadata_health",
		need(["quality", "actions"]),
	);
	const ocrQuery = useArrowDataset<OcrLexicalRow>(
		manifest,
		"gld_ocr_lexical_atlas",
		need(["quality"]),
	);
	// Manga profile enables dynamic client-side population filtering and arbitrary X-axis binning
	const mangaQuery = useArrowDataset<MangaInsightProfileRow>(
		manifest,
		"gld_manga_insight_profile",
		state.view !== "explorer",
	);

	const allMangaRows = mangaQuery.data ?? [];
	const isPopulationFiltered = useMemo(
		() => isPopulationFilterActive(populationFilter),
		[populationFilter],
	);
	const filteredMangaRows = useMemo(
		() => filterMangaPopulation(allMangaRows, populationFilter),
		[allMangaRows, populationFilter],
	);

	const languageOptions = useMemo(() => {
		const langs = new Set<string>();
		for (const m of allMangaRows) {
			if (m.original_language) langs.add(m.original_language);
		}
		return Array.from(langs).sort();
	}, [allMangaRows]);

	const tagOptions = useMemo(() => {
		const seen = new Map<string, { id: string; label: string; n: number }>();
		for (const t of tasteQuery.data ?? []) {
			if (
				t.cohort_scope === "all_library" &&
				t.dimension_type === "tag" &&
				t.dimension_entity_id
			) {
				seen.set(t.dimension_entity_id, {
					id: t.dimension_entity_id,
					label: t.dimension_value,
					n: t.total_manga_count,
				});
			}
		}
		return Array.from(seen.values())
			.sort((a, b) => b.n - a.n)
			.map(({ id, label }) => ({ id, label }));
	}, [tasteQuery.data]);

	const actionBadgeCount = useMemo(() => {
		return allMangaRows.filter((m) => {
			if (actions.doneIds.has(m.manga_id)) return false;
			if (m.is_real_metadata_gap !== undefined) {
				return Boolean(
					m.is_reviewed_unrated ||
						m.is_real_metadata_gap ||
						m.is_on_hold_pub_completed ||
						m.is_read_completed_pub_ongoing,
				);
			}
			return (
				m.is_completed_unrated || m.is_stale_backlog || m.needs_metadata_fix
			);
		}).length;
	}, [allMangaRows, actions.doneIds]);

	const handlePrimaryAction = useCallback(
		(row: InsightFeedRow) => {
			const payload = parseActionPayload(row.action_payload_json);
			switch (row.action_type) {
				case "open_library_filter": {
					const url = buildLibraryFilterUrl(payload);
					navigate(url ?? "/");
					return;
				}
				case "triage_backlog":
					setView("actions", {
						queue: "stale_backlog",
						sub: typeof payload?.sub === "string" ? payload.sub : null,
					});
					return;
				case "rate_completed":
					setView("actions", {
						queue: "completed_unrated",
						sub: typeof payload?.sub === "string" ? payload.sub : null,
					});
					return;
				case "fix_metadata":
					setView("actions", {
						queue: "metadata_fix",
						sub: typeof payload?.sub === "string" ? payload.sub : null,
					});
					return;
				case "enrich_trackers":
					setView("actions", { queue: "tracker_enrichment" });
					return;
				case "scan_ocr":
					navigate("/panel-words-detector");
					return;
				case "open_creator": {
					const cid =
						typeof payload?.creatorId === "string" ? payload.creatorId : null;
					const slug =
						typeof payload?.creatorSlug === "string"
							? payload.creatorSlug
							: null;
					if (cid && slug) {
						navigate(
							`/author/${encodeURIComponent(cid)}/${encodeURIComponent(slug)}`,
						);
					} else {
						setView("creators", { focusToken: row.focus_token });
					}
					return;
				}
				case "open_view": {
					const targetView =
						typeof payload?.view === "string"
							? (payload.view as InsightViewId)
							: row.target_view;
					setView(targetView, {
						focusToken: row.focus_token,
						queue: typeof payload?.queue === "string" ? payload.queue : null,
						sub: typeof payload?.sub === "string" ? payload.sub : null,
					});
					return;
				}
				default:
					setView(row.target_view, { focusToken: row.focus_token });
			}
		},
		[navigate, setView],
	);

	const handleInspectInsight = useCallback(
		(row: InsightFeedRow) => {
			setView(row.target_view, { focusToken: row.focus_token });
		},
		[setView],
	);

	const handleOpenExplorerFromInsight = useCallback(
		(row: InsightFeedRow) => {
			if (!row.explorer_preset_id) {
				setView("explorer");
				return;
			}
			const parsed = parseFocusToken(row.focus_token);
			if (parsed?.type === "tag") {
				setView("explorer", {
					preset: row.explorer_preset_id,
					focusCol: "dimension_entity_id",
					focusVal: parsed.key,
				});
			} else if (parsed?.type === "pair") {
				setView("explorer", {
					preset: row.explorer_preset_id,
					focusCol: "mart_row_key",
					focusVal: parsed.key,
				});
			} else if (parsed?.type === "creator") {
				setView("explorer", {
					preset: row.explorer_preset_id,
					focusCol: "creator_id",
					focusVal: parsed.key,
				});
			} else {
				setView("explorer", { preset: row.explorer_preset_id });
			}
		},
		[setView],
	);

	const activeQueue: ActionQueueId =
		state.queue && VALID_QUEUES.has(state.queue as ActionQueueId)
			? (state.queue as ActionQueueId)
			: "next_read";

	return (
		<PageShell
			title="Phân Tích Chuyên Sâu"
			description="Insight định lượng, kiểm định thống kê FDR, phân tích cohort tùy chỉnh và tự động hóa cập nhật ngay trên giao diện."
			actions={
				manifest ? (
					<div className="flex flex-wrap items-center gap-1.5">
						<Badge variant="outline">Release: {manifest.release_id}</Badge>
						<Badge variant="outline">Snapshot: {manifest.snapshot_date}</Badge>
						<Badge variant="outline">
							Metrics v{manifest.metric_definition_version}
						</Badge>
					</div>
				) : undefined
			}
		>
			<ReleaseFreshnessBanner
				capabilities={capabilities}
				releases={releasesQuery.data ?? []}
				selectedReleaseId={state.release}
				onSelectRelease={setRelease}
				pipelineStatus={pipeline.status}
				isPipelineRunning={pipeline.isRunning}
				isCancelling={pipeline.isCancelling}
				isActivating={pipeline.isActivating}
				onTriggerRun={pipeline.triggerRun}
				onCancelRun={pipeline.cancelRun}
				onActivateRelease={pipeline.activateRelease}
			/>

			{/* Sub-navigation across Insight views */}
			<LayoutGroup id="insights-view-tabs">
				<nav
					aria-label="Mục Phân Tích Chuyên Sâu"
					className="flex gap-1.5 overflow-x-auto border-b border-border pb-2"
				>
					{VIEW_TABS.map((tab) => {
						const Icon = tab.icon;
						const active = activeView === tab.id;
						return (
							<Button
								key={tab.id}
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => handleSelectView(tab.id)}
								aria-current={active ? "page" : undefined}
								className={
									active
										? "relative shrink-0 text-xs text-primary-foreground hover:bg-transparent hover:text-primary-foreground"
										: "relative shrink-0 text-xs text-muted-foreground hover:text-foreground"
								}
							>
								{active && (
									<AnimatedTabPill
										layoutId="insights-view-tab-pill"
										className="rounded-md bg-primary shadow-xs"
									/>
								)}
								<Icon className="relative z-10 size-3.5" />
								<span className="relative z-10">{tab.label}</span>
								{tab.id === "actions" && actionBadgeCount > 0 && (
									<Badge
										variant={active ? "secondary" : "outline"}
										className="relative z-10 ml-0.5 px-1.5 text-2xs tabular-nums"
									>
										{actionBadgeCount}
									</Badge>
								)}
							</Button>
						);
					})}
				</nav>
			</LayoutGroup>

			{/* Shared global & population cohort filters (hidden on Explorer & Actions) */}
			{state.view !== "explorer" && state.view !== "actions" && (
				<GlobalInsightFilters
					scope={state.scope}
					minRel={state.minRel}
					fdrOnly={state.fdrOnly}
					onScopeChange={setScope}
					onMinRelChange={setMinRel}
					onFdrOnlyChange={setFdrOnly}
					populationFilter={populationFilter}
					onPopulationFilterChange={setPopulationFilter}
					filteredMangaCount={filteredMangaRows.length}
					totalMangaCount={allMangaRows.length}
					languageOptions={languageOptions}
					tagOptions={tagOptions}
				/>
			)}

			{manifestQuery.isError && !manifest ? (
				<Card>
					<CardContent className="flex flex-col items-center gap-3 py-12 text-center">
						<Database className="size-9 text-muted-foreground" />
						<p className="font-heading text-base font-bold text-foreground">
							Chưa có dữ liệu phân tích chuyên sâu
						</p>
						<p className="max-w-lg text-xs text-muted-foreground">
							Nhấn nút bên dưới để hệ thống tự động trích xuất snapshot từ
							MongoDB và xây dựng toàn bộ báo cáo — không cần chạy bất cứ câu
							lệnh nào.
						</p>
						<div className="flex flex-wrap items-center justify-center gap-2">
							<Button
								type="button"
								disabled={pipeline.isRunning}
								onClick={() => pipeline.triggerRun("full", true)}
							>
								<RefreshCw className="size-4" />
								<span>
									{pipeline.isRunning
										? "Đang khởi tạo dữ liệu..."
										: "Khởi tạo dữ liệu phân tích ngay"}
								</span>
							</Button>
							<Button
								type="button"
								variant="outline"
								onClick={() => void manifestQuery.refetch()}
							>
								Thử tải lại
							</Button>
						</div>
					</CardContent>
				</Card>
			) : (
				<DataState
					isLoading={manifestQuery.isLoading}
					isError={false}
					error={null}
				>
					{manifest &&
						(isViewSwitching ? (
							<AnimatedTabPanel tabKey={`skeleton-${activeView}`}>
								<ChartPanelSkeleton height="h-80" />
							</AnimatedTabPanel>
						) : (
							<AnimatedTabPanel tabKey={`content-${renderedView}`}>
								{renderedView === "overview" && (
									<OverviewView
										loading={
											feedQuery.isLoading ||
											tasteQuery.isLoading ||
											mangaQuery.isLoading
										}
										isLegacyRelease={Boolean(capabilities?.isLegacyV1Release)}
										feedRows={feedQuery.data ?? []}
										previousFeedRows={prevFeedQuery.data ?? []}
										previousReleaseId={previousReleaseId}
										tasteRows={tasteQuery.data ?? []}
										consensusRows={consensusQuery.data ?? []}
										backtestRows={backtestQuery.data ?? []}
										mangaRows={filteredMangaRows}
										scope={state.scope}
										minRel={state.minRel}
										fdrOnly={state.fdrOnly}
										dismissedIds={actions.dismissedIds}
										onDismiss={actions.dismissInsight}
										onPrimaryAction={handlePrimaryAction}
										onInspectInsight={handleInspectInsight}
										onOpenExplorer={handleOpenExplorerFromInsight}
										onNavigateView={(view, queue, sub) =>
											handleSelectView(view, { queue, sub })
										}
									/>
								)}

								{renderedView === "ecosystem" && (
									<EcosystemView
										loading={ecosystemQuery.isLoading || mangaQuery.isLoading}
										isLegacyRelease={Boolean(capabilities?.isLegacyV1Release)}
										rows={ecosystemQuery.data ?? []}
										mangaRows={filteredMangaRows}
										isPopulationFiltered={isPopulationFiltered}
									/>
								)}

								{renderedView === "taste" && (
									<TasteView
										loading={tasteQuery.isLoading || mangaQuery.isLoading}
										rows={tasteQuery.data ?? []}
										mangaRows={filteredMangaRows}
										isPopulationFiltered={isPopulationFiltered}
										scope={state.scope}
										minRel={state.minRel}
										fdrOnly={state.fdrOnly}
										onSelectFocus={setFocus}
									/>
								)}

								{renderedView === "synergy" && (
									<SynergyView
										loading={synergyQuery.isLoading || mangaQuery.isLoading}
										rows={synergyQuery.data ?? []}
										mangaRows={filteredMangaRows}
										isPopulationFiltered={isPopulationFiltered}
										minRel={state.minRel}
										onSelectFocus={setFocus}
									/>
								)}

								{renderedView === "journey" && (
									<JourneyView
										loading={
											completionQuery.isLoading ||
											velocityQuery.isLoading ||
											mangaQuery.isLoading
										}
										completionRows={completionQuery.data ?? []}
										velocityRows={velocityQuery.data ?? []}
										mangaRows={filteredMangaRows}
										isPopulationFiltered={isPopulationFiltered}
										onSelectFocus={setFocus}
									/>
								)}

								{renderedView === "creators" && (
									<CreatorsView
										loading={creatorsQuery.isLoading || mangaQuery.isLoading}
										rows={creatorsQuery.data ?? []}
										mangaRows={filteredMangaRows}
										isPopulationFiltered={isPopulationFiltered}
										onSelectFocus={setFocus}
									/>
								)}

								{renderedView === "consensus" && (
									<ConsensusView
										loading={consensusQuery.isLoading || mangaQuery.isLoading}
										rows={consensusQuery.data ?? []}
										mangaRows={filteredMangaRows}
										isPopulationFiltered={isPopulationFiltered}
										onSelectFocus={setFocus}
										onOpenTrackerQueue={() =>
											setView("actions", { queue: "tracker_enrichment" })
										}
									/>
								)}

								{renderedView === "quality" && (
									<QualityView
										loading={
											aspectQuery.isLoading ||
											metadataQuery.isLoading ||
											ocrQuery.isLoading
										}
										aspectRows={aspectQuery.data ?? []}
										metadataRows={metadataQuery.data ?? []}
										ocrRows={ocrQuery.data ?? []}
										mangaRows={filteredMangaRows}
										onSelectFocus={setFocus}
									/>
								)}

								{renderedView === "actions" && (
									<ActionsView
										loading={mangaQuery.isLoading}
										isLegacyRelease={Boolean(capabilities?.isLegacyV1Release)}
										rows={allMangaRows}
										initialQueue={activeQueue}
										initialSub={state.sub}
										doneIds={actions.doneIds}
										busyIds={actions.busyIds}
										batchProgress={actions.batchProgress}
										onMarkDone={actions.markDone}
										onExecuteSingle={actions.executeSingleAction}
										onExecuteBatch={actions.executeBatch}
										onResetBatchSummary={actions.resetBatchSummary}
									/>
								)}

								{renderedView === "explorer" && (
									<Suspense
										fallback={<ChartPanelSkeleton height="h-[540px]" />}
									>
										<OlapExplorerView
											manifest={manifest}
											activePresetId={state.preset}
											focusCol={state.focusCol}
											focusVal={state.focusVal}
											onSelectPreset={setPreset}
										/>
									</Suspense>
								)}
							</AnimatedTabPanel>
						))}
				</DataState>
			)}

			<EntityDrawer
				focus={state.focus}
				onClose={() => setFocus(null)}
				tasteRows={tasteQuery.data}
				synergyRows={synergyQuery.data}
				creatorRows={creatorsQuery.data}
				mangaRows={allMangaRows}
				aspectRows={aspectQuery.data}
				onOpenExplorer={(presetId, focusCol, focusVal) =>
					setView("explorer", { preset: presetId, focusCol, focusVal })
				}
			/>
		</PageShell>
	);
};

export const InsightsPage: React.FC = () => (
	<QueryClientProvider client={insightsQueryClient}>
		<InsightsStudioInner />
	</QueryClientProvider>
);

export default InsightsPage;
