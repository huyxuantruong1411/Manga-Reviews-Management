import type React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
	AXIS_PRESETS,
	CHART_METRIC_META,
	type ChartMetricKey,
	type DynamicAxisKey,
} from "@/lib/dynamicChartEngine";

export interface BinningConfigBarProps {
	axis: DynamicAxisKey;
	allowedAxes: DynamicAxisKey[];
	onAxisChange: (axis: DynamicAxisKey) => void;
	cutpointsText: string;
	onCutpointsChange: (val: string) => void;
	barMetric: ChartMetricKey;
	onBarMetricChange: (metric: ChartMetricKey) => void;
	lineMetric: ChartMetricKey | "none";
	onLineMetricChange: (metric: ChartMetricKey | "none") => void;
	allowedMetrics?: ChartMetricKey[];
	separateOneshot?: boolean;
	onSeparateOneshotChange?: (val: boolean) => void;
	includeMissing?: boolean;
	onIncludeMissingChange?: (val: boolean) => void;
	idPrefix: string;
}

const ALL_METRICS = Object.keys(CHART_METRIC_META) as ChartMetricKey[];

export const BinningConfigBar: React.FC<BinningConfigBarProps> = ({
	axis,
	allowedAxes,
	onAxisChange,
	cutpointsText,
	onCutpointsChange,
	barMetric,
	onBarMetricChange,
	lineMetric,
	onLineMetricChange,
	allowedMetrics = ALL_METRICS,
	separateOneshot,
	onSeparateOneshotChange,
	includeMissing,
	onIncludeMissingChange,
	idPrefix,
}) => {
	const axisMeta = AXIS_PRESETS[axis];
	const isNumeric = axisMeta.kind === "numeric";

	return (
		<div className="flex w-full flex-col gap-3">
			<div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
				<div className="space-y-1">
					<Label
						htmlFor={`${idPrefix}-axis`}
						className="text-xs text-muted-foreground"
					>
						Trục X (Nhóm phân chia)
					</Label>
					<Select
						value={axis}
						onValueChange={(v) => {
							const next = v as DynamicAxisKey;
							onAxisChange(next);
							const nextMeta = AXIS_PRESETS[next];
							if (nextMeta.defaultCutpoints) {
								onCutpointsChange(nextMeta.defaultCutpoints);
							}
						}}
					>
						<SelectTrigger
							id={`${idPrefix}-axis`}
							aria-label="Trục X"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{allowedAxes.map((key) => (
								<SelectItem key={key} value={key}>
									{AXIS_PRESETS[key].label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

				{isNumeric && (
					<div className="space-y-1">
						<Label
							htmlFor={`${idPrefix}-cutpoints`}
							className="text-xs text-muted-foreground"
						>
							Mốc chia trục X (phẩy)
						</Label>
						<Input
							id={`${idPrefix}-cutpoints`}
							type="text"
							value={cutpointsText}
							onChange={(e) => onCutpointsChange(e.target.value)}
							placeholder={axisMeta.defaultCutpoints ?? "15, 50, 150"}
							aria-label="Mốc chia trục X"
							className="h-8 text-xs tabular-nums"
						/>
					</div>
				)}

				<div className="space-y-1">
					<Label
						htmlFor={`${idPrefix}-bar-metric`}
						className="text-xs text-muted-foreground"
					>
						Cột (Trục Y trái)
					</Label>
					<Select
						value={barMetric}
						onValueChange={(v) => onBarMetricChange(v as ChartMetricKey)}
					>
						<SelectTrigger
							id={`${idPrefix}-bar-metric`}
							aria-label="Cột trục Y trái"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{allowedMetrics.map((m) => (
								<SelectItem key={m} value={m}>
									{CHART_METRIC_META[m].label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>

				<div className="space-y-1">
					<Label
						htmlFor={`${idPrefix}-line-metric`}
						className="text-xs text-muted-foreground"
					>
						Đường (Trục Y phải)
					</Label>
					<Select
						value={lineMetric}
						onValueChange={(v) =>
							onLineMetricChange(v as ChartMetricKey | "none")
						}
					>
						<SelectTrigger
							id={`${idPrefix}-line-metric`}
							aria-label="Đường trục Y phải"
							className="h-8 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="none">Ẩn đường</SelectItem>
							{allowedMetrics.map((m) => (
								<SelectItem key={m} value={m}>
									{CHART_METRIC_META[m].label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			</div>

			<div className="flex flex-wrap items-center gap-3">
				{isNumeric && axisMeta.presets && (
					<div className="flex flex-wrap items-center gap-1">
						<span className="text-xs text-muted-foreground">Mẫu mốc:</span>
						{axisMeta.presets.map((p) => (
							<Button
								key={p.label}
								type="button"
								variant={cutpointsText === p.cutpoints ? "secondary" : "ghost"}
								size="sm"
								onClick={() => onCutpointsChange(p.cutpoints)}
								className="h-7 px-2 text-xs tabular-nums"
							>
								{p.label} ({p.cutpoints})
							</Button>
						))}
					</div>
				)}

				<div className="flex flex-wrap items-center gap-4 md:ml-auto">
					{axis === "declared_chapters" &&
						typeof separateOneshot === "boolean" &&
						onSeparateOneshotChange && (
							<div className="flex items-center gap-2">
								<Switch
									id={`${idPrefix}-sep-oneshot`}
									checked={separateOneshot}
									onCheckedChange={onSeparateOneshotChange}
								/>
								<Label htmlFor={`${idPrefix}-sep-oneshot`} className="text-xs">
									Tách riêng Oneshot
								</Label>
							</div>
						)}
					{typeof includeMissing === "boolean" && onIncludeMissingChange && (
						<div className="flex items-center gap-2">
							<Switch
								id={`${idPrefix}-inc-missing`}
								checked={includeMissing}
								onCheckedChange={onIncludeMissingChange}
							/>
							<Label htmlFor={`${idPrefix}-inc-missing`} className="text-xs">
								Hiện nhóm thiếu dữ liệu
							</Label>
						</div>
					)}
				</div>
			</div>
		</div>
	);
};
