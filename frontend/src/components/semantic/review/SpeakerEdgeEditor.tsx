import { Input } from "@/components/ui/input";
import type { HitlSpeakerLink } from "@/types/semantic";

interface SpeakerEdgeEditorProps {
	links: HitlSpeakerLink[];
	readOnly: boolean;
	onChange: (next: HitlSpeakerLink[]) => void;
}

export function SpeakerEdgeEditor({
	links,
	readOnly,
	onChange,
}: SpeakerEdgeEditorProps) {
	if (links.length === 0) {
		return (
			<p className="text-xs text-muted-foreground">
				Không có liên kết người nói (MANGO-lite).
			</p>
		);
	}

	return (
		<div className="space-y-2">
			{links.map((edge, idx) => (
				<div
					key={`${edge.bubble_mark ?? idx}`}
					className="grid grid-cols-1 gap-2 rounded-md border border-border p-2.5 sm:grid-cols-3"
				>
					<div>
						<label
							htmlFor={`spk-bub-${idx}`}
							className="text-[11px] text-muted-foreground"
						>
							Bong bóng thoại
						</label>
						<Input
							id={`spk-bub-${idx}`}
							value={edge.bubble_mark || edge.bubble_id || ""}
							disabled
						/>
					</div>
					<div>
						<label
							htmlFor={`spk-ent-${idx}`}
							className="text-[11px] text-muted-foreground"
						>
							Người nói (Speaker)
						</label>
						<Input
							id={`spk-ent-${idx}`}
							value={edge.speaker_mark || edge.speaker_entity_id || ""}
							disabled={readOnly}
							onChange={(e) => {
								const next = links.map((l, i) =>
									i === idx
										? {
												...l,
												speaker_mark: e.target.value,
												speaker_entity_id: e.target.value,
											}
										: l,
								);
								onChange(next);
							}}
						/>
					</div>
					<div>
						<label
							htmlFor={`spk-addr-${idx}`}
							className="text-[11px] text-muted-foreground"
						>
							Người nghe (Addressee)
						</label>
						<Input
							id={`spk-addr-${idx}`}
							value={edge.addressee_mark || "PAGE"}
							disabled={readOnly}
							onChange={(e) => {
								const next = links.map((l, i) =>
									i === idx ? { ...l, addressee_mark: e.target.value } : l,
								);
								onChange(next);
							}}
						/>
					</div>
					{edge.top_k && edge.top_k.length > 0 && (
						<div className="sm:col-span-3 flex flex-wrap items-center gap-1.5 pt-1">
							<span className="text-[11px] text-muted-foreground">
								Ứng viên Top-K:
							</span>
							{edge.top_k.map((cand, cIdx) => {
								const label = cand.mark || cand.entity_id || `C${cIdx + 1}`;
								const candKey = `${edge.bubble_mark ?? edge.bubble_id ?? ""}:${cand.entity_id ?? cand.mark ?? label}`;
								const isChosen =
									(edge.speaker_mark && edge.speaker_mark === cand.mark) ||
									(edge.speaker_entity_id &&
										edge.speaker_entity_id === cand.entity_id);
								return (
									<button
										key={candKey}
										type="button"
										disabled={readOnly}
										onClick={() => {
											const next = links.map((l, i) =>
												i === idx
													? {
															...l,
															speaker_mark: cand.mark ?? label,
															speaker_entity_id: cand.entity_id ?? label,
														}
													: l,
											);
											onChange(next);
										}}
										className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
											isChosen
												? "border-primary bg-primary/10 text-foreground font-semibold"
												: "border-border bg-muted/40 text-foreground hover:bg-muted"
										}`}
									>
										<span>
											#{cIdx + 1} {label}
										</span>
										{cand.score != null && (
											<span className="text-foreground/80">
												({Math.round(cand.score * 100)}%)
											</span>
										)}
									</button>
								);
							})}
						</div>
					)}
				</div>
			))}
		</div>
	);
}
