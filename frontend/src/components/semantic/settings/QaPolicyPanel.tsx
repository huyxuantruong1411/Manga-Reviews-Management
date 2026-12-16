import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RotateCcw, Save, ShieldCheck } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { ActionFeedbackBanner } from "@/components/semantic/ActionFeedbackBanner";
import { ConfirmActionDialog } from "@/components/semantic/ConfirmActionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/hooks/useActionFeedback";

type QaPolicyDict = Record<string, Record<string, unknown>>;

export const QaPolicyPanel: React.FC = () => {
	const queryClient = useQueryClient();
	const policyQuery = useQuery({
		queryKey: ["semantic", "qa-policy"],
		queryFn: semanticApi.getQaPolicy,
	});

	const [draft, setDraft] = useState<QaPolicyDict | null>(null);
	const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(
		null,
	);
	const [confirmResetOpen, setConfirmResetOpen] = useState(false);
	const actionFeedback = useActionFeedback();

	useEffect(() => {
		if (policyQuery.data?.config) {
			setDraft(policyQuery.data.config as QaPolicyDict);
		}
	}, [policyQuery.data]);

	const saveMutation = useMutation({
		mutationFn: () => {
			if (!draft) throw new Error("Chưa tải chính sách QA.");
			return semanticApi.updateQaPolicy({ config: draft });
		},
		onSuccess: (res) => {
			setDraft(res.config as QaPolicyDict);
			setFeedback({
				ok: true,
				msg: `Đã lưu chính sách QA (hash ${res.config_hash.slice(0, 12)}).`,
			});
			void queryClient.invalidateQueries({ queryKey: ["semantic", "qa"] });
		},
		onError: (err) => {
			setFeedback({
				ok: false,
				msg: apiErrorMessage(err, "Giá trị chính sách QA không hợp lệ."),
			});
		},
	});

	const resetMutation = useMutation({
		mutationFn: semanticApi.resetQaPolicy,
		onSuccess: (res) => {
			setConfirmResetOpen(false);
			setDraft(res.config as QaPolicyDict);
			setFeedback({
				ok: true,
				msg: "Đã khôi phục chính sách QA về mặc định gốc.",
			});
			actionFeedback.notifySuccess(
				"Đã khôi phục chính sách QA về mặc định gốc.",
			);
			void queryClient.invalidateQueries({ queryKey: ["semantic", "qa"] });
		},
		onError: (err) => {
			setConfirmResetOpen(false);
			const msg = apiErrorMessage(err, "Không thể khôi phục chính sách QA.");
			setFeedback({ ok: false, msg });
			actionFeedback.notifyError(
				err,
				"Không thể khôi phục chính sách QA.",
				() => resetMutation.mutateAsync(),
			);
		},
	});

	if (policyQuery.isLoading || !draft) {
		return <Skeleton className="h-64 w-full" />;
	}
	if (policyQuery.isError) {
		return (
			<Card>
				<CardContent className="p-6 flex items-center justify-between">
					<p className="text-sm text-destructive">
						Không thể tải chính sách QA.
					</p>
					<Button
						type="button"
						variant="outline"
						onClick={() => void policyQuery.refetch()}
					>
						Thử lại
					</Button>
				</CardContent>
			</Card>
		);
	}

	const getSection = (k: string): Record<string, unknown> =>
		(draft[k] as Record<string, unknown>) ?? {};

	const setNestedNum = (section: string, key: string, raw: string) => {
		const n = Number(raw);
		if (Number.isNaN(n)) return;
		setDraft((prev) =>
			prev
				? {
						...prev,
						[section]: { ...getSection(section), [key]: n },
					}
				: prev,
		);
		setFeedback(null);
	};

	const setNestedBool = (section: string, key: string, val: boolean) => {
		setDraft((prev) =>
			prev
				? {
						...prev,
						[section]: { ...getSection(section), [key]: val },
					}
				: prev,
		);
		setFeedback(null);
	};

	const routing = getSection("routing");
	const consistency = getSection("consistency");
	const psi = getSection("psi");
	const golden = getSection("golden");
	const calibration = getSection("calibration");
	const entropy = getSection("semantic_entropy");
	const grounding = getSection("grounding");
	const crc = getSection("crc");

	return (
		<div className="space-y-4">
			<ActionFeedbackBanner
				inlineError={actionFeedback.inlineError}
				undoState={actionFeedback.undoState}
				onRetry={() => void actionFeedback.retryLast()}
				onDismissError={actionFeedback.clearError}
				onTriggerUndo={() => void actionFeedback.triggerUndo()}
				onDismissUndo={actionFeedback.dismissUndo}
			/>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 text-xs">
					<ShieldCheck
						className="h-4 w-4 text-brand-orange"
						aria-hidden="true"
					/>
					<span className="font-semibold">
						Chính sách QA &amp; Ngưỡng kiểm định (07D §6)
					</span>
					<Badge variant="outline" className="font-mono">
						hash: {policyQuery.data?.config_hash.slice(0, 12)}
					</Badge>
				</div>
				<div className="flex gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={resetMutation.isPending || saveMutation.isPending}
						onClick={() => setConfirmResetOpen(true)}
					>
						<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						Khôi phục mặc định
					</Button>
					<Button
						type="button"
						size="sm"
						disabled={saveMutation.isPending || resetMutation.isPending}
						onClick={() => saveMutation.mutate()}
					>
						<Save className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
						{saveMutation.isPending ? "Đang lưu…" : "Lưu chính sách QA"}
					</Button>
				</div>
			</div>

			{feedback && (
				<div
					role="status"
					className={`rounded-lg border p-3 text-xs flex items-center gap-2 ${
						feedback.ok
							? "border-success-border bg-success-subtle text-success-foreground"
							: "border-destructive/40 bg-destructive/10 text-destructive-foreground"
					}`}
				>
					<CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
					<span>{feedback.msg}</span>
				</div>
			)}

			<div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs">
				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm">
							Định tuyến T0–T2 &amp; Trần HITL (`routing`)
						</CardTitle>
					</CardHeader>
					<CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						<div className="space-y-1">
							<label htmlFor="qa-c-auto">Ngưỡng tự động (c_auto)</label>
							<Input
								id="qa-c-auto"
								type="number"
								step="0.01"
								value={Number(routing.c_auto ?? 0.85)}
								onChange={(e) =>
									setNestedNum("routing", "c_auto", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-c-low">Ngưỡng thấp (c_low)</label>
							<Input
								id="qa-c-low"
								type="number"
								step="0.01"
								value={Number(routing.c_low ?? 0.55)}
								onChange={(e) =>
									setNestedNum("routing", "c_low", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-margin">Margin tối thiểu</label>
							<Input
								id="qa-margin"
								type="number"
								step="0.01"
								value={Number(routing.margin_min ?? 0.12)}
								onChange={(e) =>
									setNestedNum("routing", "margin_min", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-uepi">u_epistemic tối đa</label>
							<Input
								id="qa-uepi"
								type="number"
								step="0.01"
								value={Number(routing.u_epistemic_max ?? 0.45)}
								onChange={(e) =>
									setNestedNum("routing", "u_epistemic_max", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-hitl-max">Trần HITL (hitl_max_open)</label>
							<Input
								id="qa-hitl-max"
								type="number"
								value={Number(routing.hitl_max_open ?? 50)}
								onChange={(e) =>
									setNestedNum("routing", "hitl_max_open", e.target.value)
								}
							/>
						</div>
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm">
							Giám sát lệch PSI &amp; Hiệu chuẩn (`psi` / `calibration`)
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-3">
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
							<div className="space-y-1">
								<label htmlFor="qa-psi-warn">Cảnh báo (warn)</label>
								<Input
									id="qa-psi-warn"
									type="number"
									step="0.01"
									value={Number(psi.warn ?? 0.1)}
									onChange={(e) => setNestedNum("psi", "warn", e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="qa-psi-lock">Ngưỡng khóa (lock)</label>
								<Input
									id="qa-psi-lock"
									type="number"
									step="0.01"
									value={Number(psi.lock ?? 0.25)}
									onChange={(e) => setNestedNum("psi", "lock", e.target.value)}
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="qa-psi-win">Cửa sổ mẫu</label>
								<Input
									id="qa-psi-win"
									type="number"
									value={Number(psi.window ?? 200)}
									onChange={(e) =>
										setNestedNum("psi", "window", e.target.value)
									}
								/>
							</div>
							<div className="space-y-1">
								<label htmlFor="qa-ece-gate">ECE tối đa</label>
								<Input
									id="qa-ece-gate"
									type="number"
									step="0.01"
									value={Number(calibration.ece_gate_release ?? 0.05)}
									onChange={(e) =>
										setNestedNum(
											"calibration",
											"ece_gate_release",
											e.target.value,
										)
									}
								/>
							</div>
						</div>
						<div className="flex items-center gap-2">
							<Checkbox
								id="qa-psi-enabled"
								checked={Boolean(psi.lock_enabled ?? true)}
								onCheckedChange={(c) =>
									setNestedBool("psi", "lock_enabled", Boolean(c))
								}
							/>
							<label htmlFor="qa-psi-enabled" className="cursor-pointer">
								Tự khóa xuất bản khi PSI đạt ngưỡng
							</label>
						</div>
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm">
							Đối chiếu VLM &amp; Grounding (`consistency` / `grounding`)
						</CardTitle>
					</CardHeader>
					<CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						<div className="space-y-1">
							<label htmlFor="qa-tau-low">tau_tag_low</label>
							<Input
								id="qa-tau-low"
								type="number"
								step="0.01"
								value={Number(consistency.tau_tag_low ?? 0.35)}
								onChange={(e) =>
									setNestedNum("consistency", "tau_tag_low", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-tau-ok">tau_tag_ok</label>
							<Input
								id="qa-tau-ok"
								type="number"
								step="0.01"
								value={Number(consistency.tau_tag_ok ?? 0.55)}
								onChange={(e) =>
									setNestedNum("consistency", "tau_tag_ok", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-cer">Ngưỡng CER thoại</label>
							<Input
								id="qa-cer"
								type="number"
								step="0.01"
								value={Number(consistency.quote_cer_contradiction ?? 0.25)}
								onChange={(e) =>
									setNestedNum(
										"consistency",
										"quote_cer_contradiction",
										e.target.value,
									)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-gnd-score">Grounding tau_score</label>
							<Input
								id="qa-gnd-score"
								type="number"
								step="0.01"
								value={Number(grounding.tau_score ?? 0.5)}
								onChange={(e) =>
									setNestedNum("grounding", "tau_score", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-ent-n">Số mẫu Semantic Entropy</label>
							<Input
								id="qa-ent-n"
								type="number"
								value={Number(entropy.n_samples ?? 3)}
								onChange={(e) =>
									setNestedNum("semantic_entropy", "n_samples", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-crc-alpha">CRC alpha_default</label>
							<Input
								id="qa-crc-alpha"
								type="number"
								step="0.01"
								value={Number(crc.alpha_default ?? 0.05)}
								onChange={(e) =>
									setNestedNum("crc", "alpha_default", e.target.value)
								}
							/>
						</div>
					</CardContent>
				</Card>

				<Card>
					<CardHeader className="pb-2">
						<CardTitle className="text-sm">
							Bộ vàng chuẩn (`golden` — 07D §8)
						</CardTitle>
					</CardHeader>
					<CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3">
						<div className="space-y-1">
							<label htmlFor="qa-gold-n">Số trang mục tiêu</label>
							<Input
								id="qa-gold-n"
								type="number"
								value={Number(golden.n_target ?? 300)}
								onChange={(e) =>
									setNestedNum("golden", "n_target", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-gold-unseen">Tỷ lệ Unseen-Author</label>
							<Input
								id="qa-gold-unseen"
								type="number"
								step="0.05"
								value={Number(golden.unseen_author_pct ?? 0.2)}
								onChange={(e) =>
									setNestedNum("golden", "unseen_author_pct", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-gold-retest">Tỷ lệ test-retest</label>
							<Input
								id="qa-gold-retest"
								type="number"
								step="0.05"
								value={Number(golden.retest_pct ?? 0.1)}
								onChange={(e) =>
									setNestedNum("golden", "retest_pct", e.target.value)
								}
							/>
						</div>
						<div className="space-y-1">
							<label htmlFor="qa-gold-alpha">Krippendorff alpha min</label>
							<Input
								id="qa-gold-alpha"
								type="number"
								step="0.01"
								value={Number(golden.alpha_krippendorff_lower_ci_min ?? 0.8)}
								onChange={(e) =>
									setNestedNum(
										"golden",
										"alpha_krippendorff_lower_ci_min",
										e.target.value,
									)
								}
							/>
						</div>
					</CardContent>
				</Card>
			</div>
			<ConfirmActionDialog
				open={confirmResetOpen}
				onOpenChange={setConfirmResetOpen}
				title="Khôi phục chính sách QA về mặc định?"
				description="Mọi ngưỡng routing, PSI, golden set và calibration đã chỉnh sẽ quay về cấu hình mặc định ban đầu."
				confirmLabel={
					resetMutation.isPending ? "Đang khôi phục…" : "Xác nhận khôi phục"
				}
				destructive
				isPending={resetMutation.isPending}
				onConfirm={() => resetMutation.mutate()}
			/>
		</div>
	);
};
