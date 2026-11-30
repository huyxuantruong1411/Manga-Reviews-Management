import { Check, Copy } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type { SelectionSpecV1 } from "@/types/semantic";

interface SelectionSpecDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	spec: SelectionSpecV1;
	specHash?: string | null;
}

export const SelectionSpecDialog: React.FC<SelectionSpecDialogProps> = ({
	open,
	onOpenChange,
	spec,
	specHash,
}) => {
	const [copied, setCopied] = useState(false);
	const formattedJson = JSON.stringify(spec, null, 2);

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(formattedJson);
			setCopied(true);
			setTimeout(() => setCopied(false), 1800);
		} catch {
			// Clipboard API may fail on insecure contexts; dialog remains readable
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-2xl">
				<DialogHeader>
					<div className="flex flex-wrap items-center justify-between gap-2 pr-8">
						<DialogTitle>Định nghĩa lựa chọn (SelectionSpec v1)</DialogTitle>
						{specHash && (
							<Badge variant="secondary" className="font-mono text-[11px]">
								hash: {specHash.slice(0, 12)}
							</Badge>
						)}
					</div>
					<DialogDescription>
						Đặc tả JSON chuẩn hóa dùng cho API preview, Page Set và tạo job
						trích xuất.
					</DialogDescription>
				</DialogHeader>

				<pre className="max-h-96 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs">
					{formattedJson}
				</pre>

				<div className="flex justify-end">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void handleCopy()}
					>
						{copied ? (
							<>
								<Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Đã chép JSON
							</>
						) : (
							<>
								<Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Sao chép JSON
							</>
						)}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
