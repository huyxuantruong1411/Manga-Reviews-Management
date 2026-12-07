import { Ban, Check, Lock, RotateCcw, SlidersHorizontal } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { semanticApi } from "@/api/semantic";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { CurationPageDTO } from "@/types/semantic";

interface OverrideMenuProps {
	page: CurationPageDTO;
	onUpdated?: (updated: CurationPageDTO) => void;
	compact?: boolean;
}

export const OverrideMenu: React.FC<OverrideMenuProps> = ({
	page,
	onUpdated,
	compact = false,
}) => {
	const [open, setOpen] = useState(false);
	const [note, setNote] = useState(page.override?.note ?? "");
	const [saving, setSaving] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const isCorrupt =
		page.status === "EXCLUDED_CORRUPT" ||
		page.effective_status === "EXCLUDED_CORRUPT";

	const handleSubmit = async (
		mode: "force_include" | "force_exclude" | null,
	) => {
		setSaving(true);
		setErrorMsg(null);
		try {
			const updated = await semanticApi.overrideCurationPage(page.page_uid, {
				mode,
				note: note.trim(),
			});
			onUpdated?.(updated);
			setOpen(false);
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : "Không thể cập nhật ghi đè.",
			);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="outline"
					size={compact ? "sm" : "default"}
					className={
						compact ? "min-h-8 gap-1 px-2 text-[11px]" : "min-h-9 gap-1.5"
					}
					aria-label={`Ghi đè trạng thái trang ${page.page_number}`}
				>
					<SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
					<span>{compact ? "Ghi đè" : "Ghi đè…"}</span>
				</Button>
			</PopoverTrigger>
			<PopoverContent
				className="w-80 max-h-[70dvh] overflow-y-auto space-y-3"
				align="end"
			>
				<div className="space-y-1">
					<h4 className="text-sm font-semibold">
						Ghi đè trạng thái — Trang {page.page_number}
					</h4>
					<p className="text-xs text-muted-foreground font-mono truncate">
						{page.page_uid}
					</p>
				</div>

				<div className="space-y-1.5">
					<label
						htmlFor={`override-note-${page.page_uid}`}
						className="text-xs font-medium text-muted-foreground"
					>
						Ghi chú kiểm duyệt
					</label>
					<Input
						id={`override-note-${page.page_uid}`}
						value={note}
						onChange={(e) => setNote(e.target.value)}
						placeholder="Lý do giữ lại hoặc loại trang…"
						disabled={saving}
					/>
				</div>

				{isCorrupt && (
					<div
						role="note"
						className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive"
					>
						<Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
						<span>Tệp ảnh hỏng không thể ép buộc đưa vào trích xuất.</span>
					</div>
				)}

				{errorMsg && (
					<p role="alert" className="text-xs text-destructive">
						{errorMsg}
					</p>
				)}

				<div className="flex flex-col gap-1.5">
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="justify-start gap-2 border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
						disabled={saving || isCorrupt}
						onClick={() => void handleSubmit("force_include")}
					>
						<Check className="h-4 w-4" aria-hidden="true" />
						<span>Giữ lại (force_include)</span>
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="justify-start gap-2 border-destructive/40 text-destructive hover:bg-destructive/10"
						disabled={saving}
						onClick={() => void handleSubmit("force_exclude")}
					>
						<Ban className="h-4 w-4" aria-hidden="true" />
						<span>Loại (force_exclude)</span>
					</Button>
					{page.override?.mode && (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="justify-start gap-2"
							disabled={saving}
							onClick={() => void handleSubmit(null)}
						>
							<RotateCcw className="h-4 w-4" aria-hidden="true" />
							<span>Bỏ ghi đè (dùng kết quả máy)</span>
						</Button>
					)}
				</div>
			</PopoverContent>
		</Popover>
	);
};
