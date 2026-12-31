import {
	ArrowUpRight,
	Image as ImageIcon,
	Info,
	LayoutGrid,
	Monitor,
	Moon,
	Palette,
	Rows3,
	Save,
	Settings,
	Sparkles,
	Sun,
} from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { toast } from "sonner";
import client from "@/api/client";
import { semanticApi } from "@/api/semantic";
import type { StreamModeRules } from "@/api/streamMode";
import {
	readStoredHintsEnabled,
	writeStoredHintsEnabled,
} from "@/components/semantic/guide/useSemanticGuide";
import { StreamModeSettingsFields } from "@/components/settings/StreamModeSettingsFields";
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
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useAlert } from "@/hooks/useAlert";
import {
	type AppearanceLayout,
	type AppearanceMode,
	type AppearancePalette,
	LAYOUT_OPTIONS,
	PALETTE_OPTIONS,
	useAppearance,
} from "@/hooks/useAppearance";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { applyWithReveal, getEventOrigin } from "@/lib/applyWithReveal";
import { openThemePicker } from "@/lib/themePicker";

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

function serializeRules(rules: StreamModeRules): string {
	return JSON.stringify({
		enabled: Boolean(rules.enabled),
		levels: {
			suggestive: rules.levels.suggestive,
			erotica: rules.levels.erotica,
			pornographic: rules.levels.pornographic,
			unknown: rules.levels.unknown,
		},
		strengths: {
			suggestive: rules.strengths.suggestive,
			erotica: rules.strengths.erotica,
			pornographic: rules.strengths.pornographic,
			unknown: rules.strengths.unknown,
		},
		tag_ids: [...rules.tag_ids].sort(),
		tag_groups: [...rules.tag_groups].sort(),
		tag_level: rules.tag_level,
		tag_strength: rules.tag_strength,
		style: rules.style,
		mute_skin: Boolean(rules.mute_skin),
	});
}

export const GlobalSettingsDialog: React.FC<GlobalSettingsDialogProps> = ({
	open,
	onOpenChange,
	semanticEnabled,
	onSemanticEnabledChange,
}) => {
	const { showAlert } = useAlert();
	const {
		mode,
		palette,
		layout,
		singleKeyShortcuts,
		resolvedMotion,
		setMode,
		setPalette,
		setLayout,
	} = useAppearance();
	const {
		rules: streamRules,
		loaded: streamLoaded,
		hideRating,
		saveStreamMode,
		setHideRating,
		tags: allTags,
	} = useMangaBlur();

	const [basePath, setBasePath] = useState("");
	const initialBasePathRef = useRef("");
	const [savingSettings, setSavingSettings] = useState(false);
	const [semanticDraftEnabled, setSemanticDraftEnabled] = useState<
		boolean | null
	>(null);
	const [semanticGuideDraft, setSemanticGuideDraft] = useState<boolean>(() =>
		readStoredHintsEnabled(),
	);
	const [streamDraft, setStreamDraft] = useState<StreamModeRules>(streamRules);
	const [hideRatingDraft, setHideRatingDraft] = useState<boolean>(hideRating);
	const wasOpenRef = useRef(false);
	const syncedLoadedOnOpenRef = useRef(false);

	useEffect(() => {
		const justOpened = open && !wasOpenRef.current;
		wasOpenRef.current = open;
		if (!justOpened) return;

		syncedLoadedOnOpenRef.current = streamLoaded;
		client
			.get("/api/downloads/base-path")
			.then((res) => {
				const fetched = res.data.base_path || "";
				initialBasePathRef.current = fetched;
				setBasePath(fetched);
			})
			.catch((err) => console.error("Failed to fetch base path:", err));

		setStreamDraft(streamRules);
		setHideRatingDraft(hideRating);
		setSemanticGuideDraft(readStoredHintsEnabled());
		semanticApi
			.getGuiSettings()
			.then((cfg) => setSemanticDraftEnabled(cfg.enabled))
			.catch(() => setSemanticDraftEnabled(null));
	}, [open, streamLoaded, streamRules, hideRating]);

	useEffect(() => {
		if (!open || syncedLoadedOnOpenRef.current || !streamLoaded) return;
		syncedLoadedOnOpenRef.current = true;
		setStreamDraft(streamRules);
	}, [open, streamLoaded, streamRules]);

	const handleSaveSettings = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedPath = basePath.trim();
		const pathChanged = trimmedPath !== initialBasePathRef.current.trim();
		if (pathChanged && !trimmedPath) {
			showAlert({
				title: "Thiếu thông tin",
				message: "Đường dẫn tải xuống mặc định không được để trống.",
				type: "warning",
			});
			return;
		}
		try {
			setSavingSettings(true);
			if (pathChanged && trimmedPath) {
				await client.put("/api/downloads/base-path", {
					base_path: trimmedPath,
				});
				initialBasePathRef.current = trimmedPath;
			}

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
			if (hideRatingDraft !== hideRating) {
				setHideRating(hideRatingDraft);
			}

			const rulesChanged =
				serializeRules(streamDraft) !== serializeRules(streamRules);
			if (rulesChanged) {
				toast.success("Đang áp dụng chế độ stream và tải lại trang...");
				await saveStreamMode(streamDraft, {
					hideRating: hideRatingDraft,
					reload: true,
				});
				return;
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
					: "Không thể cập nhật cài đặt hệ thống.";
			showAlert({
				title: "Lưu thất bại",
				message: detail,
				type: "error",
			});
		} finally {
			setSavingSettings(false);
		}
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl lg:max-w-5xl">
				<DialogHeader className="shrink-0 border-b border-border bg-card/60 px-5 py-4 pr-12 sm:px-6 sm:pr-12">
					<div className="flex items-start gap-3">
						<div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
							<Settings className="size-5" aria-hidden="true" />
						</div>
						<div className="min-w-0 space-y-1">
							<DialogTitle className="text-lg font-bold tracking-tight">
								Cài đặt nhanh hệ thống
							</DialogTitle>
							<DialogDescription>
								Thư mục tải mặc định, Phòng đặc trưng và chế độ stream che bìa
								trên server.
							</DialogDescription>
						</div>
					</div>
				</DialogHeader>

				<form
					onSubmit={handleSaveSettings}
					className="flex min-h-0 flex-1 flex-col overflow-hidden"
				>
					<div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
						{/* Compact Appearance & Theme Picker */}
						<div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex items-center gap-2">
									<Palette
										className="size-4 shrink-0 text-primary"
										aria-hidden="true"
									/>
									<span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
										Giao diện &amp; Bộ màu
									</span>
								</div>
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() => {
										onOpenChange(false);
										openThemePicker();
									}}
									className="gap-1.5"
								>
									<Palette className="size-3.5" aria-hidden="true" />
									<span>Mở bộ chọn nhanh</span>
									{singleKeyShortcuts && <Kbd>Shift+T</Kbd>}
								</Button>
							</div>
							<div className="flex flex-wrap items-center gap-3">
								<div
									role="group"
									aria-label="Chế độ sáng tối"
									className="flex flex-wrap items-center gap-1.5"
								>
									{(
										[
											{ id: "system", label: "Theo hệ thống", icon: Monitor },
											{ id: "light", label: "Sáng", icon: Sun },
											{ id: "dark", label: "Tối", icon: Moon },
										] as const
									).map((opt) => {
										const Icon = opt.icon;
										const active = mode === opt.id;
										return (
											<Button
												key={opt.id}
												type="button"
												size="xs"
												variant={active ? "default" : "outline"}
												aria-pressed={active}
												onClick={(e) => {
													const { x, y } = getEventOrigin(e);
													void applyWithReveal(
														() => setMode(opt.id as AppearanceMode),
														x,
														y,
														resolvedMotion,
													);
												}}
												className="gap-1"
											>
												<Icon className="size-3" aria-hidden="true" />
												<span>{opt.label}</span>
											</Button>
										);
									})}
								</div>
								<Separator
									orientation="vertical"
									className="hidden h-5 sm:block"
								/>
								<div
									role="group"
									aria-label="Bộ màu giao diện"
									className="flex flex-wrap items-center gap-1.5"
								>
									{PALETTE_OPTIONS.map((opt) => {
										const active = palette === opt.id;
										return (
											<Button
												key={opt.id}
												type="button"
												size="xs"
												variant={active ? "secondary" : "outline"}
												aria-pressed={active}
												onClick={(e) => {
													const { x, y } = getEventOrigin(e);
													void applyWithReveal(
														() => setPalette(opt.id as AppearancePalette),
														x,
														y,
														resolvedMotion,
													);
												}}
												className={
													active
														? "gap-1.5 border-primary ring-1 ring-primary/40"
														: "gap-1.5"
												}
											>
												<span
													data-swatch-palette={opt.id}
													aria-hidden="true"
													className="swatch-accent inline-block size-2.5 shrink-0 rounded-full border border-border"
												/>
												<span>{opt.label}</span>
											</Button>
										);
									})}
								</div>
							</div>
							<div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5">
								<span className="text-xs font-medium text-muted-foreground">
									Kiểu hiển thị:
								</span>
								<div
									role="group"
									aria-label="Kiểu hiển thị"
									className="flex flex-wrap items-center gap-1.5"
								>
									{LAYOUT_OPTIONS.map((opt) => {
										const active = layout === opt.id;
										const Icon =
											opt.id === "mangadex"
												? ImageIcon
												: opt.id === "cinematic"
													? Sparkles
													: opt.id === "compact"
														? Rows3
														: LayoutGrid;
										return (
											<Button
												key={opt.id}
												type="button"
												size="xs"
												variant={active ? "secondary" : "outline"}
												aria-pressed={active}
												title={opt.description}
												onClick={() => {
													void applyWithReveal(
														() => setLayout(opt.id as AppearanceLayout),
														undefined,
														undefined,
														resolvedMotion,
													);
												}}
												className={
													active
														? "gap-1.5 border-primary ring-1 ring-primary/40"
														: "gap-1.5"
												}
											>
												<Icon className="size-3" aria-hidden="true" />
												<span>{opt.label}</span>
											</Button>
										);
									})}
								</div>
							</div>
						</div>

						{/* Top System Bento Row */}
						<div className="grid gap-4 md:grid-cols-2">
							{/* Default download path */}
							<div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-4">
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
									onChange={(e) =>
										setBasePath(sanitizeBasePath(e.target.value))
									}
									placeholder="Ví dụ: D:\Downloads\Manga"
									className="h-9 font-mono text-sm"
								/>
								<p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
									<Info
										className="mt-0.5 size-3.5 shrink-0 text-primary"
										aria-hidden="true"
									/>
									<span>
										Thư mục lưu mặc định cho tác vụ tải chương; kiểm tra quyền
										ghi trước khi lưu.
									</span>
								</p>
							</div>

							{/* Semantic Lab */}
							<div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
								<div className="flex items-start justify-between gap-4">
									<div className="min-w-0 space-y-1">
										<Label
											htmlFor="global-semantic-toggle"
											className="text-xs font-semibold uppercase tracking-wider"
										>
											Phòng đặc trưng ngữ nghĩa (Semantic Lab)
										</Label>
										<p className="text-xs leading-relaxed text-muted-foreground">
											Hiển thị mục điều hướng và công cụ tinh tuyển/trích xuất
											trên GUI.
										</p>
									</div>
									<Switch
										id="global-semantic-toggle"
										checked={semanticDraftEnabled ?? semanticEnabled}
										disabled={semanticDraftEnabled === null}
										onCheckedChange={(checked) =>
											setSemanticDraftEnabled(checked)
										}
										className="mt-0.5 shrink-0"
									/>
								</div>

								{(semanticDraftEnabled ?? semanticEnabled) && (
									<div className="space-y-2 border-t border-border/70 pt-2.5">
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

						<Separator />

						{/* Stream Mode Studio */}
						<div className="space-y-3.5">
							<span className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">
								Chế độ Stream &amp; Che bìa an toàn
							</span>
							<StreamModeSettingsFields
								draft={streamDraft}
								onChange={setStreamDraft}
								hideRating={hideRatingDraft}
								onHideRatingChange={setHideRatingDraft}
								allTags={allTags}
								idPrefix="global"
							/>
						</div>
					</div>

					<DialogFooter className="mx-0 mb-0 shrink-0 flex-col-reverse gap-2 border-t border-border bg-muted/40 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
						<NavLink
							to="/settings"
							onClick={() => onOpenChange(false)}
							className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
						>
							<span>Trang Cài đặt đầy đủ</span>
							<ArrowUpRight className="size-3.5" aria-hidden="true" />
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
								<Save className="size-4" aria-hidden="true" />
								<span>{savingSettings ? "Đang lưu..." : "Lưu cài đặt"}</span>
							</Button>
						</div>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
};
