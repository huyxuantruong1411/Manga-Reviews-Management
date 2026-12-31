import {
	ArrowUpRight,
	Bell,
	BookOpen,
	EyeOff,
	FolderDown,
	Info,
	Keyboard,
	LayoutGrid,
	Microscope,
	Monitor,
	Moon,
	Palette,
	Save,
	Settings,
	Sparkles,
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
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	type AppearanceLayout,
	type AppearanceMode,
	type AppearancePalette,
	LAYOUT_OPTIONS,
	type MotionLevel,
	PALETTE_OPTIONS,
	type ReaderTransition,
	useAppearance,
} from "@/hooks/useAppearance";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { useShortcuts } from "@/hooks/useShortcuts";
import { applyWithReveal, getEventOrigin } from "@/lib/applyWithReveal";
import { openThemePicker } from "@/lib/themePicker";
import {
	getDesktopNotificationPermission,
	isDesktopNotificationEnabled,
	setDesktopNotificationEnabled,
} from "@/services/notificationService";

export const SettingsPage: React.FC = () => {
	const {
		mode,
		palette,
		layout,
		motion,
		readerTransition,
		effects,
		resolvedMotion,
		setMode,
		setPalette,
		setLayout,
		setMotion,
		setReaderTransition,
		setEffects,
	} = useAppearance();
	const { singleKeyShortcuts, setSingleKeyShortcuts } = useShortcuts();
	const [motionDemoKey, setMotionDemoKey] = useState(0);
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
							<CardTitle>Chế độ hiển thị</CardTitle>
							<CardDescription>
								Chọn Sáng, Tối hoặc tự động đồng bộ theo hệ điều hành.
							</CardDescription>
						</CardHeader>
						<CardContent>
							<div
								role="group"
								aria-label="Chế độ hiển thị"
								className="grid max-w-2xl gap-2.5 sm:grid-cols-3"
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
											className="h-11 justify-center gap-2 rounded-xl"
										>
											<Icon className="size-4" aria-hidden="true" />
											<span>{opt.label}</span>
										</Button>
									);
								})}
							</div>
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<div className="flex flex-wrap items-start justify-between gap-3">
								<div className="space-y-1.5">
									<CardTitle>Bộ màu</CardTitle>
									<CardDescription>
										Tất cả 10 tổ hợp bộ màu (5 bộ × sáng/tối) đều đạt chuẩn
										tương phản WCAG AA. Nhấn chọn trực tiếp bên dưới hoặc mở bộ
										chọn nhanh.
									</CardDescription>
								</div>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={openThemePicker}
									className="shrink-0 gap-1.5"
								>
									<Palette className="size-4" aria-hidden="true" />
									<span>Bộ chọn nhanh</span>
									{singleKeyShortcuts && <Kbd>Shift+T</Kbd>}
								</Button>
							</div>
						</CardHeader>
						<CardContent>
							<RadioGroup
								value={palette}
								onValueChange={(val) => {
									const { x, y } = getEventOrigin();
									void applyWithReveal(
										() => setPalette(val as AppearancePalette),
										x,
										y,
										resolvedMotion,
									);
								}}
								aria-label="Chọn bộ màu"
								className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
							>
								{PALETTE_OPTIONS.map((opt) => {
									const active = palette === opt.id;
									return (
										<label
											key={opt.id}
											htmlFor={`palette-${opt.id}`}
											className={
												active
													? "flex cursor-pointer flex-col gap-2 rounded-xl border-2 border-primary bg-primary/5 p-3 transition-colors"
													: "flex cursor-pointer flex-col gap-2 rounded-xl border border-border bg-card p-3 transition-colors hover:bg-muted/40"
											}
										>
											<div
												data-swatch-palette={opt.id}
												aria-hidden="true"
												className="swatch-card-preview flex h-14 flex-col justify-between rounded-lg border border-border/60 p-2"
											>
												<div className="flex items-center justify-between gap-1">
													<span className="swatch-surface h-2.5 w-10 rounded-sm border border-border/40" />
													<span className="swatch-accent h-3 w-5 rounded-full" />
												</div>
												<div className="flex gap-1">
													<span className="swatch-muted h-2 flex-1 rounded-sm" />
													<span className="swatch-muted h-2 w-6 rounded-sm" />
												</div>
											</div>
											<div className="flex items-start gap-2">
												<RadioGroupItem
													id={`palette-${opt.id}`}
													value={opt.id}
													className="mt-0.5"
												/>
												<div className="min-w-0">
													<div className="font-heading text-sm font-bold text-foreground">
														{opt.label}
													</div>
													<p className="text-xs leading-snug text-muted-foreground">
														{opt.description}
													</p>
												</div>
											</div>
										</label>
									);
								})}
							</RadioGroup>
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<LayoutGrid
									className="size-5 text-primary"
									aria-hidden="true"
								/>
								<span>Kiểu hiển thị trang</span>
							</CardTitle>
							<CardDescription>
								Chọn bố cục trình bày trang chi tiết manga (banner ảnh bìa mờ
								kiểu MangaDex, thẻ kính tạp chí, hoặc gọn nhẹ).
							</CardDescription>
						</CardHeader>
						<CardContent>
							<RadioGroup
								value={layout}
								onValueChange={(val) => {
									void applyWithReveal(
										() => setLayout(val as AppearanceLayout),
										undefined,
										undefined,
										resolvedMotion,
									);
								}}
								aria-label="Chọn kiểu hiển thị"
								className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
							>
								{LAYOUT_OPTIONS.map((opt) => {
									const active = layout === opt.id;
									return (
										<label
											key={opt.id}
											htmlFor={`layout-${opt.id}`}
											className={
												active
													? "flex cursor-pointer flex-col gap-2.5 rounded-xl border-2 border-primary bg-primary/5 p-3 transition-colors"
													: "flex cursor-pointer flex-col gap-2.5 rounded-xl border border-border bg-card p-3 transition-colors hover:bg-muted/40"
											}
										>
											<div
												aria-hidden="true"
												className="relative h-16 overflow-hidden rounded-lg border border-border/70 bg-muted/40 p-2"
											>
												{opt.id === "mangadex" && (
													<>
														<div className="absolute inset-x-0 top-0 h-8 bg-gradient-to-r from-primary/35 via-primary/20 to-muted" />
														<div className="relative flex h-full items-center gap-2 pt-1">
															<span className="h-11 w-8 shrink-0 rounded bg-primary/55 shadow-sm ring-2 ring-card" />
															<div className="flex-1 space-y-1.5">
																<span className="block h-2 w-4/5 rounded-sm bg-foreground/80" />
																<span className="block h-1.5 w-3/5 rounded-sm bg-muted-foreground/45" />
																<span className="block h-2 w-2/5 rounded-sm bg-primary/60" />
															</div>
														</div>
													</>
												)}
												{opt.id === "cinematic" && (
													<>
														<div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-card/70 to-muted" />
														<div className="relative flex h-full items-center gap-2">
															<span className="h-11 w-8 shrink-0 rounded-md bg-primary/45 shadow-md ring-1 ring-border" />
															<div className="flex-1 space-y-1.5 rounded-md border border-border/50 bg-background/60 p-1.5 backdrop-blur-xs">
																<span className="block h-2 w-3/4 rounded-sm bg-foreground/75" />
																<span className="block h-1.5 w-1/2 rounded-sm bg-muted-foreground/50" />
															</div>
														</div>
													</>
												)}
												{opt.id === "compact" && (
													<div className="flex h-full items-center gap-2">
														<span className="h-9 w-6 shrink-0 rounded-sm bg-primary/45" />
														<div className="flex-1 space-y-1.5">
															<span className="block h-2 w-2/3 rounded-sm bg-foreground/75" />
															<div className="flex gap-1">
																<span className="h-1.5 w-8 rounded-full bg-muted-foreground/40" />
																<span className="h-1.5 w-8 rounded-full bg-muted-foreground/40" />
																<span className="h-1.5 w-6 rounded-full bg-primary/50" />
															</div>
														</div>
													</div>
												)}
												{opt.id === "classic" && (
													<div className="flex h-full items-center gap-2">
														<span className="h-12 w-8 shrink-0 rounded-md bg-primary/45" />
														<div className="flex-1 space-y-1.5">
															<span className="block h-2 w-4/5 rounded-sm bg-foreground/75" />
															<span className="block h-1.5 w-3/5 rounded-sm bg-muted-foreground/40" />
															<div className="flex gap-1 pt-0.5">
																<span className="h-2.5 w-9 rounded bg-primary/60" />
																<span className="h-2.5 w-7 rounded bg-muted" />
															</div>
														</div>
													</div>
												)}
											</div>
											<div className="flex items-start gap-2">
												<RadioGroupItem
													id={`layout-${opt.id}`}
													value={opt.id}
													className="mt-0.5"
												/>
												<div className="min-w-0">
													<div className="font-heading text-sm font-bold text-foreground">
														{opt.label}
													</div>
													<p className="text-xs leading-snug text-muted-foreground">
														{opt.description}
													</p>
												</div>
											</div>
										</label>
									);
								})}
							</RadioGroup>
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle className="flex items-center gap-2">
								<Sparkles className="size-5 text-primary" aria-hidden="true" />
								<span>Chuyển động &amp; Hiệu ứng</span>
							</CardTitle>
							<CardDescription>
								Spinner trạng thái luôn quay ở mọi mức để báo hệ thống đang xử
								lý.
							</CardDescription>
						</CardHeader>
						<CardContent className="space-y-5">
							<div className="space-y-2">
								<Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
									Mức chuyển động
								</Label>
								<div className="flex flex-wrap gap-2">
									{(
										[
											{ id: "system", label: "Theo hệ thống" },
											{ id: "full", label: "Đầy đủ" },
											{ id: "subtle", label: "Nhẹ" },
											{ id: "off", label: "Tắt" },
										] as const
									).map((opt) => (
										<Button
											key={opt.id}
											type="button"
											size="sm"
											variant={motion === opt.id ? "default" : "outline"}
											aria-pressed={motion === opt.id}
											onClick={() => {
												setMotion(opt.id as MotionLevel);
												setMotionDemoKey((k) => k + 1);
											}}
										>
											{opt.label}
										</Button>
									))}
								</div>
								<div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-3">
									<div
										key={motionDemoKey}
										className={
											resolvedMotion === "full"
												? "ux-motion-demo-full text-xs font-medium text-foreground"
												: resolvedMotion === "subtle"
													? "ux-motion-demo-subtle text-xs font-medium text-foreground"
													: "text-xs font-medium text-foreground"
										}
									>
										Mẫu xem thử: mức hiện tại là{" "}
										<strong>{resolvedMotion}</strong>
									</div>
									<Button
										type="button"
										variant="ghost"
										size="xs"
										onClick={() => setMotionDemoKey((k) => k + 1)}
									>
										Chạy thử
									</Button>
								</div>
							</div>

							<Separator />

							<div className="space-y-2">
								<Label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
									<BookOpen className="size-3.5" aria-hidden="true" />
									<span>Chuyển trang trình đọc</span>
								</Label>
								<div className="flex flex-wrap gap-2">
									{(
										[
											{ id: "slide", label: "Trượt" },
											{ id: "fade", label: "Mờ dần" },
											{ id: "none", label: "Tắt" },
										] as const
									).map((opt) => (
										<Button
											key={opt.id}
											type="button"
											size="sm"
											variant={
												readerTransition === opt.id ? "default" : "outline"
											}
											aria-pressed={readerTransition === opt.id}
											onClick={() =>
												setReaderTransition(opt.id as ReaderTransition)
											}
										>
											{opt.label}
										</Button>
									))}
								</div>
							</div>

							<Separator />

							<div className="flex items-center justify-between gap-4">
								<div className="space-y-0.5">
									<Label
										htmlFor="settings-decorative-effects"
										className="font-semibold"
									>
										Hiệu ứng trang trí
									</Label>
									<p className="text-xs text-muted-foreground">
										Bật cánh hoa rơi ở bộ Sakura và nghiêng 3D bìa truyện trên
										trang chi tiết (tắt theo mặc định).
									</p>
								</div>
								<Switch
									id="settings-decorative-effects"
									checked={effects}
									onCheckedChange={setEffects}
								/>
							</div>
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
								Phím tắt một ký tự/chuỗi được tắt mặc định để không xung đột khi
								viết review hoặc gõ tiếng Việt (WCAG 2.1.4).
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
										Mặc định tắt các phím đơn/chuỗi (<code>1</code>–
										<code>7</code>, <code>g l</code>, <code>g t</code>,{" "}
										<code>Shift+T</code>, <code>?</code>, <code>/</code>,{" "}
										<code>\</code>). Các tổ hợp an toàn <code>Ctrl+K</code>,{" "}
										<code>Ctrl+S</code>, <code>Ctrl+`</code>, <code>Esc</code>{" "}
										và phím mũi tên đọc truyện luôn hoạt động bình thường. Khi
										mở trình soạn thảo Review, mọi phím tắt không có{" "}
										<code>Ctrl</code> đều bị khóa tự động.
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
