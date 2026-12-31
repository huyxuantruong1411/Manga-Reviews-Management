import { BarChart3, Download, Maximize2, Search, Table2 } from "lucide-react";
import type React from "react";
import { useCallback, useMemo, useState } from "react";
import { AnimatedViewSwitcher } from "@/components/motion/MotionPrimitives";
import {
	ChartCard,
	type ChartCardProps,
} from "@/components/patterns/ChartCard";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "@/components/ui/table";
import { exportRowsToCsv } from "@/lib/arrowLoader";

export interface ChartTableColumn<T> {
	key: string;
	header: string;
	align?: "left" | "right";
	render: (row: T) => React.ReactNode;
	csvValue?: (row: T) => string | number | boolean | null | undefined;
}

export interface ChartTableToggleProps<T>
	extends Omit<ChartCardProps, "children" | "actions"> {
	rows: T[];
	columns: ChartTableColumn<T>[];
	rowKey: (row: T) => string;
	extraActions?: React.ReactNode;
	toolbarExtra?: React.ReactNode;
	exportFilename?: string;
	allowFullscreen?: boolean;
	chart: React.ReactNode;
	maxTableRows?: number;
}

function derivePrimitiveCsvValue<T>(
	col: ChartTableColumn<T>,
	row: T,
): string | number | boolean | null | undefined {
	if (col.csvValue) return col.csvValue(row);
	const rendered = col.render(row);
	if (
		rendered === null ||
		rendered === undefined ||
		typeof rendered === "string" ||
		typeof rendered === "number" ||
		typeof rendered === "boolean"
	) {
		return rendered;
	}
	return "";
}

export function ChartTableToggle<T>({
	rows,
	columns,
	rowKey,
	extraActions,
	toolbarExtra,
	exportFilename,
	allowFullscreen = true,
	chart,
	maxTableRows = 100,
	...cardProps
}: ChartTableToggleProps<T>) {
	const [mode, setMode] = useState<"chart" | "table">("chart");
	const [fullscreenOpen, setFullscreenOpen] = useState(false);
	const [tableSearch, setTableSearch] = useState("");

	const filteredRows = useMemo(() => {
		const q = tableSearch.trim().toLowerCase();
		if (!q) return rows;
		return rows.filter((row) =>
			columns.some((col) => {
				const raw = derivePrimitiveCsvValue(col, row);
				return raw !== null && raw !== undefined
					? String(raw).toLowerCase().includes(q)
					: false;
			}),
		);
	}, [rows, columns, tableSearch]);

	const displayRows = filteredRows.slice(0, maxTableRows);

	const handleExportCsv = useCallback(() => {
		if (!exportFilename) return;
		exportRowsToCsv(
			exportFilename,
			columns.map((col) => ({
				header: col.header,
				value: (row: T) => derivePrimitiveCsvValue(col, row),
			})),
			filteredRows,
		);
	}, [exportFilename, columns, filteredRows]);

	const renderTable = (heightClass = "max-h-[420px]") => (
		<div className="space-y-2.5">
			{rows.length > 5 && (
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="relative w-full max-w-xs">
						<Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
						<Input
							type="search"
							value={tableSearch}
							onChange={(e) => setTableSearch(e.target.value)}
							placeholder="Tìm trong bảng..."
							aria-label="Tìm trong bảng"
							className="h-8 pl-8 text-xs"
						/>
					</div>
					<span className="text-xs text-muted-foreground tabular-nums">
						Hiển thị {displayRows.length} / {filteredRows.length} dòng
					</span>
				</div>
			)}

			<div
				className={`${heightClass} overflow-auto rounded-lg border border-border`}
			>
				<Table>
					<TableHeader>
						<TableRow>
							{columns.map((col) => (
								<TableHead
									key={col.key}
									className={col.align === "right" ? "text-right" : undefined}
								>
									{col.header}
								</TableHead>
							))}
						</TableRow>
					</TableHeader>
					<TableBody>
						{displayRows.length === 0 ? (
							<TableRow>
								<TableCell
									colSpan={columns.length}
									className="py-6 text-center text-xs text-muted-foreground"
								>
									Không có dòng nào khớp với từ khóa tìm kiếm.
								</TableCell>
							</TableRow>
						) : (
							displayRows.map((row) => (
								<TableRow key={rowKey(row)}>
									{columns.map((col) => (
										<TableCell
											key={col.key}
											className={
												col.align === "right"
													? "text-right tabular-nums"
													: undefined
											}
										>
											{col.render(row)}
										</TableCell>
									))}
								</TableRow>
							))
						)}
					</TableBody>
				</Table>
				{filteredRows.length > maxTableRows && (
					<p className="border-t border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
						Đang hiển thị {maxTableRows}/{filteredRows.length} dòng đầu tiên.
					</p>
				)}
			</div>
		</div>
	);

	return (
		<>
			<ChartCard
				{...cardProps}
				actions={
					<div className="flex flex-wrap items-center gap-1.5">
						{extraActions}
						{exportFilename && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={rows.length === 0}
								onClick={handleExportCsv}
								aria-label={`Xuất CSV ${cardProps.title}`}
								className="h-8 text-xs"
							>
								<Download className="size-3.5" />
								<span className="hidden sm:inline">CSV</span>
							</Button>
						)}
						{allowFullscreen && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={rows.length === 0 && mode === "chart"}
								onClick={() => setFullscreenOpen(true)}
								aria-label="Phóng to biểu đồ"
								className="h-8 px-2 text-xs"
							>
								<Maximize2 className="size-3.5" />
							</Button>
						)}
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() =>
								setMode((m) => (m === "chart" ? "table" : "chart"))
							}
							aria-pressed={mode === "table"}
							className="h-8 text-xs"
						>
							{mode === "chart" ? (
								<>
									<Table2 className="size-3.5" />
									<span>Bảng</span>
								</>
							) : (
								<>
									<BarChart3 className="size-3.5" />
									<span>Biểu đồ</span>
								</>
							)}
						</Button>
					</div>
				}
			>
				{toolbarExtra && (
					<div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-border/60 bg-muted/20 px-3 py-2">
						{toolbarExtra}
					</div>
				)}
				<AnimatedViewSwitcher viewKey={mode}>
					{mode === "chart" ? chart : renderTable()}
				</AnimatedViewSwitcher>
			</ChartCard>

			{allowFullscreen && (
				<Dialog open={fullscreenOpen} onOpenChange={setFullscreenOpen}>
					<DialogContent className="sm:max-w-6xl">
						<DialogHeader>
							<DialogTitle>{cardProps.title}</DialogTitle>
							{cardProps.description && (
								<DialogDescription>{cardProps.description}</DialogDescription>
							)}
						</DialogHeader>
						<div className="flex flex-wrap items-center justify-end gap-2">
							{exportFilename && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={rows.length === 0}
									onClick={handleExportCsv}
									className="h-8 text-xs"
								>
									<Download className="size-3.5" />
									<span>Xuất CSV</span>
								</Button>
							)}
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() =>
									setMode((m) => (m === "chart" ? "table" : "chart"))
								}
								className="h-8 text-xs"
							>
								{mode === "chart" ? (
									<>
										<Table2 className="size-3.5" />
										<span>Xem bảng</span>
									</>
								) : (
									<>
										<BarChart3 className="size-3.5" />
										<span>Xem biểu đồ</span>
									</>
								)}
							</Button>
						</div>
						<div className="min-h-[460px] pt-2">
							<AnimatedViewSwitcher viewKey={mode}>
								{mode === "chart" ? chart : renderTable("max-h-[65dvh]")}
							</AnimatedViewSwitcher>
						</div>
					</DialogContent>
				</Dialog>
			)}
		</>
	);
}
