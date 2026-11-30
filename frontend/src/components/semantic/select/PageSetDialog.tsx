import { Save } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { SelectionSpecV1 } from "@/types/semantic";

interface PageSetDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	spec: SelectionSpecV1;
	selectablePageUids: string[];
	onSave: (payload: {
		name: string;
		description: string;
		kind: "static" | "dynamic";
		spec: SelectionSpecV1;
		page_uids?: string[];
		freeze: boolean;
	}) => Promise<void>;
}

export const PageSetDialog: React.FC<PageSetDialogProps> = ({
	open,
	onOpenChange,
	spec,
	selectablePageUids,
	onSave,
}) => {
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [kind, setKind] = useState<"static" | "dynamic">("static");
	const [freeze, setFreeze] = useState(false);
	const [saving, setSaving] = useState(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!name.trim()) {
			setErrorMsg("Vui lòng nhập tên tập trang.");
			return;
		}
		setSaving(true);
		setErrorMsg(null);
		try {
			await onSave({
				name: name.trim(),
				description: description.trim(),
				kind,
				spec,
				page_uids: kind === "static" ? selectablePageUids : undefined,
				freeze,
			});
			setName("");
			setDescription("");
			setFreeze(false);
			onOpenChange(false);
		} catch (err) {
			setErrorMsg(
				err instanceof Error ? err.message : "Không thể lưu tập trang.",
			);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-w-md">
				<form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
					<DialogHeader>
						<DialogTitle>Lưu thành tập trang</DialogTitle>
						<DialogDescription>
							Lưu {selectablePageUids.length.toLocaleString()} trang hợp lệ
							thành tập cố định (static) hoặc động theo truy vấn (dynamic).
						</DialogDescription>
					</DialogHeader>

					<div className="space-y-3 text-xs">
						<div className="space-y-1.5">
							<label htmlFor="ps-name" className="font-medium">
								Tên tập trang
							</label>
							<Input
								id="ps-name"
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="VD: Tập hành động chương 1-10"
								disabled={saving}
							/>
						</div>

						<div className="space-y-1.5">
							<label htmlFor="ps-desc" className="font-medium">
								Mô tả (tùy chọn)
							</label>
							<Input
								id="ps-desc"
								value={description}
								onChange={(e) => setDescription(e.target.value)}
								placeholder="Ghi chú mục đích trích xuất…"
								disabled={saving}
							/>
						</div>

						<div className="space-y-1.5">
							<label htmlFor="ps-kind" className="font-medium">
								Loại tập
							</label>
							<Select
								value={kind}
								onValueChange={(v) => setKind(v as "static" | "dynamic")}
							>
								<SelectTrigger id="ps-kind">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="static">
										Tĩnh (Static — chụp danh sách trang hiện tại)
									</SelectItem>
									<SelectItem value="dynamic">
										Động (Dynamic — đánh giá lại DSL theo thời điểm chạy)
									</SelectItem>
								</SelectContent>
							</Select>
						</div>

						<div className="flex items-center gap-2 pt-1">
							<Checkbox
								id="ps-freeze"
								checked={freeze}
								onCheckedChange={(checked) => setFreeze(checked === true)}
							/>
							<label htmlFor="ps-freeze" className="cursor-pointer">
								Đóng băng tập ngay (khóa chỉnh sửa để tái lập thí nghiệm)
							</label>
						</div>

						{errorMsg && (
							<p role="alert" className="text-destructive">
								{errorMsg}
							</p>
						)}
					</div>

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
							disabled={saving}
						>
							Hủy
						</Button>
						<Button type="submit" disabled={saving}>
							<Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
							{saving ? "Đang lưu…" : "Lưu tập trang"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
};
