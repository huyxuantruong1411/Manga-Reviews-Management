import {
	ArrowUpRight,
	Bell,
	EyeOff,
	FolderDown,
	Info,
	Keyboard,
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
import type { StreamModeRules } from "@/api/streamMode";
import { sanitizeBasePath } from "@/components/layout/GlobalSettingsDialog";
import { PageShell, StatusBadge } from "@/components/patterns";
import {
	readStoredHintsEnabled,
	writeStoredHintsEnabled,
} from "@/components/semantic/guide/useSemanticGuide";
import { StreamModeSettingsFields } from "@/components/settings/StreamModeSettingsFields";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useTheme } from "@/hooks/useTheme";
import {
	getDesktopNotificationPermission,
	isDesktopNotificationEnabled,
	setDesktopNotificationEnabled,
} from "@/services/notificationService";

export const SettingsPage: React.FC = () => {
	const { theme, setTheme } = useTheme();
	const { singleKeyShortcuts, setSingleKeyShortcuts } = useShortcuts();
	const {
		rules: streamRules,
		hideRating,
		saveStreamMode,
		tags: allTags,
	} = useMangaBlur();

	const [basePath, setBasePath] = useState("");
	const [loadingPath, setLoadingPath] = useState(true);
	const [savingPath, setSavingPath] = useState(false);

	const [streamDraft, setStreamDraft] = useState<StreamModeRules>(streamRules);
	const [hideRatingDraft, setHideRatingDraft] = useState<boolean>(hideRating);
	const [savingStream, setSavingStream] = useState(false);
	const [semanticEnabled, setSemanticEnabled] = useState<boolean | null>(null);
	const [savingSemantic, setSavingSemantic] = useState(false);
	const [guideHints, setGuideHints] = useState<boolean>(() =>
		readStoredHintsEnabled(),
	);
	const [desktopNotifEnabled, setDesktopNotifEnabled] = useState<boolean>(() =>
		isDesktopNotificationEnabled(),
	);
	const [notifPermission, setNotifPermission] = useState<
		NotificationPermission | "unsupported"
	>(() => getDesktopNotificationPermission());

	const handleToggleDesktopNotifications = async (next: boolean) => {
		const res = await setDesktopNotificationEnabled(next);
		setDesktopNotifEnabled(res.enabled);
		setNotifPermission(res.permission);
		if (next && res.permission === "denied") {
			toast.warning(
				"Trình duyệt đang chặn thông báo. Hãy bật lại quyền trong thanh địa chỉ.",
			);
		} else if (res.enabled) {
			toast.success("Đã bật thông báo desktop.");
		} else {
			toast.info("Đã tắt thông báo desktop.");
		}
	};

	useEffect(() => {
		setStreamDraft(streamRules);
	}, [streamRules]);

	useEffect(() => {
		setHideRatingDraft(hideRating);
	}, [hideRating]);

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

	const handleSaveStream = async () => {
		try {
			setSavingStream(true);
			await saveStreamMode(streamDraft, {
				hideRating: hideRatingDraft,
				reload: true,
			});
			toast.success("Đã lưu cấu hình Chế độ stream.");
		} catch {
			toast.error("Không thể lưu cấu hình Chế độ stream lên server.");
		} finally {
			setSavingStream(false);
		}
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

	return (
		<PageShell
			eyebrow="Hệ thống"
			icon={<Settings className="size-5" />}
			title="Cài Đặt Hệ Thống"
			description="Quản lý giao diện, chế độ stream che bìa trên server, đường dẫn lưu trữ và cấu hình các phân hệ mở rộng."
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

					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<Bell className="size-5 text-primary" aria-hidden="true" />
								<span>Thông báo Desktop</span>
							</CardTitle>
							<CardDescription>
								Chỉ xin quyền trình duyệt khi bạn chủ động bật công tắc này.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-3">
							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-desktop-notifications"
										className="font-semibold"
									>
										Bật thông báo trình duyệt khi tác vụ nền hoàn tất
									</Label>
									<p className="text-xs text-muted-foreground">
										Hiển thị thông báo hệ thống khi tải chapter hoặc quét OCR
										xong lúc tab đang chạy nền.
									</p>
								</div>
								<Switch
									id="settings-desktop-notifications"
									checked={desktopNotifEnabled}
									disabled={notifPermission === "unsupported"}
									onCheckedChange={(checked) =>
										void handleToggleDesktopNotifications(checked)
									}
								/>
							</div>
							{notifPermission === "denied" && (
								<div
									role="status"
									className="rounded-lg border border-warning-border bg-warning-subtle px-3 py-2 text-xs text-warning-foreground"
								>
									Trình duyệt đã từ chối quyền thông báo. Nhấp vào biểu tượng ổ
									khoá cạnh thanh địa chỉ → Quyền trang → Thông báo → Cho phép,
									sau đó tải lại trang.
								</div>
							)}
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<Keyboard className="size-5 text-primary" aria-hidden="true" />
								<span>Bàn phím &amp; Phím tắt</span>
							</CardTitle>
							<CardDescription>
								Tắt phím tắt một ký tự nếu bạn thường xuyên gõ nhanh hoặc dùng
								công nghệ hỗ trợ (WCAG 2.1.4).
							</CardDescription>
						</CardHeader>
						<CardContent>
							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-single-key-shortcuts"
										className="font-semibold"
									>
										Phím tắt một ký tự
									</Label>
									<p className="text-xs text-muted-foreground">
										Khi tắt, các phím đơn (<code>1</code>–<code>7</code>,{" "}
										<code>g t</code>, <code>?</code>, <code>/</code>) sẽ ngừng
										hoạt động. Các tổ hợp <code>Ctrl+K</code>,{" "}
										<code>Ctrl+S</code>, mũi tên và <code>Esc</code> vẫn dùng
										bình thường.
									</p>
								</div>
								<Switch
									id="settings-single-key-shortcuts"
									checked={singleKeyShortcuts}
									onCheckedChange={(checked) => {
										setSingleKeyShortcuts(checked);
										toast.success(
											checked
												? "Đã bật phím tắt một ký tự."
												: "Đã tắt phím tắt một ký tự.",
										);
									}}
								/>
							</div>
						</CardContent>
					</Card>
				</TabsContent>

				{/* Livestream / Stream Mode */}
				<TabsContent value="livestream" className="space-y-4">
					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<EyeOff className="size-5 text-primary" />
								<span>Chế độ Stream & Che bìa an toàn</span>
								<StatusBadge
									tone={streamRules.enabled ? "destructive" : "neutral"}
								>
									{streamRules.enabled ? "Đang BẬT" : "Đang TẮT"}
								</StatusBadge>
							</CardTitle>
							<CardDescription>
								Cấu hình lưu trực tiếp trên server: chặn URL gốc của bìa nhạy
								cảm, sinh ảnh trừu tượng lưới nhỏ và đồng bộ mọi tab đang mở.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-5">
							<StreamModeSettingsFields
								draft={streamDraft}
								onChange={setStreamDraft}
								hideRating={hideRatingDraft}
								onHideRatingChange={setHideRatingDraft}
								allTags={allTags}
								idPrefix="settings"
							/>

							<div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
								<p className="text-xs text-muted-foreground">
									Thay đổi sẽ tự đồng bộ và tải lại các tab đang mở.
								</p>
								<Button
									type="button"
									disabled={savingStream}
									onClick={() => void handleSaveStream()}
								>
									<Save className="size-4" aria-hidden="true" />
									<span>
										{savingStream
											? "Đang lưu..."
											: "Lưu cấu hình Chế độ stream"}
									</span>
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
							<form onSubmit={handleSavePath} className="max-w-xl space-y-4">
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
