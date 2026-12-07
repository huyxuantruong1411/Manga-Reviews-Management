import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/react-query";
import {
	Activity,
	AlertCircle,
	BookOpen,
	CheckSquare,
	Download,
	Filter,
	Microscope,
	Play,
	RefreshCw,
	Settings2,
	ShieldCheck,
	Sparkles,
} from "lucide-react";
import type React from "react";
import { lazy, Suspense, startTransition, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { notifySemanticConfigChanged, semanticApi } from "@/api/semantic";
import { CapabilityBar } from "@/components/semantic/CapabilityBar";
import { CurationTab } from "@/components/semantic/curation/CurationTab";
import { GuideToolbarButton } from "@/components/semantic/guide/GuideToolbarButton";
import { SemanticGuideTour } from "@/components/semantic/guide/SemanticGuideTour";
import { TabGuideBanner } from "@/components/semantic/guide/TabGuideBanner";
import { useSemanticGuide } from "@/components/semantic/guide/useSemanticGuide";
import { AutoPipelineDialog } from "@/components/semantic/pipeline/AutoPipelineDialog";
import { StageBadge } from "@/components/semantic/StageBadge";
import { SelectTab } from "@/components/semantic/select/SelectTab";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SelectionSpecV1 } from "@/types/semantic";

const ExtractTab = lazy(() =>
	import("@/components/semantic/extract/ExtractTab").then((m) => ({
		default: m.ExtractTab,
	})),
);
const RunsTab = lazy(() =>
	import("@/components/semantic/runs/RunsTab").then((m) => ({
		default: m.RunsTab,
	})),
);
const LibraryTab = lazy(() =>
	import("@/components/semantic/library/LibraryTab").then((m) => ({
		default: m.LibraryTab,
	})),
);
const ExportsTab = lazy(() =>
	import("@/components/semantic/exports/ExportsTab").then((m) => ({
		default: m.ExportsTab,
	})),
);
const ReviewTab = lazy(() =>
	import("@/components/semantic/review/ReviewTab").then((m) => ({
		default: m.ReviewTab,
	})),
);
const SettingsTab = lazy(() =>
	import("@/components/semantic/settings/SettingsTab").then((m) => ({
		default: m.SettingsTab,
	})),
);

const semanticQueryClient = new QueryClient({
	defaultOptions: {
		queries: {
			retry: 1,
			staleTime: 30_000,
		},
	},
});

type SemanticTabKey =
	| "curation"
	| "select"
	| "extract"
	| "runs"
	| "library"
	| "review"
	| "exports"
	| "settings";

const VALID_TABS = new Set<SemanticTabKey>([
	"curation",
	"select",
	"extract",
	"runs",
	"library",
	"review",
	"exports",
	"settings",
]);

function normalizeTab(raw: string | null): SemanticTabKey {
	if (raw && VALID_TABS.has(raw as SemanticTabKey)) {
		return raw as SemanticTabKey;
	}
	return "curation";
}

const SemanticLabShell: React.FC = () => {
	const [searchParams, setSearchParams] = useSearchParams();
	const activeTab = normalizeTab(searchParams.get("tab"));
	const rawMangaId = searchParams.get("manga_id");
	const urlMangaId = rawMangaId && rawMangaId !== "all" ? rawMangaId : null;
	const urlMangaTitle = searchParams.get("manga_title");
	const urlPipelineId = searchParams.get("pipeline");
	const urlSub = searchParams.get("sub");
	const [autoPipelineOpen, setAutoPipelineOpen] = useState(
		() => searchParams.get("auto") === "1",
	);
	const [basketSpec, setBasketSpec] = useState<SelectionSpecV1 | null>(null);
	const [enabling, setEnabling] = useState(false);
	const [enableErr, setEnableErr] = useState<string | null>(null);
	const [startingWorker, setStartingWorker] = useState(false);

	useEffect(() => {
		if (searchParams.get("auto") === "1") {
			setAutoPipelineOpen(true);
			const next = new URLSearchParams(searchParams);
			next.delete("auto");
			startTransition(() => {
				setSearchParams(next, { replace: true });
			});
		}
	}, [searchParams, setSearchParams]);

	const { data, isLoading, isError, refetch } = useQuery({
		queryKey: ["semantic", "capabilities"],
		queryFn: semanticApi.getCapabilities,
	});

	const workerQuery = useQuery({
		queryKey: ["semantic", "worker-status"],
		queryFn: semanticApi.getWorkerStatus,
		enabled: Boolean(data && data.stages.length > 0),
		retry: 0,
		refetchInterval: 10_000,
	});

	const handleEnableSemanticNow = async () => {
		try {
			setEnabling(true);
			setEnableErr(null);
			await semanticApi.updateGuiSettings({
				enabled: true,
				persist_to_env: true,
			});
			notifySemanticConfigChanged();
			await refetch();
		} catch (err) {
			setEnableErr(
				err instanceof Error
					? err.message
					: "Không thể bật Phòng đặc trưng từ giao diện.",
			);
		} finally {
			setEnabling(false);
		}
	};

	const handleQuickStartWorker = async () => {
		try {
			setStartingWorker(true);
			await semanticApi.startWorker();
			await workerQuery.refetch();
		} finally {
			setStartingWorker(false);
		}
	};

	const handleTabChange = (
		nextTab: string,
		extraParams?: Record<string, string | null>,
	) => {
		const next = new URLSearchParams(searchParams);
		next.set("tab", normalizeTab(nextTab));
		if (extraParams) {
			for (const [k, v] of Object.entries(extraParams)) {
				if (v === null) {
					next.delete(k);
				} else {
					next.set(k, v);
				}
			}
		}
		startTransition(() => {
			setSearchParams(next, { replace: true });
		});
	};

	const handleMangaScopeChange = (
		mangaId: string,
		mangaTitle?: string | null,
	) => {
		const next = new URLSearchParams(searchParams);
		if (!mangaId || mangaId === "all") {
			next.delete("manga_id");
			next.delete("manga_title");
		} else {
			next.set("manga_id", mangaId);
			if (mangaTitle) {
				next.set("manga_title", mangaTitle);
			} else {
				next.delete("manga_title");
			}
		}
		startTransition(() => {
			setSearchParams(next, { replace: true });
		});
	};

	const guide = useSemanticGuide({
		activeTab,
		activeSub: searchParams.get("sub"),
		onNavigate: (tab, sub) => handleTabChange(tab, { sub: sub ?? null }),
	});

	if (isLoading) {
		return (
			<div
				className="p-4 sm:p-6 space-y-4"
				role="status"
				aria-label="Đang tải năng lực trích xuất đặc trưng"
			>
				<Skeleton className="h-10 w-64" />
				<Skeleton className="h-20 w-full" />
				<Skeleton className="h-64 w-full" />
			</div>
		);
	}

	if (isError || !data) {
		return (
			<div className="p-4 sm:p-6">
				<Card className="border-destructive/40">
					<CardHeader>
						<CardTitle className="flex items-center gap-2 text-destructive">
							<AlertCircle className="h-5 w-5" aria-hidden="true" />
							<span>Phòng đặc trưng chưa khả dụng</span>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-4">
						<p className="text-sm text-muted-foreground">
							Module trích xuất đặc trưng ngữ nghĩa hiện đang tắt hoặc máy chủ
							chưa bật tính năng này. Bạn có thể bật trực tiếp bằng nút bên dưới
							mà không cần sửa tệp cấu hình.
						</p>
						{enableErr && (
							<p className="text-xs text-red-700 dark:text-red-300">
								{enableErr}
							</p>
						)}
						<div className="flex flex-wrap gap-2">
							<Button
								type="button"
								disabled={enabling}
								onClick={() => void handleEnableSemanticNow()}
							>
								<Sparkles className="mr-2 h-4 w-4" aria-hidden="true" />
								{enabling ? "Đang kích hoạt…" : "Bật Phòng đặc trưng ngay"}
							</Button>
							<Button
								type="button"
								variant="outline"
								onClick={() => void refetch()}
							>
								<RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
								Thử lại
							</Button>
							<Button type="button" variant="outline" asChild>
								<Link to="/">Về thư viện manga</Link>
							</Button>
						</div>
					</CardContent>
				</Card>
			</div>
		);
	}

	if (data.stages.length === 0) {
		return (
			<div className="p-4 sm:p-6">
				<Card>
					<CardContent className="py-10 text-center space-y-3">
						<Microscope
							className="mx-auto h-10 w-10 text-muted-foreground"
							aria-hidden="true"
						/>
						<p className="text-sm text-muted-foreground">
							Chưa có stage nào được đăng ký trong hệ thống.
						</p>
						<Button type="button" onClick={() => void refetch()}>
							Tải lại
						</Button>
					</CardContent>
				</Card>
			</div>
		);
	}

	return (
		<div className="p-1 sm:p-2 space-y-4 max-w-[1920px] w-full mx-auto">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					<Microscope
						className="h-6 w-6 text-brand-orange shrink-0"
						aria-hidden="true"
					/>
					<div>
						<h1 className="text-2xl font-bold tracking-tight">
							Phòng đặc trưng ngữ nghĩa
						</h1>
						<p className="text-sm text-foreground/80">
							Tinh tuyển trang, chọn trang đa chế độ và điều phối trích xuất đặc
							trưng theo stage.
						</p>
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						onClick={() => setAutoPipelineOpen(true)}
						className="gap-1.5"
					>
						<Play className="h-4 w-4" aria-hidden="true" />
						<span>Chạy trọn gói</span>
					</Button>
					<GuideToolbarButton
						hintsEnabled={guide.hintsEnabled}
						lastSavedStep={guide.lastSavedStep}
						onToggleHints={guide.toggleHints}
						onSetHintsEnabled={guide.setHintsEnabled}
						onStartFullTour={() => guide.startTour(0)}
						onStartTabTour={guide.startTabTour}
						onResumeTour={guide.resumeTour}
					/>
				</div>
			</div>

			<div data-guide-id="semantic-capability-bar">
				<CapabilityBar capabilities={data} />
			</div>

			<TabGuideBanner
				activeTab={activeTab}
				hintsEnabled={guide.hintsEnabled}
				collapsed={guide.bannerCollapsed}
				onToggleCollapse={() =>
					guide.setBannerCollapsed(!guide.bannerCollapsed)
				}
				onDisableHints={() => guide.setHintsEnabled(false)}
				onNavigateTab={(tab, sub) => handleTabChange(tab, { sub: sub ?? null })}
				onStartTabTour={guide.startTabTour}
			/>

			{workerQuery.data && !workerQuery.data.effective_running && (
				<Card className="border-amber-500/40 bg-amber-500/10">
					<CardContent className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
						<span>
							Worker nền (<code>arq:semantic</code>) chưa chạy — các phiên quét
							tinh tuyển và job trích xuất cần Worker hoạt động để xử lý.
						</span>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={startingWorker}
							onClick={() => void handleQuickStartWorker()}
						>
							<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							{startingWorker ? "Đang khởi động…" : "Khởi động Worker"}
						</Button>
					</CardContent>
				</Card>
			)}

			<Tabs
				value={activeTab}
				onValueChange={handleTabChange}
				className="flex-col gap-4"
			>
				<TabsList
					data-guide-id="semantic-tablist"
					className="flex h-auto min-h-11 w-full flex-wrap items-center justify-start gap-1.5 p-1.5 group-data-horizontal/tabs:h-auto"
				>
					<TabsTrigger
						value="curation"
						data-guide-id="semantic-tab-curation"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<Filter className="h-4 w-4" aria-hidden="true" />
						<span>1. Tinh tuyển</span>
					</TabsTrigger>
					<TabsTrigger
						value="select"
						data-guide-id="semantic-tab-select"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<CheckSquare className="h-4 w-4" aria-hidden="true" />
						<span>2. Chọn trang</span>
					</TabsTrigger>
					<TabsTrigger
						value="extract"
						data-guide-id="semantic-tab-extract"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<Sparkles className="h-4 w-4" aria-hidden="true" />
						<span>3. Trích xuất</span>
					</TabsTrigger>
					<TabsTrigger
						value="runs"
						data-guide-id="semantic-tab-runs"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<Activity className="h-4 w-4" aria-hidden="true" />
						<span>4. Tiến trình</span>
					</TabsTrigger>
					<TabsTrigger
						value="library"
						data-guide-id="semantic-tab-library"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<BookOpen className="h-4 w-4" aria-hidden="true" />
						<span>5. Thư viện đặc trưng</span>
					</TabsTrigger>
					<TabsTrigger
						value="review"
						data-guide-id="semantic-tab-review"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<ShieldCheck className="h-4 w-4" aria-hidden="true" />
						<span>6. Duyệt chất lượng</span>
					</TabsTrigger>
					<TabsTrigger
						value="exports"
						data-guide-id="semantic-tab-exports"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<Download className="h-4 w-4" aria-hidden="true" />
						<span>7. Xuất dữ liệu</span>
					</TabsTrigger>
					<TabsTrigger
						value="settings"
						data-guide-id="semantic-tab-settings"
						className="min-h-9 flex-none md:flex-1 px-3 py-1.5 gap-1.5"
					>
						<Settings2 className="h-4 w-4" aria-hidden="true" />
						<span>8. Cài đặt &amp; Vận hành</span>
					</TabsTrigger>
				</TabsList>

				<TabsContent value="curation" className="space-y-6">
					<CurationTab
						initialMangaId={urlMangaId}
						initialMangaTitle={urlMangaTitle}
						onMangaScopeChange={handleMangaScopeChange}
						onGoSelect={() => handleTabChange("select")}
						onOpenAutoPipeline={() => setAutoPipelineOpen(true)}
					/>

					<Card data-guide-id="semantic-stage-grid">
						<CardHeader className="pb-3">
							<CardTitle className="text-sm">
								Trạng thái các stage đã đăng ký ({data.stages.length})
							</CardTitle>
						</CardHeader>
						<CardContent>
							<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
								{data.stages.map((stage) => (
									<div
										key={stage.key}
										className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
									>
										<div className="min-w-0">
											<div className="font-mono text-xs font-semibold truncate">
												{stage.key}
											</div>
											<div className="text-xs text-muted-foreground truncate">
												{stage.title}
											</div>
										</div>
										<StageBadge status={stage.status} />
									</div>
								))}
							</div>
						</CardContent>
					</Card>
				</TabsContent>

				<TabsContent value="select">
					<SelectTab
						initialSetId={searchParams.get("set")}
						fromSource={searchParams.get("from")}
						initialMangaId={urlMangaId}
						initialMangaTitle={urlMangaTitle}
						onGoCuration={(mangaId, mangaTitle) => {
							handleMangaScopeChange(mangaId, mangaTitle);
							handleTabChange("curation");
						}}
						onProceedExtract={(spec) => {
							setBasketSpec(spec);
							handleTabChange("extract");
						}}
					/>
				</TabsContent>

				<TabsContent value="extract">
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<ExtractTab
							capabilities={data}
							initialSetId={searchParams.get("set")}
							basketSpec={basketSpec}
							onGoSelect={() => handleTabChange("select")}
							onJobStarted={(jobId) => handleTabChange("runs", { job: jobId })}
						/>
					</Suspense>
				</TabsContent>

				<TabsContent value="runs">
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<RunsTab
							selectedJobId={searchParams.get("job")}
							onSelectJob={(jobId) =>
								handleTabChange("runs", { job: jobId, sub: "jobs" })
							}
							onGoSelect={() => handleTabChange("select")}
							selectedPipelineId={urlPipelineId}
							initialView={
								urlSub === "pipelines" || urlPipelineId ? "pipelines" : "jobs"
							}
							onSelectPipeline={(pid) =>
								handleTabChange("runs", {
									pipeline: pid,
									sub: "pipelines",
									job: null,
								})
							}
							onOpenAutoPipeline={() => setAutoPipelineOpen(true)}
							onNavigateTab={handleTabChange}
						/>
					</Suspense>
				</TabsContent>

				<TabsContent value="library">
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<LibraryTab
							selectedPageUid={searchParams.get("page")}
							onSelectPage={(pageUid) =>
								handleTabChange("library", { page: pageUid })
							}
							onGoExtract={() => handleTabChange("extract")}
						/>
					</Suspense>
				</TabsContent>

				<TabsContent value="review" className="space-y-4">
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<ReviewTab
							subTab={searchParams.get("sub")}
							onSubTabChange={(sub) => handleTabChange("review", { sub })}
							initialMangaId={urlMangaId}
							initialMangaTitle={urlMangaTitle}
						/>
					</Suspense>
				</TabsContent>

				<TabsContent value="exports">
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<ExportsTab />
					</Suspense>
				</TabsContent>

				<TabsContent value="settings">
					<Suspense fallback={<Skeleton className="h-64 w-full" />}>
						<SettingsTab
							subTab={searchParams.get("sub")}
							onSubTabChange={(sub) => handleTabChange("settings", { sub })}
							onGoExtract={(missingPageUids) => {
								if (missingPageUids && missingPageUids.length > 0) {
									setBasketSpec({
										version: 1,
										includes: [{ type: "page_uids", ids: missingPageUids }],
									});
								}
								handleTabChange("extract");
							}}
						/>
					</Suspense>
				</TabsContent>
			</Tabs>

			<AutoPipelineDialog
				open={autoPipelineOpen}
				onOpenChange={setAutoPipelineOpen}
				capabilities={data}
				initialMangaId={urlMangaId}
				initialMangaTitle={urlMangaTitle}
				onStarted={(pipelineId) =>
					handleTabChange("runs", {
						pipeline: pipelineId,
						sub: "pipelines",
						job: null,
					})
				}
				onOpenSettings={() => {
					setAutoPipelineOpen(false);
					handleTabChange("settings", { sub: "config" });
				}}
			/>

			<SemanticGuideTour
				open={guide.tourOpen}
				stepIndex={guide.tourStepIndex}
				dimBackdrop={guide.dimBackdrop}
				onToggleDimBackdrop={() => guide.setDimBackdrop(!guide.dimBackdrop)}
				onNext={guide.nextStep}
				onPrev={guide.prevStep}
				onGoToStep={guide.goToStep}
				onNavigateTab={(tab, sub) => handleTabChange(tab, { sub: sub ?? null })}
				onClose={guide.closeTour}
			/>
		</div>
	);
};

export const SemanticLabPage: React.FC = () => (
	<QueryClientProvider client={semanticQueryClient}>
		<SemanticLabShell />
	</QueryClientProvider>
);

export default SemanticLabPage;
