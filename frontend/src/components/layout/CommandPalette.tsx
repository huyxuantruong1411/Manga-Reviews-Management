import {
	ArrowLeft,
	BookOpen,
	Clock,
	Compass,
	Image as ImageIcon,
	Keyboard,
	LayoutGrid,
	Monitor,
	Moon,
	Palette,
	PanelLeft,
	Rows3,
	Settings,
	SlidersHorizontal,
	Sparkles,
	Sun,
	Terminal,
} from "lucide-react";
import type React from "react";
import {
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { useNavigate } from "react-router-dom";
import client from "@/api/client";
import { Button } from "@/components/ui/button";
import {
	Command,
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
	CommandShortcut,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { DEV_NAV_ITEM, getVisibleNavGroups } from "@/config/navigation";
import { useActivityTracker } from "@/hooks/useActivityTracker";
import {
	type AppearanceLayout,
	type AppearanceMode,
	type AppearancePalette,
	LAYOUT_OPTIONS,
	PALETTE_OPTIONS,
	useAppearance,
} from "@/hooks/useAppearance";
import {
	useOptionalShortcuts,
	useRegisterShortcuts,
} from "@/hooks/useShortcuts";
import { applyWithReveal, getEventOrigin } from "@/lib/applyWithReveal";
import {
	getPaletteContextCommands,
	subscribePaletteContextCommands,
} from "@/lib/contextCommands";
import { type RecentMangaItem, readRecentManga } from "@/lib/recentManga";
import { OPEN_THEME_PICKER_EVENT } from "@/lib/themePicker";
import { matchesNormalizedQuery } from "@/lib/vietnameseText";

interface QuickMangaHit {
	id?: string;
	_id?: string;
	title: string;
	author?: string;
	read_status?: string;
}

export interface CommandPaletteProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	semanticEnabled: boolean;
	onOpenQuickSettings: () => void;
	onToggleSidebar: () => void;
}

const THEME_MODE_OPTIONS: ReadonlyArray<{
	id: AppearanceMode;
	label: string;
	icon: React.FC<{ className?: string }>;
}> = [
	{ id: "system", label: "Theo hệ thống", icon: Monitor },
	{ id: "light", label: "Sáng", icon: Sun },
	{ id: "dark", label: "Tối", icon: Moon },
];

type PalettePage = "root" | "theme";

export const CommandPalette: React.FC<CommandPaletteProps> = ({
	open,
	onOpenChange,
	semanticEnabled,
	onOpenQuickSettings,
	onToggleSidebar,
}) => {
	const navigate = useNavigate();
	const {
		mode,
		palette,
		layout,
		resolvedMode,
		resolvedMotion,
		updateAppearance,
		clearPreview,
		toggleTheme,
	} = useAppearance();
	const { setDrawerOpen } = useActivityTracker();
	const shortcutCtx = useOptionalShortcuts();
	const singleKeyShortcuts = shortcutCtx?.singleKeyShortcuts ?? false;
	const [page, setPage] = useState<PalettePage>("root");
	const [query, setQuery] = useState("");
	const [highlightedValue, setHighlightedValue] = useState("");
	const [mangaHits, setMangaHits] = useState<QuickMangaHit[]>([]);
	const [recentItems, setRecentItems] = useState<RecentMangaItem[]>([]);
	const [searching, setSearching] = useState(false);
	const modEnterRef = useRef(false);
	const committedThemeRef = useRef(false);

	const contextCommands = useSyncExternalStore(
		subscribePaletteContextCommands,
		getPaletteContextCommands,
		getPaletteContextCommands,
	);

	const navGroups = useMemo(
		() => getVisibleNavGroups(semanticEnabled),
		[semanticEnabled],
	);

	const isCommandOnlyMode =
		page === "root" && query.trimStart().startsWith(">");
	const effectiveQuery = isCommandOnlyMode
		? query.trimStart().slice(1).trim()
		: query.trim();

	// Register command palette opener for ReviewEditor smart mod+k and `/` fallback
	useEffect(() => {
		const opener = shortcutCtx?.setCommandPaletteOpener;
		if (!opener) return;
		opener(() => {
			setPage("root");
			onOpenChange(true);
		});
		return () => opener(null);
	}, [onOpenChange, shortcutCtx?.setCommandPaletteOpener]);

	// Keyboard shortcuts: Ctrl+K and Shift+T (theme picker)
	useRegisterShortcuts([
		{
			id: "global.command-palette",
			scope: "global",
			keys: "mod+k",
			label: "Mở tìm kiếm & lệnh nhanh",
			group: "Điều hướng",
			allowInInput: true,
			ignoreModalGuard: true,
			priority: 10,
			handler: (e) => {
				if (!open) {
					const otherModal = document.querySelector(
						'[role="dialog"], [role="alertdialog"]',
					);
					if (otherModal) return;
				}
				e.preventDefault();
				if (!open) setPage("root");
				onOpenChange(!open);
			},
		},
		{
			id: "global.theme-picker",
			scope: "global",
			keys: "shift+t",
			label: "Mở bộ chọn giao diện & bộ màu",
			group: "Giao diện",
			handler: (e) => {
				e.preventDefault();
				committedThemeRef.current = false;
				setQuery("");
				setPage("theme");
				onOpenChange(true);
			},
		},
	]);

	// Refresh recent manga on open; reset & revert any uncommitted preview on close
	useEffect(() => {
		if (open) {
			setRecentItems(readRecentManga());
			committedThemeRef.current = false;
		} else {
			if (!committedThemeRef.current) {
				clearPreview();
			}
			setQuery("");
			setPage("root");
			setHighlightedValue("");
			setMangaHits([]);
			modEnterRef.current = false;
		}
	}, [open, clearPreview]);

	// Listen for UI triggers (ThemeToggle, GlobalSettingsDialog, SettingsPage)
	useEffect(() => {
		const handleOpenThemePicker = () => {
			committedThemeRef.current = false;
			setQuery("");
			setPage("theme");
			onOpenChange(true);
		};
		window.addEventListener(OPEN_THEME_PICKER_EVENT, handleOpenThemePicker);
		return () =>
			window.removeEventListener(
				OPEN_THEME_PICKER_EVENT,
				handleOpenThemePicker,
			);
	}, [onOpenChange]);

	// Track highlighted item only — never auto-preview/select on hover or arrow move
	const handleHighlightedValueChange = (val: string) => {
		setHighlightedValue(val);
	};

	const commitThemeSelection = (patch: {
		mode?: AppearanceMode;
		palette?: AppearancePalette;
		layout?: AppearanceLayout;
	}) => {
		committedThemeRef.current = true;
		const { x, y } = getEventOrigin();
		onOpenChange(false);
		void applyWithReveal(() => updateAppearance(patch), x, y, resolvedMotion);
	};

	// Debounced manga quick search when typing >= 2 characters (skipped in `>` command mode & theme page)
	useEffect(() => {
		if (!open || page !== "root" || isCommandOnlyMode) {
			setMangaHits([]);
			setSearching(false);
			return;
		}
		if (effectiveQuery.length < 2) {
			setMangaHits([]);
			setSearching(false);
			return;
		}
		const controller = new AbortController();
		const timer = window.setTimeout(async () => {
			try {
				setSearching(true);
				const res = await client.get("/api/manga", {
					params: { search: effectiveQuery, limit: 6, page: 1 },
					signal: controller.signal,
				});
				const items: QuickMangaHit[] = Array.isArray(res.data)
					? res.data
					: Array.isArray(res.data?.items)
						? res.data.items
						: [];
				setMangaHits(items.slice(0, 6));
			} catch {
				if (!controller.signal.aborted) {
					setMangaHits([]);
				}
			} finally {
				if (!controller.signal.aborted) {
					setSearching(false);
				}
			}
		}, 200);

		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [open, page, effectiveQuery, isCommandOnlyMode]);

	const runAndClose = (action: () => void, newTabUrl?: string) => {
		const openInNewTab = modEnterRef.current;
		modEnterRef.current = false;
		onOpenChange(false);
		if (openInNewTab && newTabUrl) {
			window.open(newTabUrl, "_blank", "noopener");
			return;
		}
		action();
	};

	const filteredContextCommands = useMemo(() => {
		if (!effectiveQuery) return contextCommands;
		return contextCommands.filter((cmd) =>
			matchesNormalizedQuery(
				effectiveQuery,
				cmd.label,
				...(cmd.keywords ?? []),
			),
		);
	}, [contextCommands, effectiveQuery]);

	const filteredNavGroups = useMemo(() => {
		if (!effectiveQuery) return navGroups;
		return navGroups
			.map((group) => ({
				...group,
				items: group.items.filter((item) =>
					matchesNormalizedQuery(
						effectiveQuery,
						item.label,
						item.shortLabel,
						group.label,
						...item.keywords,
					),
				),
			}))
			.filter((group) => group.items.length > 0);
	}, [navGroups, effectiveQuery]);

	const quickActions = useMemo(() => {
		const themeLabel = `Chuyển sang giao diện ${resolvedMode === "dark" ? "Sáng" : "Tối"}`;
		const all = [
			{
				id: "theme-picker",
				label: "Đổi giao diện & bộ màu…",
				keywords: ["palette", "theme", "mau", "bo mau", "giao dien"],
				icon: Palette,
				onSelect: () => {
					committedThemeRef.current = false;
					setQuery("");
					setPage("theme");
				},
				keepOpen: true,
				url: undefined as string | undefined,
				shortcut: ["Shift", "T"],
			},
			{
				id: "toggle-theme",
				label: themeLabel,
				keywords: ["theme", "dark", "light", "giao diện", "sáng", "tối"],
				icon: resolvedMode === "dark" ? Sun : Moon,
				onSelect: () => {
					const { x, y } = getEventOrigin();
					void applyWithReveal(toggleTheme, x, y, resolvedMotion);
				},
				keepOpen: false,
				url: undefined,
				shortcut: undefined as string[] | undefined,
			},
			{
				id: "quick-settings",
				label: "Mở Cài đặt nhanh",
				keywords: ["global", "settings", "cài đặt nhanh", "modal"],
				icon: SlidersHorizontal,
				onSelect: onOpenQuickSettings,
				keepOpen: false,
				url: undefined,
				shortcut: undefined,
			},
			{
				id: "settings-page",
				label: "Mở trang Cài đặt đầy đủ",
				keywords: ["settings", "page", "trang cài đặt đầy đủ"],
				icon: Settings,
				onSelect: () => navigate("/settings"),
				keepOpen: false,
				url: "/settings",
				shortcut: ["G", "S"],
			},
			{
				id: "activity-drawer",
				label: "Mở Nhật ký trực tiếp",
				keywords: ["activity", "live", "logs", "drawer", "nhật ký trực tiếp"],
				icon: Terminal,
				onSelect: () => setDrawerOpen(true),
				keepOpen: false,
				url: undefined,
				shortcut: ["Ctrl", "`"],
			},
			{
				id: "toggle-sidebar",
				label: "Thu gọn / Mở rộng thanh điều hướng",
				keywords: [
					"sidebar",
					"collapse",
					"toggle",
					"thu gọn",
					"thanh điều hướng",
				],
				icon: PanelLeft,
				onSelect: onToggleSidebar,
				keepOpen: false,
				url: undefined,
				shortcut: ["\\"],
			},
			{
				id: DEV_NAV_ITEM.id,
				label: "Design System Catalog",
				keywords: [DEV_NAV_ITEM.label, ...DEV_NAV_ITEM.keywords],
				icon: DEV_NAV_ITEM.icon,
				onSelect: () => navigate(DEV_NAV_ITEM.to),
				keepOpen: false,
				url: DEV_NAV_ITEM.to,
				shortcut: undefined,
			},
		];
		if (!effectiveQuery) return all;
		return all.filter((action) =>
			matchesNormalizedQuery(effectiveQuery, action.label, ...action.keywords),
		);
	}, [
		effectiveQuery,
		resolvedMode,
		resolvedMotion,
		toggleTheme,
		onOpenQuickSettings,
		navigate,
		setDrawerOpen,
		onToggleSidebar,
	]);

	const filteredThemePalettes = useMemo(() => {
		if (!effectiveQuery) return PALETTE_OPTIONS;
		return PALETTE_OPTIONS.filter((opt) =>
			matchesNormalizedQuery(
				effectiveQuery,
				opt.label,
				opt.description,
				opt.id,
			),
		);
	}, [effectiveQuery]);

	const filteredThemeModes = useMemo(() => {
		if (!effectiveQuery) return THEME_MODE_OPTIONS;
		return THEME_MODE_OPTIONS.filter((m) =>
			matchesNormalizedQuery(effectiveQuery, m.label, m.id),
		);
	}, [effectiveQuery]);

	const filteredThemeLayouts = useMemo(() => {
		if (!effectiveQuery) return LAYOUT_OPTIONS;
		return LAYOUT_OPTIONS.filter((opt) =>
			matchesNormalizedQuery(
				effectiveQuery,
				opt.label,
				opt.description,
				opt.id,
			),
		);
	}, [effectiveQuery]);

	const visibleMangaHits = isCommandOnlyMode
		? []
		: mangaHits.filter((m) => Boolean(m.id || m._id));
	const showRecent =
		!isCommandOnlyMode && !effectiveQuery && recentItems.length > 0;

	const hasAnyRootResults =
		showRecent ||
		visibleMangaHits.length > 0 ||
		filteredContextCommands.length > 0 ||
		filteredNavGroups.length > 0 ||
		quickActions.length > 0;

	return (
		<CommandDialog
			open={open}
			onOpenChange={onOpenChange}
			title="Tìm kiếm & Lệnh nhanh"
			description="Nhảy nhanh tới trang, tìm bộ manga hoặc chạy lệnh hệ thống."
		>
			<Command
				shouldFilter={false}
				value={highlightedValue}
				onValueChange={handleHighlightedValueChange}
				onKeyDown={(e) => {
					if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
						modEnterRef.current = true;
					} else if (e.key === "Enter") {
						modEnterRef.current = false;
					}
					if (page === "theme" && e.key === "Backspace" && !query) {
						e.preventDefault();
						clearPreview();
						setPage("root");
					}
				}}
			>
				<CommandInput
					value={query}
					onValueChange={setQuery}
					placeholder={
						page === "theme"
							? "Tìm bộ màu hoặc chế độ sáng/tối — Nhấn chuột hoặc Enter để chọn..."
							: "Tìm manga, chuyển trang hoặc gõ > để lọc lệnh..."
					}
				/>
				<CommandList className="max-h-96">
					{page === "theme" ? (
						<>
							<CommandGroup heading="Bộ màu">
								<CommandItem
									value="theme-back"
									className="cursor-pointer"
									onSelect={() => {
										clearPreview();
										setQuery("");
										setPage("root");
									}}
								>
									<ArrowLeft className="size-4 text-muted-foreground" />
									<span>Quay lại lệnh nhanh</span>
								</CommandItem>
								{filteredThemePalettes.map((opt) => (
									<CommandItem
										key={opt.id}
										value={`theme-palette-${opt.id}`}
										className="cursor-pointer"
										onSelect={() => commitThemeSelection({ palette: opt.id })}
									>
										<span
											data-swatch-palette={opt.id}
											aria-hidden="true"
											className="swatch-accent inline-block size-3.5 shrink-0 rounded-full border border-border"
										/>
										<div className="min-w-0 flex-1">
											<span className="font-medium">{opt.label}</span>
											<span className="ml-2 text-xs text-muted-foreground">
												{opt.description}
											</span>
										</div>
										{palette === opt.id && (
											<span className="ml-auto text-xs font-semibold text-primary">
												Đang chọn
											</span>
										)}
									</CommandItem>
								))}
							</CommandGroup>
							{filteredThemeModes.length > 0 && (
								<>
									<CommandSeparator />
									<CommandGroup heading="Chế độ sáng / tối">
										{filteredThemeModes.map((opt) => {
											const Icon = opt.icon;
											return (
												<CommandItem
													key={opt.id}
													value={`theme-mode-${opt.id}`}
													className="cursor-pointer"
													onSelect={() =>
														commitThemeSelection({ mode: opt.id })
													}
												>
													<Icon className="size-4 text-muted-foreground" />
													<span>{opt.label}</span>
													{mode === opt.id && (
														<span className="ml-auto text-xs font-semibold text-primary">
															Đang chọn
														</span>
													)}
												</CommandItem>
											);
										})}
									</CommandGroup>
								</>
							)}
							{filteredThemeLayouts.length > 0 && (
								<>
									<CommandSeparator />
									<CommandGroup heading="Kiểu hiển thị">
										{filteredThemeLayouts.map((opt) => {
											const Icon =
												opt.id === "mangadex"
													? ImageIcon
													: opt.id === "cinematic"
														? Sparkles
														: opt.id === "compact"
															? Rows3
															: LayoutGrid;
											return (
												<CommandItem
													key={opt.id}
													value={`theme-layout-${opt.id}`}
													onSelect={() =>
														commitThemeSelection({ layout: opt.id })
													}
												>
													<Icon className="size-4 text-muted-foreground" />
													<div className="min-w-0 flex-1">
														<span className="font-medium">{opt.label}</span>
														<span className="ml-2 text-xs text-muted-foreground">
															{opt.description}
														</span>
													</div>
													{layout === opt.id && (
														<span className="ml-auto text-xs font-semibold text-primary">
															Đang chọn
														</span>
													)}
												</CommandItem>
											);
										})}
									</CommandGroup>
								</>
							)}
						</>
					) : (
						<>
							{!hasAnyRootResults && (
								<CommandEmpty>
									{searching
										? "Đang tìm trong thư viện..."
										: "Không tìm thấy kết quả phù hợp."}
								</CommandEmpty>
							)}

							{showRecent && (
								<CommandGroup heading="Gần đây">
									{recentItems.map((m) => {
										const url = `/manga/${m.id}`;
										return (
											<CommandItem
												key={`recent-${m.id}`}
												value={`recent-${m.id}`}
												onSelect={() => runAndClose(() => navigate(url), url)}
											>
												<Clock className="size-4 text-muted-foreground" />
												<div className="min-w-0 flex-1">
													<p className="truncate font-medium">{m.title}</p>
													{m.author && (
														<p className="truncate text-xs text-muted-foreground">
															{m.author}
														</p>
													)}
												</div>
											</CommandItem>
										);
									})}
								</CommandGroup>
							)}

							{showRecent && filteredContextCommands.length > 0 && (
								<CommandSeparator />
							)}

							{filteredContextCommands.length > 0 && (
								<CommandGroup heading="Trang hiện tại">
									{filteredContextCommands.map((cmd) => {
										const showCmdShortcut =
											cmd.shortcut &&
											cmd.shortcut.length > 0 &&
											(singleKeyShortcuts ||
												cmd.shortcut[0] === "Ctrl" ||
												cmd.shortcut[0] === "⌘");
										return (
											<CommandItem
												key={cmd.id}
												value={`ctx-${cmd.id}`}
												onSelect={() => runAndClose(cmd.onSelect, cmd.url)}
											>
												<Compass className="size-4 text-primary" />
												<span className="min-w-0 flex-1 truncate">
													{cmd.label}
												</span>
												{showCmdShortcut && cmd.shortcut && (
													<CommandShortcut>
														{cmd.shortcut.map((k) => (
															<Kbd key={k}>{k}</Kbd>
														))}
													</CommandShortcut>
												)}
											</CommandItem>
										);
									})}
								</CommandGroup>
							)}

							{visibleMangaHits.length > 0 && (
								<CommandGroup heading="Manga trong thư viện">
									{visibleMangaHits.map((m) => {
										const targetId = m.id || m._id;
										if (!targetId) return null;
										const url = `/manga/${targetId}`;
										return (
											<CommandItem
												key={targetId}
												value={`manga-${targetId}`}
												onSelect={() => runAndClose(() => navigate(url), url)}
											>
												<BookOpen className="size-4 text-primary" />
												<div className="min-w-0 flex-1">
													<p className="truncate font-medium">{m.title}</p>
													{m.author && (
														<p className="truncate text-xs text-muted-foreground">
															{m.author}
														</p>
													)}
												</div>
											</CommandItem>
										);
									})}
								</CommandGroup>
							)}

							{(visibleMangaHits.length > 0 ||
								showRecent ||
								filteredContextCommands.length > 0) &&
								filteredNavGroups.length > 0 && <CommandSeparator />}

							{filteredNavGroups.map((group) => (
								<CommandGroup key={group.id} heading={group.label}>
									{group.items.map((item) => {
										const Icon = item.icon;
										return (
											<CommandItem
												key={item.id}
												value={`nav-${item.id}`}
												onSelect={() =>
													runAndClose(() => navigate(item.to), item.to)
												}
											>
												<Icon className="size-4 text-muted-foreground" />
												<span className="min-w-0 flex-1 truncate">
													{item.label}
												</span>
												{singleKeyShortcuts && item.goKey && (
													<CommandShortcut>
														<Kbd>G</Kbd>
														<Kbd>{item.goKey.toUpperCase()}</Kbd>
													</CommandShortcut>
												)}
											</CommandItem>
										);
									})}
								</CommandGroup>
							))}

							{(visibleMangaHits.length > 0 ||
								showRecent ||
								filteredContextCommands.length > 0 ||
								filteredNavGroups.length > 0) &&
								quickActions.length > 0 && <CommandSeparator />}

							{quickActions.length > 0 && (
								<CommandGroup heading="Thao tác nhanh">
									{quickActions.map((action) => {
										const Icon = action.icon;
										const showActionShortcut =
											action.shortcut &&
											action.shortcut.length > 0 &&
											(singleKeyShortcuts ||
												action.shortcut[0] === "Ctrl" ||
												action.shortcut[0] === "⌘");
										return (
											<CommandItem
												key={action.id}
												value={`action-${action.id}`}
												onSelect={() => {
													if (action.keepOpen) action.onSelect();
													else runAndClose(action.onSelect, action.url);
												}}
											>
												<Icon className="size-4 text-muted-foreground" />
												<span className="min-w-0 flex-1 truncate">
													{action.label}
												</span>
												{showActionShortcut && action.shortcut && (
													<CommandShortcut>
														{action.shortcut.map((k) => (
															<Kbd key={k}>{k}</Kbd>
														))}
													</CommandShortcut>
												)}
											</CommandItem>
										);
									})}
								</CommandGroup>
							)}
						</>
					)}
				</CommandList>
				<div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
					<div className="hidden items-center gap-1.5 sm:flex">
						<Kbd>↑</Kbd>
						<Kbd>↓</Kbd>
						<span>chọn</span>
						<span aria-hidden="true">·</span>
						<Kbd>Enter</Kbd>
						<span>mở</span>
						<span aria-hidden="true">·</span>
						<Kbd>Esc</Kbd>
						<span>đóng</span>
					</div>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						className="ml-auto h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
						onClick={() => {
							onOpenChange(false);
							shortcutCtx?.setHelpOpen(true);
						}}
					>
						<Keyboard className="size-3.5" aria-hidden="true" />
						<span>Phím tắt</span>
					</Button>
				</div>
			</Command>
		</CommandDialog>
	);
};
