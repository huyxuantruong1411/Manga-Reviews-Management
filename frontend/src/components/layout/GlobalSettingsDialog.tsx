import { ArrowUpRight, Info, Save, Settings } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { NavLink } from "react-router-dom";
import { toast } from "sonner";
import client from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { CollapsiblePanel } from "@/components/motion/MotionPrimitives";
import {
	readStoredHintsEnabled,
	writeStoredHintsEnabled,
} from "@/components/semantic/guide/useSemanticGuide";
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
import { GroupedTagSelector } from "@/components/ui/GroupedTagSelector";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useAlert } from "@/hooks/useAlert";
import { type BlurSettings, useMangaBlur } from "@/hooks/useMangaBlur";

export interface GlobalSettingsDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	semanticEnabled: boolean;
	onSemanticEnabledChange: (enabled: boolean) => void;
}

export function sanitizeBasePath(val: string): string {
	let cleaned = val.replace(/[*?"<>|]/g, "");
	if (/^[A-Za-z]:/.test(cleaned)) {
		const drive = cleaned.slice(0, 2);
		const rest = cleaned.slice(2).replace(/:/g, "");
		cleaned = drive + rest;
	} else {
		cleaned = cleaned.replace(/:/g, "");
	}
	return cleaned;
}

export const GlobalSettingsDialog: React.FC<GlobalSettingsDialogProps> = ({
	open,
	onOpenChange,
	semanticEnabled,
	onSemanticEnabledChange,
}) => {
	const { showAlert } = useAlert();
	const {
		settings: blurSettings,
		updateSettings,
		tags: allTags,
	} = useMangaBlur();

	const [basePath, setBasePath] = useState("");
	const [savingSettings, setSavingSettings] = useState(false);
	const [semanticDraftEnabled, setSemanticDraftEnabled] = useState<
		boolean | null
	>(null);
	const [semanticGuideDraft, setSemanticGuideDraft] = useState<boolean>(() =>
		readStoredHintsEnabled(),
	);
	const [tempBlurSettings, setTempBlurSettings] = useState<BlurSettings | null>(
		null,
	);

	useEffect(() => {
		if (!open) return;
		client
			.get("/api/downloads/base-path")
			.then((res) => setBasePath(res.data.base_path || ""))
			.catch((err) => console.error("Failed to fetch base path:", err));

		setTempBlurSettings(blurSettings);
		setSemanticGuideDraft(readStoredHintsEnabled());
		semanticApi
			.getGuiSettings()
			.then((cfg) => setSemanticDraftEnabled(cfg.enabled))
			.catch(() => setSemanticDraftEnabled(null));
	}, [open, blurSettings]);

	const handleSaveSettings = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!basePath.trim()) {
			showAlert({
				title: "Thiếu thông tin",
				message: "Đường dẫn tải xuống mặc định không được để trống.",
				type: "warning",
			});
			return;
		}
		try {
			setSavingSettings(true);
			await client.put("/api/downloads/base-path", {
				base_path: basePath.trim(),
			});

			if (
				semanticDraftEnabled !== null &&
				semanticDraftEnabled !== semanticEnabled
			) {
				await semanticApi.updateGuiSettings({
					enabled: semanticDraftEnabled,
					persist_to_env: true,
				});
				onSemanticEnabledChange(semanticDraftEnabled);
			}

			writeStoredHintsEnabled(semanticGuideDraft);

			if (tempBlurSettings) {
				updateSettings(tempBlurSettings);
			}

			toast.success("Đã lưu cài đặt hệ thống.");
			onOpenChange(false);
		} catch (err: unknown) {
			console.error("Failed to save base path settings:", err);
			const detail =
				typeof err === "object" &&
				err !== null &&
				"response" in err &&
				typeof (err as { response?: { data?: { detail?: unknown } } }).response
					?.data?.detail === "string"
					? (err as { response: { data: { detail: string } } }).response.data
							.detail
					: "Không thể cập nhật cài đặt đường dẫn tải xuống.";
			showAlert({
				title: "Lưu thất bại",
				message: detail,
				type: "error",
			});
		} finally {
			setSavingSettings(false);
		}
	};

	const safeTags = Array.isArray(allTags) ? allTags : [];
	const uniqueTagGroups = Array.from(
		new Set(safeTags.map((t) => t.group).filter(Boolean) as string[]),
	).sort();

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="sm:max-w-lg p-0 overflow-hidden gap-0">
				<DialogHeader className="border-b border-border px-6 py-4">
					<DialogTitle className="flex items-center gap-2 text-lg">
						<Settings className="size-5 text-primary" />
						<span>Cài đặt nhanh hệ thống</span>
					</DialogTitle>
					<DialogDescription>
						Thư mục tải mặc định, chế độ Livestream làm mờ bìa và bật/tắt Phòng
						đặc trưng.
					</DialogDescription>
				</DialogHeader>

				<form onSubmit={handleSaveSettings}>
					<div className="max-h-[60vh] space-y-5 overflow-y-auto px-6 py-5">
						{/* Default download path */}
						<div className="space-y-2">
							<Label
								htmlFor="global-base-path"
								className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
							>
								Thư mục tải xuống mặc định
							</Label>
							<Input
								id="global-base-path"
								type="text"
								value={basePath}
								onChange={(e) => setBasePath(sanitizeBasePath(e.target.value))}
								placeholder="Ví dụ: D:\Downloads\Manga"
								className="h-9 font-mono text-sm"
							/>
							<p className="flex items-start gap-1.5 text-xs text-muted-foreground">
								<Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
								<span>
									Thư mục lưu mặc định cho mọi tác vụ tải chương; hệ thống sẽ
									kiểm tra quyền ghi trước khi lưu.
								</span>
							</p>
						</div>

						<Separator />

						{/* Livestream Mode */}
						<div className="space-y-4">
							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="global-livestream-toggle"
										className="text-xs font-semibold uppercase tracking-wider"
									>
										Chế độ Livestream (Làm mờ bìa)
									</Label>
									<p className="text-xs text-muted-foreground">
										Tự động làm mờ bìa NSFW hoặc các thẻ đã chọn khi duyệt thư
										viện.
									</p>
								</div>
								<Switch
									id="global-livestream-toggle"
									checked={Boolean(tempBlurSettings?.enabled)}
									onCheckedChange={(checked) =>
										setTempBlurSettings((prev) =>
											prev ? { ...prev, enabled: checked } : null,
										)
									}
								/>
							</div>

							<CollapsiblePanel isOpen={Boolean(tempBlurSettings?.enabled)}>
								{tempBlurSettings && (
									<div className="space-y-4 border-l-2 border-border pl-4 pt-1">
										<div className="flex items-center justify-between gap-4 pb-2 border-b border-border/60">
											<div className="space-y-0.5">
												<Label
													htmlFor="global-hide-rating-toggle"
													className="text-xs font-semibold"
												>
													Ẩn điểm đánh giá cá nhân
												</Label>
												<p className="text-xs text-muted-foreground">
													Che điểm số cá nhân khi trình chiếu màn hình.
												</p>
											</div>
											<Switch
												id="global-hide-rating-toggle"
												checked={Boolean(tempBlurSettings.hideRating)}
												onCheckedChange={(checked) =>
													setTempBlurSettings((prev) =>
														prev ? { ...prev, hideRating: checked } : null,
													)
												}
											/>
										</div>

										<div className="space-y-2">
											<span className="block text-xs font-semibold text-muted-foreground">
												Phân loại nội dung cần làm mờ
											</span>
											<div className="flex flex-wrap gap-4">
												<div className="flex items-center gap-2">
													<Checkbox
														id="blur-suggestive"
														checked={tempBlurSettings.blurSuggestive}
														onCheckedChange={(checked) =>
															setTempBlurSettings((prev) =>
																prev
																	? {
																			...prev,
																			blurSuggestive: Boolean(checked),
																		}
																	: null,
															)
														}
													/>
													<Label htmlFor="blur-suggestive" className="text-xs">
														Suggestive
													</Label>
												</div>
												<div className="flex items-center gap-2">
													<Checkbox
														id="blur-erotica"
														checked={tempBlurSettings.blurErotica}
														onCheckedChange={(checked) =>
															setTempBlurSettings((prev) =>
																prev
																	? { ...prev, blurErotica: Boolean(checked) }
																	: null,
															)
														}
													/>
													<Label htmlFor="blur-erotica" className="text-xs">
														Erotica
													</Label>
												</div>
												<div className="flex items-center gap-2">
													<Checkbox
														id="blur-pornographic"
														checked={tempBlurSettings.blurPornographic}
														onCheckedChange={(checked) =>
															setTempBlurSettings((prev) =>
																prev
																	? {
																			...prev,
																			blurPornographic: Boolean(checked),
																		}
																	: null,
															)
														}
													/>
													<Label
														htmlFor="blur-pornographic"
														className="text-xs"
													>
														Pornographic
													</Label>
												</div>
											</div>
										</div>

										{uniqueTagGroups.length > 0 && (
											<div className="space-y-2">
												<span className="block text-xs font-semibold text-muted-foreground">
													Làm mờ cả nhóm thẻ
												</span>
												<div className="flex flex-wrap gap-1.5">
													{uniqueTagGroups.map((g) => {
														const groupLower = g.toLowerCase();
														const isSelected =
															tempBlurSettings.blurGroups.includes(groupLower);
														return (
															<Button
																type="button"
																key={groupLower}
																size="xs"
																variant={isSelected ? "default" : "outline"}
																onClick={() =>
																	setTempBlurSettings((prev) => {
																		if (!prev) return null;
																		const groups = isSelected
																			? prev.blurGroups.filter(
																					(x) => x !== groupLower,
																				)
																			: [...prev.blurGroups, groupLower];
																		return { ...prev, blurGroups: groups };
																	})
																}
															>
																{g}
															</Button>
														);
													})}
												</div>
											</div>
										)}

										{allTags.length > 0 && (
											<div className="space-y-1.5">
												<span className="block text-xs font-semibold text-muted-foreground">
													Làm mờ theo thẻ cụ thể
												</span>
												<GroupedTagSelector
													allTags={allTags}
													selectedTags={tempBlurSettings.blurTags}
													onChange={(tags) =>
														setTempBlurSettings((prev) =>
															prev ? { ...prev, blurTags: tags } : null,
														)
													}
													placeholder="Chọn thẻ cần làm mờ..."
												/>
											</div>
										)}
									</div>
								)}
							</CollapsiblePanel>
						</div>

						<Separator />

						{/* Semantic Lab */}
						<div className="space-y-3">
							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="global-semantic-toggle"
										className="text-xs font-semibold uppercase tracking-wider"
									>
										Phòng đặc trưng ngữ nghĩa (Semantic Lab)
									</Label>
									<p className="text-xs text-muted-foreground">
										Bật để hiển thị mục điều hướng và tinh tuyển/trích xuất trên
										GUI.
									</p>
								</div>
								<Switch
									id="global-semantic-toggle"
									checked={semanticDraftEnabled ?? semanticEnabled}
									disabled={semanticDraftEnabled === null}
									onCheckedChange={(checked) =>
										setSemanticDraftEnabled(checked)
									}
								/>
							</div>

							{(semanticDraftEnabled ?? semanticEnabled) && (
								<div className="space-y-2 pt-1">
									<div className="flex items-center justify-between gap-3">
										<Label
											htmlFor="global-semantic-guide-toggle"
											className="text-xs font-medium text-muted-foreground"
										>
											Hướng dẫn trực quan trên Phòng đặc trưng
										</Label>
										<Checkbox
											id="global-semantic-guide-toggle"
											checked={semanticGuideDraft}
											onCheckedChange={(checked) =>
												setSemanticGuideDraft(Boolean(checked))
											}
										/>
									</div>
									<NavLink
										to="/semantic-lab?tab=settings"
										onClick={() => onOpenChange(false)}
										className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
									>
										<span>Mở Cài đặt chi tiết Phòng đặc trưng →</span>
									</NavLink>
								</div>
							)}
						</div>
					</div>

					<DialogFooter className="flex-col-reverse gap-2 border-t border-border bg-muted/40 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
						<NavLink
							to="/settings"
							onClick={() => onOpenChange(false)}
							className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
						>
							<span>Trang Cài đặt đầy đủ</span>
							<ArrowUpRight className="size-3.5" />
						</NavLink>
						<div className="flex items-center justify-end gap-2">
							<Button
								type="button"
								variant="outline"
								onClick={() => onOpenChange(false)}
							>
								Hủy
							</Button>
							<Button type="submit" disabled={savingSettings}>
								<Save className="size-4" />
								<span>{savingSettings ? "Đang lưu..." : "Lưu cài đặt"}</span>
							</Button>
						</div>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
};
