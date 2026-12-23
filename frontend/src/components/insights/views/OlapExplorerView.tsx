import type { Table, View } from "@perspective-dev/client";
import { PerspectiveViewer } from "@perspective-dev/react";
import type { ViewerConfigUpdate } from "@perspective-dev/viewer";
import {
	AlertTriangle,
	BarChart2,
	BookOpen,
	Database,
	Download,
	Info,
	RefreshCw,
	RotateCcw,
	Save,
	ShieldCheck,
	Table2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	type DatasetManifestEntry,
	fetchDatasetArrowBuffer,
	type ReleaseManifest,
} from "@/api/analyticsLab";
import { ReliabilityDistributionBar } from "@/components/insights/shared/ReliabilityDistributionBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
	OLAP_INSIGHT_PRESETS,
	type OlapInsightPreset,
} from "@/config/olapPresets";
import { useTheme } from "@/hooks/useTheme";
import { loadArrowTable, safeDeleteTable } from "@/lib/perspective";

const SAVED_CONFIG_PREFIX = "insights:explorer-config:";

function readSavedConfig(presetId: string): ViewerConfigUpdate | null {
	try {
		const raw = localStorage.getItem(`${SAVED_CONFIG_PREFIX}${presetId}`);
		return raw ? (JSON.parse(raw) as ViewerConfigUpdate) : null;
	} catch {
		return null;
	}
}

function buildEffectiveConfig(
	preset: OlapInsightPreset,
	focusCol: string | null,
	focusVal: string | null,
	saved: ViewerConfigUpdate | null,
): ViewerConfigUpdate {
	const base = saved ? { ...saved } : { ...preset.defaultConfig };
	if (focusCol && focusVal && preset.focusColumns.includes(focusCol)) {
		const existing = Array.isArray(base.filter) ? [...base.filter] : [];
		existing.push([focusCol, "==", focusVal]);
		base.filter = existing;
	}
	return base;
}

interface PerspectiveViewportProps {
	releaseId: string;
	preset: OlapInsightPreset;
	enabled: boolean;
	perspectiveTheme: "Pro Dark" | "Pro Light";
	focusCol: string | null;
	focusVal: string | null;
}

const PerspectiveViewport: React.FC<PerspectiveViewportProps> = ({
	releaseId,
	preset,
	enabled,
	perspectiveTheme,
	focusCol,
	focusVal,
}) => {
	const [table, setTable] = useState<Table | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [viewMode, setViewMode] = useState<"preset" | "grid">("preset");
	const [baseConfig, setBaseConfig] = useState<ViewerConfigUpdate>(() =>
		buildEffectiveConfig(
			preset,
			focusCol,
			focusVal,
			readSavedConfig(preset.id),
		),
	);
	const [rowCount, setRowCount] = useState<number | null>(null);
	const activeTableRef = useRef<Table | null>(null);
	const requestSeqRef = useRef(0);

	useEffect(() => {
		setViewMode("preset");
		setBaseConfig(
			buildEffectiveConfig(
				preset,
				focusCol,
				focusVal,
				readSavedConfig(preset.id),
			),
		);
	}, [preset, focusCol, focusVal]);

	const loadDataset = useCallback(async () => {
		const reqId = ++requestSeqRef.current;

		await safeDeleteTable(activeTableRef.current);
		activeTableRef.current = null;
		setTable(null);
		setRowCount(null);

		if (!enabled) {
			setError(null);
			setLoading(false);
			return;
		}

		setLoading(true);
		setError(null);
		try {
			const buffer = await fetchDatasetArrowBuffer(
				releaseId,
				preset.datasetName,
			);
			if (requestSeqRef.current !== reqId) return;

			const tbl = await loadArrowTable(
				buffer,
				`${releaseId}:${preset.datasetName}`,
			);
			if (requestSeqRef.current !== reqId) {
				await safeDeleteTable(tbl);
				return;
			}

			const size = await tbl.size();
			if (requestSeqRef.current !== reqId) {
				await safeDeleteTable(tbl);
				return;
			}

			activeTableRef.current = tbl;
			setTable(tbl);
			setRowCount(size);
		} catch (err) {
			if (requestSeqRef.current === reqId) {
				const msg =
					err instanceof Error ? err.message : "Failed to load Arrow dataset.";
				setError(msg);
				setTable(null);
				setRowCount(null);
			}
		} finally {
			if (requestSeqRef.current === reqId) {
				setLoading(false);
			}
		}
	}, [releaseId, preset.datasetName, enabled]);

	useEffect(() => {
		void loadDataset();
		return () => {
			requestSeqRef.current += 1;
			const toDelete = activeTableRef.current;
			activeTableRef.current = null;
			setTable(null);
			void safeDeleteTable(toDelete);
		};
	}, [loadDataset]);

	const viewerConfig = useMemo<ViewerConfigUpdate>(
		() => ({
			...baseConfig,
			theme: perspectiveTheme,
		}),
		[baseConfig, perspectiveTheme],
	);

	const handleResetPreset = useCallback(() => {
		try {
			localStorage.removeItem(`${SAVED_CONFIG_PREFIX}${preset.id}`);
		} catch {
			// Ignore storage quota errors
		}
		setViewMode("preset");
		setBaseConfig({ ...preset.defaultConfig });
		toast.success("Đã khôi phục preset mặc định");
	}, [preset]);

	const handleSaveConfig = useCallback(() => {
		try {
			localStorage.setItem(
				`${SAVED_CONFIG_PREFIX}${preset.id}`,
				JSON.stringify(baseConfig),
			);
			toast.success("Đã lưu cấu hình preset cục bộ");
		} catch {
			toast.error("Không thể lưu cấu hình vào localStorage");
		}
	}, [preset.id, baseConfig]);

	const handleExportCsv = useCallback(async () => {
		const tbl = activeTableRef.current;
		if (!tbl) return;
		let view: View | null = null;
		try {
			view = await tbl.view();
			const csv = await view.to_csv();
			const blob = new Blob([`\uFEFF${csv}`], {
				type: "text/csv;charset=utf-8;",
			});
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = `${preset.datasetName}-${releaseId}.csv`;
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
			toast.success(`Đã xuất CSV cho ${preset.datasetName}`);
		} catch {
			toast.error("Không thể xuất CSV từ bảng Perspective");
		} finally {
			if (view) {
				try {
					await view.delete();
				} catch {
					// Ignore view cleanup error
				}
			}
		}
	}, [preset.datasetName, releaseId]);

	const handleToggleGrid = useCallback(() => {
		if (viewMode === "preset") {
			setViewMode("grid");
			setBaseConfig({ ...preset.gridFallbackConfig });
		} else {
			setViewMode("preset");
			setBaseConfig({ ...preset.defaultConfig });
		}
	}, [viewMode, preset]);

	return (
		<Card className="gap-0 overflow-hidden border-border bg-card py-0">
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
				<div className="flex items-center gap-2.5 text-xs">
					<span className="font-mono font-semibold text-foreground">
						{preset.datasetName}.arrow
					</span>
					{rowCount !== null && (
						<Badge variant="outline" className="text-xs">
							{rowCount} rows in WASM
						</Badge>
					)}
					{focusCol && focusVal && preset.focusColumns.includes(focusCol) && (
						<Badge variant="secondary" className="text-xs">
							Lọc: {focusCol} = {focusVal}
						</Badge>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handleToggleGrid}
					>
						{viewMode === "preset" ? <Table2 /> : <BarChart2 />}
						{viewMode === "preset"
							? "Inspect Table Grid"
							: "Restore Chart Preset"}
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={!table}
						onClick={() => void handleExportCsv()}
					>
						<Download />
						Xuất CSV
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handleSaveConfig}
					>
						<Save />
						Lưu cấu hình
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handleResetPreset}
					>
						<RotateCcw />
						Reset Preset
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void loadDataset()}
					>
						<RefreshCw />
						Reload
					</Button>
				</div>
			</div>

			<div className="relative h-[calc(100vh-360px)] min-h-[520px] w-full">
				{!enabled ? (
					<div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
						<p className="font-semibold text-foreground">
							Dataset disabled in current release contract
						</p>
						<p>
							Check <code>analytics/schema_contract.yml</code> for{" "}
							<code>{preset.datasetName}</code>.
						</p>
					</div>
				) : loading ? (
					<div className="flex h-full min-h-[360px] flex-col justify-center gap-3 p-6">
						<Skeleton className="h-8 w-56" />
						<Skeleton className="h-[360px] w-full rounded-xl" />
						<p className="text-center text-xs text-muted-foreground">
							Đang nạp {preset.datasetName} Arrow IPC stream vào Perspective
							WASM…
						</p>
					</div>
				) : error ? (
					<div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-6 text-center">
						<p className="font-semibold text-destructive-foreground">
							Không thể tải dữ liệu Perspective
						</p>
						<p className="max-w-lg text-xs text-muted-foreground">{error}</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void loadDataset()}
						>
							<RefreshCw />
							Thử lại
						</Button>
					</div>
				) : rowCount === 0 ? (
					<div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
						<p className="font-semibold text-foreground">Empty mart (0 rows)</p>
						<p>
							No rows qualified for <code>{preset.datasetName}</code> in release{" "}
							<code>{releaseId}</code>.
						</p>
					</div>
				) : table ? (
					<div className="absolute inset-0">
						<PerspectiveViewer
							client={table}
							config={viewerConfig}
							className="block h-full w-full"
						/>
					</div>
				) : null}
			</div>
		</Card>
	);
};

export interface OlapExplorerViewProps {
	manifest: ReleaseManifest;
	activePresetId: string | null;
	focusCol: string | null;
	focusVal: string | null;
	onSelectPreset: (presetId: string) => void;
}

export const OlapExplorerView: React.FC<OlapExplorerViewProps> = ({
	manifest,
	activePresetId,
	focusCol,
	focusVal,
	onSelectPreset,
}) => {
	const { theme } = useTheme();
	const perspectiveTheme = theme === "dark" ? "Pro Dark" : "Pro Light";
	const [contractModalOpen, setContractModalOpen] = useState(false);

	const activePreset = useMemo(
		() =>
			OLAP_INSIGHT_PRESETS.find((p) => p.id === activePresetId) ??
			OLAP_INSIGHT_PRESETS[0],
		[activePresetId],
	);

	const activeDatasetMeta: DatasetManifestEntry | undefined =
		manifest.datasets?.[activePreset.datasetName];
	const datasetEnabled = Boolean(activeDatasetMeta?.enabled);

	return (
		<div className="space-y-4">
			<Card className="border-border bg-card">
				<CardHeader className="pb-2">
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="flex items-start gap-3">
							<div className="mt-0.5 rounded-lg bg-primary/15 p-2 text-primary">
								<Database className="size-4" />
							</div>
							<div>
								<CardTitle className="text-base font-bold text-foreground">
									OLAP Explorer — Perspective WASM
								</CardTitle>
								<CardDescription className="text-xs text-muted-foreground">
									Khám phá tự do trên các Gold Arrow marts (chỉ nạp WASM khi mở
									tab này).
								</CardDescription>
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<Badge variant="outline">Release: {manifest.release_id}</Badge>
							<Badge variant="outline">
								Snapshot: {manifest.snapshot_date}
							</Badge>
						</div>
					</div>
				</CardHeader>
				<CardContent>
					<div className="flex items-center gap-2 rounded-lg border border-success-border bg-success-subtle px-3 py-2 text-xs text-success-foreground">
						<ShieldCheck className="size-4 shrink-0" />
						<span>
							Privacy Guard: Trình duyệt chỉ nạp các aggregate Arrow marts đã
							curated. Văn bản review gốc và hội thoại OCR không được xuất mặc
							định.
						</span>
					</div>
				</CardContent>
			</Card>

			<nav
				aria-label="Medallion Insight Marts"
				className="flex gap-1.5 overflow-x-auto pb-1"
			>
				{OLAP_INSIGHT_PRESETS.map((preset) => {
					const isSelected = preset.id === activePreset.id;
					return (
						<Button
							key={preset.id}
							type="button"
							size="sm"
							variant={isSelected ? "default" : "outline"}
							onClick={() => onSelectPreset(preset.id)}
							className="shrink-0"
						>
							{preset.tabLabel}
						</Button>
					);
				})}
			</nav>

			<Card className="border-border bg-card">
				<CardContent className="flex flex-wrap items-start justify-between gap-4 py-4">
					<div className="min-w-0 flex-1 space-y-2">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="font-heading text-base font-bold text-foreground">
								{activePreset.title}
							</h2>
							<Badge variant="outline">
								n = {activeDatasetMeta?.rows ?? 0} rows
							</Badge>
						</div>
						<p className="text-sm text-foreground">{activePreset.question}</p>
						<p className="flex items-start gap-1.5 text-xs text-warning-foreground">
							<AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
							<span>{activePreset.caveats}</span>
						</p>
						<ReliabilityDistributionBar
							counts={activeDatasetMeta?.reliability_counts}
						/>
					</div>

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => setContractModalOpen(true)}
					>
						<Info />
						Metric Contract
					</Button>
				</CardContent>
			</Card>

			<PerspectiveViewport
				releaseId={manifest.release_id}
				preset={activePreset}
				enabled={datasetEnabled}
				perspectiveTheme={perspectiveTheme}
				focusCol={focusCol}
				focusVal={focusVal}
			/>

			<Dialog open={contractModalOpen} onOpenChange={setContractModalOpen}>
				<DialogContent className="max-w-xl border-border bg-card text-foreground">
					<DialogHeader>
						<DialogTitle className="flex items-center gap-2">
							<BookOpen className="size-4" />
							Metric Contract: {activePreset.datasetName}
						</DialogTitle>
						<DialogDescription>
							Curated Gold Mart metadata, grain, and cryptographic digest.
						</DialogDescription>
					</DialogHeader>
					<dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-[130px_1fr]">
						<dt className="font-semibold text-muted-foreground">Row Grain</dt>
						<dd>{activeDatasetMeta?.grain ?? "Curated Gold Mart"}</dd>

						<dt className="font-semibold text-muted-foreground">Denominator</dt>
						<dd>{activePreset.denominatorDesc}</dd>

						<dt className="font-semibold text-muted-foreground">
							Formula / Rules
						</dt>
						<dd>{activePreset.formulaNotes}</dd>

						<dt className="font-semibold text-muted-foreground">Caveats</dt>
						<dd>{activePreset.caveats}</dd>

						<dt className="font-semibold text-muted-foreground">Rows / Size</dt>
						<dd>
							{activeDatasetMeta?.rows ?? "—"} rows ·{" "}
							{activeDatasetMeta?.bytes
								? `${(activeDatasetMeta.bytes / 1024).toFixed(1)} KB`
								: "—"}{" "}
							(Arrow IPC stream)
						</dd>

						<dt className="font-semibold text-muted-foreground">SHA-256</dt>
						<dd className="break-all font-mono text-xs">
							{activeDatasetMeta?.sha256 ?? "—"}
						</dd>
					</dl>
				</DialogContent>
			</Dialog>
		</div>
	);
};

export default OlapExplorerView;
