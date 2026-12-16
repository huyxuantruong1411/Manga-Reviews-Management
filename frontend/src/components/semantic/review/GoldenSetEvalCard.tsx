import { Sparkles } from "lucide-react";
import type React from "react";
import { SemanticProgressBar } from "@/components/semantic/SemanticProgressBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { GoldenLabelItemDTO } from "@/types/semantic";

interface GoldenSetEvalCardProps {
	l1Count: number;
	trainHead: "shot_angle" | "bubble";
	onTrainHeadChange: (head: "shot_angle" | "bubble") => void;
	opsPending: boolean;
	opsOutput: string;
	labels: GoldenLabelItemDTO[];
	onRunOps: (kind: string, params?: Record<string, unknown>) => void;
}

export const GoldenSetEvalCard: React.FC<GoldenSetEvalCardProps> = ({
	l1Count,
	trainHead,
	onTrainHeadChange,
	opsPending,
	opsOutput,
	labels,
	onRunOps,
}) => {
	return (
		<Card>
			<CardHeader className="pb-2">
				<CardTitle className="text-sm flex items-center gap-2">
					<Sparkles className="h-4 w-4 text-brand-orange" aria-hidden="true" />
					<span>
						Đánh giá Release/Canary &amp; Tinh chỉnh Đầu tuyến tính (UP-11)
					</span>
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3 text-xs">
				<SemanticProgressBar
					completed={l1Count}
					total={300}
					unitLabel="nhãn L1"
					ariaLabel="Tiến độ nhãn L1 cho huấn luyện tuyến tính"
				/>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={opsPending}
						onClick={() => onRunOps("eval_canary")}
					>
						Kiểm tra Canary Gate
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={opsPending}
						onClick={() => onRunOps("eval_release")}
					>
						Kiểm tra Release Gate
					</Button>
					<Select
						value={trainHead}
						onValueChange={(v) =>
							onTrainHeadChange(v as "shot_angle" | "bubble")
						}
					>
						<SelectTrigger className="w-40" aria-label="Chọn đầu tuyến tính">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="shot_angle">shot_angle</SelectItem>
							<SelectItem value="bubble">bubble</SelectItem>
						</SelectContent>
					</Select>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={opsPending}
						onClick={() =>
							onRunOps("train_linear_heads", { head_name: trainHead })
						}
					>
						Huấn luyện Linear Head
					</Button>
				</div>

				{opsOutput && (
					<pre className="whitespace-pre-wrap break-words rounded bg-muted/40 p-2 font-mono text-xs">
						{opsOutput}
					</pre>
				)}

				{labels.length > 0 && (
					<div className="pt-2 space-y-1">
						<p className="font-medium text-muted-foreground">
							Nhãn đã lưu ({labels.length}):
						</p>
						<div className="flex flex-wrap gap-1.5">
							{labels.slice(0, 12).map((lbl) => (
								<Badge
									key={lbl.label_id}
									variant="outline"
									className="font-mono"
								>
									{lbl.label_level} · {lbl.page_uid} ({lbl.split})
								</Badge>
							))}
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
};
