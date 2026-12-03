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
				</div>
			))}
		</div>
	);
}
