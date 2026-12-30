import { Download, FileText, Package, RotateCcw } from "lucide-react";
import type React from "react";
import { ModeBadge } from "@/components/semantic/ModeBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { SemanticPageRecord } from "@/types/semantic";

interface LibraryPageInspectorProps {
	isLoading: boolean;
	displayRec: SemanticPageRecord | null;
	bundle: SemanticPageRecord["bundle"];
	extractedStageKeys: string[];
	invalidatePending: boolean;
	onInvalidate: (stageKeys: string[]) => void;
	onDownloadJson: () => void;
	pageAuditPdfUrl?: string | null;
	pageAuditBundleUrl?: string | null;
}

export const LibraryPageInspector: React.FC<LibraryPageInspectorProps> = ({
	isLoading,
	displayRec,
	bundle,
	extractedStageKeys,
	invalidatePending,
	onInvalidate,
	onDownloadJson,
	pageAuditPdfUrl,
	pageAuditBundleUrl,
}) => {
	return (
		<Card className="lg:col-span-4">
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-sm">Hồ sơ Page Record</CardTitle>
					<div className="flex flex-wrap gap-1.5">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={extractedStageKeys.length === 0 || invalidatePending}
							onClick={() => onInvalidate(extractedStageKeys)}
						>
							<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							Đánh dấu cũ
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={!displayRec}
							onClick={onDownloadJson}
						>
							<Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							JSON
						</Button>
						{displayRec && pageAuditPdfUrl ? (
							<Button type="button" size="sm" variant="outline" asChild>
								<a href={pageAuditPdfUrl} download>
									<FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
									PDF kiểm định
								</a>
							</Button>
						) : (
							<Button type="button" size="sm" variant="outline" disabled>
								<FileText className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								PDF kiểm định
							</Button>
						)}
						{displayRec && pageAuditBundleUrl ? (
							<Button type="button" size="sm" variant="secondary" asChild>
								<a href={pageAuditBundleUrl} download>
									<Package className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
									Gói AI (.zip)
								</a>
							</Button>
						) : (
							<Button type="button" size="sm" variant="secondary" disabled>
								<Package className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Gói AI (.zip)
							</Button>
						)}
					</div>
				</div>
			</CardHeader>

			<CardContent className="space-y-3 max-h-[600px] overflow-y-auto">
				{isLoading ? (
					<div className="space-y-2">
						<Skeleton className="h-16 w-full" />
						<Skeleton className="h-28 w-full" />
					</div>
				) : displayRec ? (
					<>
						{bundle && bundle.missing_components.length > 0 && (
							<div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs space-y-1">
								<p className="font-medium">Thành phần chưa cài đặt:</p>
								<p className="text-muted-foreground font-mono">
									{bundle.missing_components.join(", ")}
								</p>
							</div>
						)}

						{Object.entries(displayRec.features).map(([stageKey, feat]) => {
							const isExperimentalUncal =
								(stageKey === "chr.emotion_manpu" ||
									feat.payload?.experimental === true) &&
								(feat.q_summary?.qa_gate_tier === "T0_UNCALIBRATED" ||
									!feat.q_summary?.qa_gate_tier);

							return (
								<div
									key={stageKey}
									className="rounded-lg border border-border p-3 space-y-2 text-xs"
								>
									<div className="flex flex-wrap items-center justify-between gap-1.5">
										<span className="font-mono font-semibold">{stageKey}</span>
										<div className="flex flex-wrap items-center gap-1">
											{feat.mode && <ModeBadge mode={feat.mode} />}
											{isExperimentalUncal && (
												<Badge
													variant="outline"
													className="text-xs bg-warning-subtle text-warning-foreground border-warning-border"
												>
													Thử nghiệm (chưa hiệu chuẩn)
												</Badge>
											)}
											{feat.is_stale && (
												<Badge
													variant="outline"
													className="text-xs border-destructive/40 bg-destructive/10 text-destructive-foreground"
												>
													Cũ ({feat.stale_reason ?? "stale"})
												</Badge>
											)}
											{feat.q_summary?.qa_gate_tier && (
												<Badge variant="outline" className="text-xs">
													{feat.q_summary.qa_gate_tier}
												</Badge>
											)}
										</div>
									</div>

									{feat.payload && isExperimentalUncal ? (
										<details className="rounded bg-muted/40 p-2">
											<summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">
												Chi tiết kỹ thuật (thử nghiệm — chưa kiểm định bộ vàng)
											</summary>
											<pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs">
												{JSON.stringify(feat.payload, null, 2)}
											</pre>
										</details>
									) : feat.payload ? (
										<pre className="whitespace-pre-wrap break-words rounded bg-muted/50 p-2 font-mono text-xs">
											{JSON.stringify(feat.payload, null, 2)}
										</pre>
									) : null}
								</div>
							);
						})}
					</>
				) : (
					<p className="text-xs text-muted-foreground">
						Chọn một trang bên trái để xem chi tiết đặc trưng.
					</p>
				)}
			</CardContent>
		</Card>
	);
};
