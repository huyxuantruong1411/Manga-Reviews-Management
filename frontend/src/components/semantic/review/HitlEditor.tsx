import { useCallback, useEffect, useState } from "react";
import { ClaimList } from "@/components/semantic/review/ClaimList";
import { SpeakerEdgeEditor } from "@/components/semantic/review/SpeakerEdgeEditor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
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
}

export function HitlEditor({ item, busy, onResolve }: HitlEditorProps) {
	const [claims, setClaims] = useState<HitlClaimItem[]>(item.claims);
	const [links, setLinks] = useState<HitlSpeakerLink[]>(item.speaker_links);
	const [note, setNote] = useState(item.resolution_note ?? "");

	useEffect(() => {
		setClaims(item.claims);
		setLinks(item.speaker_links);
		setNote(item.resolution_note ?? "");
	}, [item]);

	const isReadOnly = item.status !== "open" || busy;

	const handleDecision = useCallback(
		(decision: "accept" | "edit" | "reject") => {
			if (isReadOnly) return;
			void onResolve(item.item_id, decision, {
				edited_claims: decision === "edit" ? claims : undefined,
				edited_speaker_links: decision === "edit" ? links : undefined,
				note: note.trim(),
			});
		},
		[claims, isReadOnly, item.item_id, links, note, onResolve],
	);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (isReadOnly) return;
			const target = e.target as HTMLElement | null;
			if (
				target &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			const k = e.key.toLowerCase();
			if (k === "a") {
				e.preventDefault();
				handleDecision("accept");
			} else if (k === "e") {
				e.preventDefault();
				handleDecision("edit");
			} else if (k === "r") {
				e.preventDefault();
				handleDecision("reject");
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [handleDecision, isReadOnly]);

	return (
		<Card>
			<CardHeader className="pb-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<CardTitle className="text-base font-semibold">
						Chi tiết duyệt: <span className="font-mono">{item.page_uid}</span>
					</CardTitle>
					<div className="flex items-center gap-2">
						<Badge variant="outline">{item.qa_gate_tier ?? "T2_HITL"}</Badge>
						<Badge variant={item.status === "open" ? "destructive" : "default"}>
							{item.status}
						</Badge>
					</div>
				</div>
				<p className="text-xs text-muted-foreground">
					Phím tắt: <strong>A</strong> Chấp nhận · <strong>E</strong> Lưu sửa
					&amp; Xuất bản · <strong>R</strong> Từ chối
				</p>
			</CardHeader>

			<CardContent className="space-y-4">
				{item.contradictions.length > 0 && (
					<div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-1">
						<p className="text-xs font-semibold text-destructive">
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
						Ghi chú duyệt (tùy chọn)
					</label>
					<Input
						id="hitl-resolution-note"
						value={note}
						disabled={item.status !== "open"}
						onChange={(e) => setNote(e.target.value)}
						placeholder="Ghi lý do chấp nhận / chỉnh sửa / từ chối..."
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
						variant="destructive"
						disabled={isReadOnly}
						onClick={() => handleDecision("reject")}
					>
						Từ chối (R)
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}
