import { useCallback, useEffect, useRef, useState } from "react";
import { ClaimList } from "@/components/semantic/review/ClaimList";
import { SpeakerEdgeEditor } from "@/components/semantic/review/SpeakerEdgeEditor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { useRegisterShortcuts, useShortcutScope } from "@/hooks/useShortcuts";
import type {
	HitlClaimItem,
	HitlItemDTO,
	HitlSpeakerLink,
} from "@/types/semantic";

interface HitlEditorProps {
	item: HitlItemDTO;
	busy: boolean;
	onResolve: (
		itemId: string,
		decision: "accept" | "edit" | "reject",
		payload?: {
			edited_claims?: HitlClaimItem[];
			edited_speaker_links?: HitlSpeakerLink[];
			note?: string;
		},
	) => Promise<void>;
	onUndo?: (itemId: string, reason?: string) => Promise<void>;
}

export function HitlEditor({ item, busy, onResolve, onUndo }: HitlEditorProps) {
	const [claims, setClaims] = useState<HitlClaimItem[]>(item.claims);
	const [links, setLinks] = useState<HitlSpeakerLink[]>(item.speaker_links);
	const [note, setNote] = useState(item.resolution_note ?? "");
	const inFlightRef = useRef(false);

	useEffect(() => {
		setClaims(item.claims);
		setLinks(item.speaker_links);
		setNote(item.resolution_note ?? "");
	}, [item]);

	const isReadOnly = item.status !== "open" || busy;
	const canUndo = item.status !== "open" && !busy && Boolean(onUndo);

	const handleDecision = useCallback(
		(decision: "accept" | "edit" | "reject") => {
			if (isReadOnly || inFlightRef.current) return;
			inFlightRef.current = true;
			void onResolve(item.item_id, decision, {
				edited_claims: decision === "edit" ? claims : undefined,
				edited_speaker_links: decision === "edit" ? links : undefined,
				note: note.trim(),
			}).finally(() => {
				inFlightRef.current = false;
			});
		},
		[claims, isReadOnly, item.item_id, links, note, onResolve],
	);

	const handleUndo = useCallback(() => {
		if (!canUndo || !onUndo || inFlightRef.current) return;
		inFlightRef.current = true;
		void onUndo(
			item.item_id,
			note.trim() || "Hoàn tác từ giao diện HITL",
		).finally(() => {
			inFlightRef.current = false;
		});
	}, [canUndo, item.item_id, note, onUndo]);

	useShortcutScope("hitl");
	useRegisterShortcuts([
		{
			id: "hitl.accept",
			scope: "hitl",
			keys: "a",
			label: "Chấp nhận (Accept)",
			group: "Duyệt",
			writesData: true,
			enabled: !isReadOnly,
			handler: (e) => {
				e.preventDefault();
				handleDecision("accept");
			},
		},
		{
			id: "hitl.accept.num",
			scope: "hitl",
			keys: "1",
			label: "Chấp nhận (Accept)",
			group: "Duyệt",
			writesData: true,
			enabled: !isReadOnly,
			handler: (e) => {
				e.preventDefault();
				handleDecision("accept");
			},
		},
		{
			id: "hitl.edit",
			scope: "hitl",
			keys: "e",
			label: "Lưu sửa & Xuất bản (Edit)",
			group: "Duyệt",
			writesData: true,
			enabled: !isReadOnly,
			handler: (e) => {
				e.preventDefault();
				handleDecision("edit");
			},
		},
		{
			id: "hitl.edit.num",
			scope: "hitl",
			keys: "2",
			label: "Lưu sửa & Xuất bản (Edit)",
			group: "Duyệt",
			writesData: true,
			enabled: !isReadOnly,
			handler: (e) => {
				e.preventDefault();
				handleDecision("edit");
			},
		},
		{
			id: "hitl.reject",
			scope: "hitl",
			keys: "r",
			label: "Từ chối (Reject)",
			group: "Duyệt",
			writesData: true,
			enabled: !isReadOnly,
			handler: (e) => {
				e.preventDefault();
				handleDecision("reject");
			},
		},
		{
			id: "hitl.reject.num",
			scope: "hitl",
			keys: "3",
			label: "Từ chối (Reject)",
			group: "Duyệt",
			writesData: true,
			enabled: !isReadOnly,
			handler: (e) => {
				e.preventDefault();
				handleDecision("reject");
			},
		},
		{
			id: "hitl.undo",
			scope: "hitl",
			keys: "u",
			label: "Hoàn tác duyệt",
			group: "Duyệt",
			writesData: true,
			enabled: canUndo,
			handler: (e) => {
				e.preventDefault();
				handleUndo();
			},
		},
	]);

	return (
		<Card>
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-base font-semibold">
						Chi tiết duyệt: <span className="font-mono">{item.page_uid}</span>
					</CardTitle>
					<div className="flex flex-wrap items-center gap-2">
						<Badge variant="outline">{item.qa_gate_tier ?? "T2_HITL"}</Badge>
						<Badge
							variant={item.status === "open" ? "outline" : "default"}
							className={
								item.status === "open"
									? "border-destructive/40 bg-destructive/10 text-destructive-foreground"
									: ""
							}
						>
							{item.status}
						</Badge>
					</div>
				</div>
				<p className="text-xs text-muted-foreground">
					Phím tắt: <strong>A / 1</strong> Chấp nhận · <strong>E / 2</strong>{" "}
					Lưu sửa &amp; Xuất bản · <strong>R / 3</strong> Từ chối ·{" "}
					<strong>J/K</strong> Chuyển mục · <strong>U</strong> Hoàn tác duyệt
				</p>
				{(item.quality?.u_aleatoric != null ||
					item.quality?.u_epistemic != null ||
					item.quality?.calibrated_conf != null ||
					item.quality?.raw_conf != null) && (
					<div className="flex flex-wrap items-center gap-1.5 pt-1">
						{item.quality.raw_conf != null && (
							<Badge variant="outline" className="font-mono text-xs">
								raw_conf {item.quality.raw_conf.toFixed(3)}
							</Badge>
						)}
						{item.quality.calibrated_conf != null && (
							<Badge variant="secondary" className="font-mono text-xs">
								cal_conf {item.quality.calibrated_conf.toFixed(3)}
							</Badge>
						)}
						{item.quality.u_aleatoric != null && (
							<Badge variant="outline" className="font-mono text-xs">
								u_aleatoric {item.quality.u_aleatoric.toFixed(3)}
							</Badge>
						)}
						{item.quality.u_epistemic != null && (
							<Badge variant="outline" className="font-mono text-xs">
								u_epistemic {item.quality.u_epistemic.toFixed(3)}
							</Badge>
						)}
					</div>
				)}
				{item.last_undo && (
					<p className="text-xs text-muted-foreground pt-1">
						Lần hoàn tác gần nhất (
						{item.last_undo.reverted_decision ?? "resolved"}
						): {item.last_undo.reason || "Không ghi lý do"}
					</p>
				)}
			</CardHeader>

			<CardContent className="space-y-4">
				{item.contradictions.length > 0 && (
					<div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-1">
						<p className="text-xs font-semibold text-destructive-foreground">
							Mâu thuẫn đa cảm biến phát hiện ({item.contradictions.length})
						</p>
						{item.contradictions.map((c) => (
							<p
								key={`${c.claim_id ?? ""}:${c.code ?? ""}:${c.object ?? ""}`}
								className="text-xs font-mono"
							>
								[{c.code}] {c.predicate} → {c.object}
							</p>
						))}
					</div>
				)}

				<div className="space-y-2">
					<h4 className="text-sm font-medium">Mệnh đề nguyên tử (Claims)</h4>
					<ClaimList
						claims={claims}
						readOnly={item.status !== "open"}
						onChange={setClaims}
					/>
				</div>

				<Separator />

				<div className="space-y-2">
					<h4 className="text-sm font-medium">
						Liên kết người nói (MANGO-lite)
					</h4>
					<SpeakerEdgeEditor
						links={links}
						readOnly={item.status !== "open"}
						onChange={setLinks}
					/>
				</div>

				<Separator />

				<div className="space-y-2">
					<label htmlFor="hitl-resolution-note" className="text-xs font-medium">
						Ghi chú duyệt / lý do hoàn tác (tùy chọn)
					</label>
					<Input
						id="hitl-resolution-note"
						value={note}
						disabled={busy}
						onChange={(e) => setNote(e.target.value)}
						placeholder="Ghi lý do chấp nhận / chỉnh sửa / từ chối hoặc hoàn tác..."
					/>
				</div>

				<div className="flex flex-wrap items-center gap-2 pt-1">
					<Button
						type="button"
						size="sm"
						disabled={isReadOnly}
						onClick={() => handleDecision("accept")}
					>
						Chấp nhận (A)
					</Button>
					<Button
						type="button"
						size="sm"
						variant="secondary"
						disabled={isReadOnly}
						onClick={() => handleDecision("edit")}
					>
						Lưu sửa &amp; Xuất bản (E)
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="border-destructive/40 bg-destructive/10 text-destructive-foreground hover:bg-destructive/15 dark:text-destructive-foreground"
						disabled={isReadOnly}
						onClick={() => handleDecision("reject")}
					>
						Từ chối (R)
					</Button>
					{item.status !== "open" && onUndo && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={busy}
							onClick={handleUndo}
						>
							Hoàn tác duyệt (U)
						</Button>
					)}
				</div>
			</CardContent>
		</Card>
	);
}
