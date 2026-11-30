import { Eye, FlaskConical, Loader2, Save } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Drawer,
	DrawerContent,
	DrawerDescription,
	DrawerHeader,
	DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import type {
	CalibrationReportData,
	CurationThresholdsConfig,
	WhatIfReport,
} from "@/types/semantic";
import { CalibrationReport } from "./CalibrationReport";

interface ThresholdsDrawerProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	selectedMangaId?: string | null;
	onSaved?: () => void;
}

export const ThresholdsDrawer: React.FC<ThresholdsDrawerProps> = ({
	open,
	onOpenChange,
	selectedMangaId,
	onSaved,
}) => {
	const [loading, setLoading] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [statusMsg, setStatusMsg] = useState<string | null>(null);
	const [configHash, setConfigHash] = useState("");
	const [curationVersion, setCurationVersion] = useState("");
	const [draft, setDraft] = useState<CurationThresholdsConfig | null>(null);

	const [whatIfLoading, setWhatIfLoading] = useState(false);
	const [whatIfReport, setWhatIfReport] = useState<WhatIfReport | null>(null);
	const [saving, setSaving] = useState(false);

	const [calibrating, setCalibrating] = useState(false);
	const [calibrationReport, setCalibrationReport] =
		useState<CalibrationReportData | null>(null);

	useEffect(() => {
		if (!open) return;
		let cancelled = false;
		setLoading(true);
		setErrorMsg(null);
		setStatusMsg(null);
		semanticApi
			.getThresholds()
			.then((res) => {
				if (cancelled) return;
				setDraft(structuredClone(res.thresholds));
				setConfigHash(res.config_hash);
				setCurationVersion(res.curation_version);
			})
			.catch((err) => {
				if (cancelled) return;
				setErrorMsg(
					err instanceof Error
						? err.message
						: "Không thể tải cấu hình ngưỡng curation.",
				);
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [open]);

	const validateDraft = (cfg: CurationThresholdsConfig): string | null => {
		if (
			cfg.image.hard_min_short_side < 64 ||
			cfg.image.hard_min_short_side > 2048
		) {
			return "Cạnh ngắn tối thiểu phải nằm trong khoảng 64..2048 px.";
		}
		if (cfg.blank.lum_std_max < 0.5 || cfg.blank.lum_std_max > 60) {
			return "Độ lệch sáng trang trắng phải nằm trong khoảng 0.5..60.";
		}
		if (
			cfg.dedup.credit_min_chapters < 2 ||
			cfg.dedup.credit_min_chapters > 50
		) {
			return "Số chương tối thiểu để phát hiện credit phải nằm trong 2..50.";
		}
		if (cfg.fusion.j_lo >= cfg.fusion.j_hi) {
			return "Ngưỡng dưới j_lo phải nhỏ hơn ngưỡng trên j_hi.";
		}
		return null;
	};

	const handleWhatIf = async () => {
		if (!draft) return;
		const validationError = validateDraft(draft);
		if (validationError) {
			setErrorMsg(validationError);
			return;
		}
		setWhatIfLoading(true);
		setErrorMsg(null);
		try {
			const res = await semanticApi.startCurationScan({
				manga_ids: selectedMangaId ? [selectedMangaId] : undefined,
				what_if: true,
				thresholds: draft,
			});
			if ("total_evaluated" in res) {
				setWhatIfReport(res);
			}
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : "Không thể chạy mô phỏng what-if.",
			);
		} finally {
			setWhatIfLoading(false);
		}
	};

	const handleSave = async (cfgToSave?: CurationThresholdsConfig) => {
		const target = cfgToSave ?? draft;
		if (!target) return;
		const validationError = validateDraft(target);
		if (validationError) {
			setErrorMsg(validationError);
			return;
		}
		setSaving(true);
		setErrorMsg(null);
		setStatusMsg(null);
		try {
			const res = await semanticApi.updateThresholds(target);
			setDraft(structuredClone(res.thresholds));
			setConfigHash(res.config_hash);
			setCurationVersion(res.curation_version);
			setStatusMsg(
				`Đã lưu cấu hình cục bộ (đánh dấu cũ ${res.stale_marked ?? 0} trang).`,
			);
			onSaved?.();
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : "Không thể lưu cấu hình ngưỡng.",
			);
		} finally {
			setSaving(false);
		}
	};

	const handleStartCalibration = async () => {
		setCalibrating(true);
		setErrorMsg(null);
		setStatusMsg(null);
		try {
			const started = await semanticApi.startCalibration({
				manga_ids: selectedMangaId ? [selectedMangaId] : undefined,
				sample_n: 200,
			});
			for (let i = 0; i < 30; i++) {
				const reportRes = await semanticApi.getCalibrationReport(
					started.run_id,
				);
				if (reportRes.report) {
					setCalibrationReport(reportRes.report);
					setCalibrating(false);
					return;
				}
				if (reportRes.state === "failed" || reportRes.state === "completed") {
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 1000));
			}
			setStatusMsg("Đã hoàn tất phiên hiệu chuẩn.");
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : "Không thể chạy hiệu chuẩn.",
			);
		} finally {
			setCalibrating(false);
		}
	};

	return (
		<Drawer open={open} onOpenChange={onOpenChange}>
			<DrawerContent side="right" className="w-full max-w-xl">
				<DrawerHeader className="border-b border-border pb-4 pr-10">
					<DrawerTitle>Ngưỡng tinh tuyển & Hiệu chuẩn</DrawerTitle>
					<DrawerDescription>
						Điều chỉnh ngưỡng cục bộ, mô phỏng tác động (what-if) trước khi áp
						dụng.
					</DrawerDescription>
					{curationVersion && (
						<div className="flex flex-wrap gap-2 pt-2">
							<Badge variant="outline">Phiên bản: {curationVersion}</Badge>
							<Badge variant="secondary" className="font-mono text-[11px]">
								hash: {configHash.slice(0, 12)}
							</Badge>
						</div>
					)}
				</DrawerHeader>

				<div className="flex-1 overflow-y-auto p-5 space-y-5">
					{loading && (
						<div className="flex items-center gap-2 text-sm text-muted-foreground">
							<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
							<span>Đang tải cấu hình…</span>
						</div>
					)}

					{errorMsg && (
						<div
							role="alert"
							className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
						>
							{errorMsg}
						</div>
					)}

					{statusMsg && (
						<div
							role="status"
							className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300"
						>
							{statusMsg}
						</div>
					)}

					{draft && (
						<div className="space-y-4">
							<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
								<div className="space-y-1.5">
									<label
										htmlFor="thr-short-side"
										className="text-xs font-medium"
									>
										Cạnh ngắn tối thiểu (px)
									</label>
									<Input
										id="thr-short-side"
										type="number"
										value={draft.image.hard_min_short_side}
										onChange={(e) =>
											setDraft({
												...draft,
												image: {
													...draft.image,
													hard_min_short_side: Number(e.target.value) || 0,
												},
											})
										}
									/>
								</div>

								<div className="space-y-1.5">
									<label htmlFor="thr-lum-std" className="text-xs font-medium">
										Độ lệch sáng trang trắng tối đa
									</label>
									<Input
										id="thr-lum-std"
										type="number"
										step="0.5"
										value={draft.blank.lum_std_max}
										onChange={(e) =>
											setDraft({
												...draft,
												blank: {
													...draft.blank,
													lum_std_max: Number(e.target.value) || 0,
												},
											})
										}
									/>
								</div>

								<div className="space-y-1.5">
									<label
										htmlFor="thr-credit-chaps"
										className="text-xs font-medium"
									>
										Số chương tối thiểu nhận credit lặp
									</label>
									<Input
										id="thr-credit-chaps"
										type="number"
										value={draft.dedup.credit_min_chapters}
										onChange={(e) =>
											setDraft({
												...draft,
												dedup: {
													...draft.dedup,
													credit_min_chapters: Number(e.target.value) || 2,
												},
											})
										}
									/>
								</div>

								<div className="space-y-1.5">
									<label htmlFor="thr-j-lo" className="text-xs font-medium">
										Ngưỡng fusion giữ (j_lo)
									</label>
									<Input
										id="thr-j-lo"
										type="number"
										step="0.1"
										value={draft.fusion.j_lo}
										onChange={(e) =>
											setDraft({
												...draft,
												fusion: {
													...draft.fusion,
													j_lo: Number(e.target.value),
												},
											})
										}
									/>
								</div>

								<div className="space-y-1.5">
									<label htmlFor="thr-j-hi" className="text-xs font-medium">
										Ngưỡng fusion loại (j_hi)
									</label>
									<Input
										id="thr-j-hi"
										type="number"
										step="0.1"
										value={draft.fusion.j_hi}
										onChange={(e) =>
											setDraft({
												...draft,
												fusion: {
													...draft.fusion,
													j_hi: Number(e.target.value),
												},
											})
										}
									/>
								</div>

								<div className="flex items-center gap-2 pt-5">
									<Checkbox
										id="thr-low-info-strict"
										checked={draft.low_information.strict}
										onCheckedChange={(checked) =>
											setDraft({
												...draft,
												low_information: {
													...draft.low_information,
													strict: checked === true,
												},
											})
										}
									/>
									<label
										htmlFor="thr-low-info-strict"
										className="text-xs font-medium cursor-pointer"
									>
										Chặt với trang ít chi tiết (low_information.strict)
									</label>
								</div>
							</div>

							<div className="flex flex-wrap gap-2">
								<Button
									type="button"
									variant="outline"
									disabled={whatIfLoading}
									onClick={() => void handleWhatIf()}
								>
									<Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
									{whatIfLoading ? "Đang tính…" : "Xem trước (what-if)"}
								</Button>
								<Button
									type="button"
									disabled={saving}
									onClick={() => void handleSave()}
								>
									<Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
									{saving ? "Đang lưu…" : "Lưu cấu hình cục bộ"}
								</Button>
								<Button
									type="button"
									variant="secondary"
									disabled={calibrating}
									onClick={() => void handleStartCalibration()}
								>
									<FlaskConical className="mr-1.5 h-4 w-4" aria-hidden="true" />
									{calibrating ? "Đang hiệu chuẩn…" : "Chạy hiệu chuẩn"}
								</Button>
							</div>
						</div>
					)}

					{whatIfReport && (
						<>
							<Separator />
							<div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
								<div className="font-semibold">
									Kết quả mô phỏng what-if: đổi {whatIfReport.changed_count} /{" "}
									{whatIfReport.total_evaluated} trang
								</div>
								{Object.keys(whatIfReport.transitions).length === 0 ? (
									<p className="text-muted-foreground">
										Không có trang nào đổi trạng thái với bộ ngưỡng thử nghiệm.
									</p>
								) : (
									<div className="flex flex-wrap gap-1.5">
										{Object.entries(whatIfReport.transitions).map(
											([transition, count]) => (
												<Badge key={transition} variant="outline">
													{transition}: {count}
												</Badge>
											),
										)}
									</div>
								)}
							</div>
						</>
					)}

					{calibrationReport && (
						<>
							<Separator />
							<CalibrationReport
								report={calibrationReport}
								applying={saving}
								onApplyProposed={(proposed) => void handleSave(proposed)}
							/>
						</>
					)}
				</div>
			</DrawerContent>
		</Drawer>
	);
};
