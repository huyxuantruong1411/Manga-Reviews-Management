import {
	ArrowUpRight,
	EyeOff,
	FolderDown,
	Info,
	Microscope,
	Moon,
	Palette,
	Save,
	Settings,
	Sun,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import client from "@/api/client";
import { semanticApi } from "@/api/semantic";
import { sanitizeBasePath } from "@/components/layout/GlobalSettingsDialog";
import { PageShell, StatusBadge } from "@/components/patterns";
import {
	readStoredHintsEnabled,
	writeStoredHintsEnabled,
} from "@/components/semantic/guide/useSemanticGuide";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { GroupedTagSelector } from "@/components/ui/GroupedTagSelector";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type BlurSettings, useMangaBlur } from "@/hooks/useMangaBlur";
import { useTheme } from "@/hooks/useTheme";

export const SettingsPage: React.FC = () => {
	const { theme, setTheme } = useTheme();
	const {
		settings: blurSettings,
		updateSettings: updateBlurSettings,
		tags: allTags,
	} = useMangaBlur();

	const [basePath, setBasePath] = useState("");
	const [loadingPath, setLoadingPath] = useState(true);
	const [savingPath, setSavingPath] = useState(false);

	const [blurDraft, setBlurDraft] = useState<BlurSettings>(blurSettings);
	const [semanticEnabled, setSemanticEnabled] = useState<boolean | null>(null);
	const [savingSemantic, setSavingSemantic] = useState(false);
	const [guideHints, setGuideHints] = useState<boolean>(() =>
		readStoredHintsEnabled(),
	);

	useEffect(() => {
		setBlurDraft(blurSettings);
	}, [blurSettings]);

	useEffect(() => {
		let mounted = true;
		client
			.get("/api/downloads/base-path")
			.then((res) => {
				if (mounted) setBasePath(res.data.base_path || "");
			})
			.catch(() => {
				if (mounted) setBasePath("");
			})
			.finally(() => {
				if (mounted) setLoadingPath(false);
			});

		semanticApi
			.getGuiSettings()
			.then((cfg) => {
				if (mounted) setSemanticEnabled(cfg.enabled);
			})
			.catch(() => {
				if (mounted) setSemanticEnabled(null);
			});

		return () => {
			mounted = false;
		};
	}, []);

	const handleSavePath = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!basePath.trim()) {
			toast.warning("Đường dẫn tải xuống không được để trống.");
			return;
		}
		try {
			setSavingPath(true);
			await client.put("/api/downloads/base-path", {
				base_path: basePath.trim(),
			});
			toast.success("Đã cập nhật thư mục tải xuống mặc định.");
		} catch (err: unknown) {
			const detail =
				typeof err === "object" &&
				err !== null &&
				"response" in err &&
				typeof (err as { response?: { data?: { detail?: unknown } } }).response
					?.data?.detail === "string"
					? (err as { response: { data: { detail: string } } }).response.data
							.detail
					: "Không thể lưu đường dẫn tải xuống.";
			toast.error(detail);
		} finally {
			setSavingPath(false);
		}
	};

	const handleSaveBlur = () => {
		updateBlurSettings(blurDraft);
		toast.success("Đã lưu cấu hình Chế độ Livestream.");
	};

	const handleToggleSemantic = async (next: boolean) => {
		try {
			setSavingSemantic(true);
			await semanticApi.updateGuiSettings({
				enabled: next,
				persist_to_env: true,
			});
			setSemanticEnabled(next);
			window.dispatchEvent(new CustomEvent("semantic:config-changed"));
			toast.success(
				next ? "Đã bật Phòng đặc trưng." : "Đã tắt Phòng đặc trưng.",
			);
		} catch {
			toast.error("Không thể cập nhật trạng thái Phòng đặc trưng.");
		} finally {
			setSavingSemantic(false);
		}
	};

	const handleToggleHints = (next: boolean) => {
		setGuideHints(next);
		writeStoredHintsEnabled(next);
		toast.success(
			next ? "Đã bật gợi ý hướng dẫn trực quan." : "Đã ẩn gợi ý hướng dẫn.",
		);
	};

	const safeTags = Array.isArray(allTags) ? allTags : [];
	const uniqueTagGroups = Array.from(
		new Set(safeTags.map((t) => t.group).filter(Boolean) as string[]),
	).sort();

	return (
		<PageShell
			eyebrow="Hệ thống"
			icon={<Settings className="size-5" />}
			title="Cài Đặt Hệ Thống"
			description="Quản lý giao diện, chế độ Livestream làm mờ bìa, đường dẫn lưu trữ và cấu hình các phân hệ mở rộng."
			actions={
				<Button type="button" variant="outline" asChild>
					<Link to="/design-system">
						<Palette className="size-4" />
						<span>Design System</span>
					</Link>
				</Button>
			}
		>
			<Tabs defaultValue="appearance" className="space-y-6">
				<TabsList className="flex-wrap">
					<TabsTrigger value="appearance">Giao diện</TabsTrigger>
					<TabsTrigger value="livestream">Hiển thị & Livestream</TabsTrigger>
					<TabsTrigger value="storage">Lưu trữ & Tải xuống</TabsTrigger>
					<TabsTrigger value="semantic">Phòng đặc trưng</TabsTrigger>
				</TabsList>

				{/* Appearance */}
				<TabsContent value="appearance" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle>Chủ đề màu sắc</CardTitle>
							<CardDescription>
								Tất cả màu sắc đạt độ tương phản tối thiểu chuẩn WCAG 2.2 AA.
							</CardDescription>
						</CardHeader>
						<CardContent className="grid max-w-2xl gap-3 sm:grid-cols-2">
							<Button
								type="button"
								variant="outline"
								aria-pressed={theme === "dark"}
								onClick={() => setTheme("dark")}
								className={
									theme === "dark"
										? "h-auto justify-start gap-3.5 rounded-xl border-2 border-primary bg-primary/10 p-4 text-left whitespace-normal text-foreground hover:bg-primary/15"
										: "h-auto justify-start gap-3.5 rounded-xl p-4 text-left whitespace-normal text-foreground hover:bg-muted/60"
								}
							>
								<div
									className={
										theme === "dark"
											? "flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"
											: "flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"
									}
								>
									<Moon className="size-5" />
								</div>
								<div className="min-w-0 flex-1">
									<div className="font-heading text-sm font-bold text-foreground">
										Giao diện Tối (Khuyến nghị)
									</div>
									<div className="mt-0.5 text-xs font-normal text-muted-foreground">
										Nền charcoal dịu mắt khi đọc manga và làm việc dài giờ.
									</div>
								</div>
							</Button>
							<Button
								type="button"
								variant="outline"
								aria-pressed={theme === "light"}
								onClick={() => setTheme("light")}
								className={
									theme === "light"
										? "h-auto justify-start gap-3.5 rounded-xl border-2 border-primary bg-primary/10 p-4 text-left whitespace-normal text-foreground hover:bg-primary/15"
										: "h-auto justify-start gap-3.5 rounded-xl p-4 text-left whitespace-normal text-foreground hover:bg-muted/60"
								}
							>
								<div
									className={
										theme === "light"
											? "flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"
											: "flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"
									}
								>
									<Sun className="size-5" />
								</div>
								<div className="min-w-0 flex-1">
									<div className="font-heading text-sm font-bold text-foreground">
										Giao diện Sáng
									</div>
									<div className="mt-0.5 text-xs font-normal text-muted-foreground">
										Nền sáng rõ nét cho môi trường nhiều ánh sáng.
									</div>
								</div>
							</Button>
						</CardContent>
					</Card>
				</TabsContent>

				{/* Livestream / Blur */}
				<TabsContent value="livestream" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<EyeOff className="size-5 text-primary" />
								<span>Chế độ Livestream & Làm mờ bìa</span>
							</CardTitle>
							<CardDescription>
								Tự động ẩn điểm số và làm mờ các bìa nhạy cảm theo phân loại
								hoặc danh sách thẻ.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-5">
							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-blur-enabled"
										className="font-semibold"
									>
										Kích hoạt làm mờ bìa
									</Label>
									<p className="text-xs text-muted-foreground">
										Áp dụng ngay trên lưới Thư viện và các trang liên quan.
									</p>
								</div>
								<Switch
									id="settings-blur-enabled"
									checked={blurDraft.enabled}
									onCheckedChange={(checked) =>
										setBlurDraft((prev) => ({ ...prev, enabled: checked }))
									}
								/>
							</div>

							<Separator />

							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-hide-rating"
										className="font-semibold"
									>
										Ẩn điểm đánh giá cá nhân
									</Label>
									<p className="text-xs text-muted-foreground">
										Không hiển thị điểm số cá nhân khi chia sẻ màn hình.
									</p>
								</div>
								<Switch
									id="settings-hide-rating"
									checked={blurDraft.hideRating}
									disabled={!blurDraft.enabled}
									onCheckedChange={(checked) =>
										setBlurDraft((prev) => ({ ...prev, hideRating: checked }))
									}
								/>
							</div>

							<div className="space-y-2">
								<span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
									Phân loại nội dung cần làm mờ
								</span>
								<div className="flex flex-wrap gap-5">
									<div className="flex items-center gap-2">
										<Checkbox
											id="settings-blur-suggestive"
											checked={blurDraft.blurSuggestive}
											disabled={!blurDraft.enabled}
											onCheckedChange={(checked) =>
												setBlurDraft((prev) => ({
													...prev,
													blurSuggestive: Boolean(checked),
												}))
											}
										/>
										<Label htmlFor="settings-blur-suggestive">Suggestive</Label>
									</div>
									<div className="flex items-center gap-2">
										<Checkbox
											id="settings-blur-erotica"
											checked={blurDraft.blurErotica}
											disabled={!blurDraft.enabled}
											onCheckedChange={(checked) =>
												setBlurDraft((prev) => ({
													...prev,
													blurErotica: Boolean(checked),
												}))
											}
										/>
										<Label htmlFor="settings-blur-erotica">Erotica</Label>
									</div>
									<div className="flex items-center gap-2">
										<Checkbox
											id="settings-blur-pornographic"
											checked={blurDraft.blurPornographic}
											disabled={!blurDraft.enabled}
											onCheckedChange={(checked) =>
												setBlurDraft((prev) => ({
													...prev,
													blurPornographic: Boolean(checked),
												}))
											}
										/>
										<Label htmlFor="settings-blur-pornographic">
											Pornographic
										</Label>
									</div>
								</div>
							</div>

							{uniqueTagGroups.length > 0 && (
								<div className="space-y-2">
									<span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
										Làm mờ theo nhóm thẻ
									</span>
									<div className="flex flex-wrap gap-2">
										{uniqueTagGroups.map((g) => {
											const lower = g.toLowerCase();
											const selected = blurDraft.blurGroups.includes(lower);
											return (
												<Button
													key={lower}
													type="button"
													size="xs"
													disabled={!blurDraft.enabled}
													variant={selected ? "default" : "outline"}
													onClick={() =>
														setBlurDraft((prev) => ({
															...prev,
															blurGroups: selected
																? prev.blurGroups.filter((x) => x !== lower)
																: [...prev.blurGroups, lower],
														}))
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
								<div className="space-y-2 max-w-lg">
									<span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
										Làm mờ theo thẻ cụ thể
									</span>
									<GroupedTagSelector
										allTags={allTags}
										selectedTags={blurDraft.blurTags}
										onChange={(tags) =>
											setBlurDraft((prev) => ({ ...prev, blurTags: tags }))
										}
										placeholder="Chọn thẻ cần làm mờ..."
									/>
								</div>
							)}

							<div className="pt-2">
								<Button type="button" onClick={handleSaveBlur}>
									<Save className="size-4" />
									<span>Lưu cấu hình Livestream</span>
								</Button>
							</div>
						</CardContent>
					</Card>
				</TabsContent>

				{/* Storage & Downloads */}
				<TabsContent value="storage" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<FolderDown className="size-5 text-primary" />
								<span>Thư mục tải xuống mặc định</span>
							</CardTitle>
							<CardDescription>
								Đường dẫn cục bộ lưu các chương manga tải từ MangaDex /
								MangaFire / Comix.
							</CardDescription>
						</CardHeader>
						<CardContent>
							<form onSubmit={handleSavePath} className="space-y-4 max-w-xl">
								<div className="space-y-2">
									<Label htmlFor="settings-base-path">Đường dẫn gốc</Label>
									<Input
										id="settings-base-path"
										value={basePath}
										disabled={loadingPath}
										onChange={(e) =>
											setBasePath(sanitizeBasePath(e.target.value))
										}
										placeholder="Ví dụ: D:\Downloads\Manga"
										className="h-9 font-mono"
									/>
									<p className="flex items-start gap-1.5 text-xs text-muted-foreground">
										<Info className="mt-0.5 size-3.5 shrink-0 text-primary" />
										<span>
											Hệ thống sẽ kiểm tra quyền ghi trên ổ đĩa trước khi lưu
											thay đổi.
										</span>
									</p>
								</div>
								<Button type="submit" disabled={savingPath || loadingPath}>
									<Save className="size-4" />
									<span>
										{savingPath ? "Đang lưu..." : "Lưu đường dẫn tải xuống"}
									</span>
								</Button>
							</form>
						</CardContent>
					</Card>
				</TabsContent>

				{/* Semantic Lab */}
				<TabsContent value="semantic" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<Microscope className="size-5 text-primary" />
								<span>Phòng đặc trưng ngữ nghĩa (Semantic Lab)</span>
								{semanticEnabled !== null && (
									<StatusBadge tone={semanticEnabled ? "success" : "neutral"}>
										{semanticEnabled ? "Đang bật" : "Đang tắt"}
									</StatusBadge>
								)}
							</CardTitle>
							<CardDescription>
								Điều khiển hiển thị phân hệ trích xuất đặc trưng 41 bước,
								Auto-Pipeline ARQ và trợ giúp tương tác.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-5">
							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-semantic-enabled"
										className="font-semibold"
									>
										Bật Phòng đặc trưng trên giao diện
									</Label>
									<p className="text-xs text-muted-foreground">
										Hiển thị mục điều hướng Phòng đặc trưng và lưu vào cấu hình
										môi trường cục bộ.
									</p>
								</div>
								<Switch
									id="settings-semantic-enabled"
									checked={Boolean(semanticEnabled)}
									disabled={semanticEnabled === null || savingSemantic}
									onCheckedChange={handleToggleSemantic}
								/>
							</div>

							<Separator />

							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-semantic-hints"
										className="font-semibold"
									>
										Hướng dẫn trực quan trên Phòng đặc trưng
									</Label>
									<p className="text-xs text-muted-foreground">
										Hiển thị banner hướng dẫn và ghim trợ giúp theo từng tab.
									</p>
								</div>
								<Switch
									id="settings-semantic-hints"
									checked={guideHints}
									onCheckedChange={handleToggleHints}
								/>
							</div>

							{semanticEnabled && (
								<div className="pt-1">
									<Button type="button" variant="outline" asChild>
										<Link to="/semantic-lab?tab=settings">
											<span>Mở Cài đặt chi tiết Phòng đặc trưng</span>
											<ArrowUpRight className="size-4" />
										</Link>
									</Button>
								</div>
							)}
						</CardContent>
					</Card>
				</TabsContent>
			</Tabs>
		</PageShell>
	);
};

export default SettingsPage;
