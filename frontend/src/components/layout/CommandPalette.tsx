import {
	BookOpen,
	Clock,
	Compass,
	Moon,
	PanelLeft,
	Settings,
	SlidersHorizontal,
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
import {
	Command,
	CommandDialog,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { DEV_NAV_ITEM, getVisibleNavGroups } from "@/config/navigation";
import { useActivityTracker } from "@/hooks/useActivityTracker";
import {
	useOptionalShortcuts,
	useRegisterShortcuts,
} from "@/hooks/useShortcuts";
import { useTheme } from "@/hooks/useTheme";
import {
	getPaletteContextCommands,
	subscribePaletteContextCommands,
} from "@/lib/contextCommands";
import { type RecentMangaItem, readRecentManga } from "@/lib/recentManga";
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

export const CommandPalette: React.FC<CommandPaletteProps> = ({
	open,
	onOpenChange,
	semanticEnabled,
	onOpenQuickSettings,
	onToggleSidebar,
}) => {
	const navigate = useNavigate();
	const { theme, toggleTheme } = useTheme();
	const { setDrawerOpen } = useActivityTracker();
	const shortcutCtx = useOptionalShortcuts();
	const [query, setQuery] = useState("");
	const [mangaHits, setMangaHits] = useState<QuickMangaHit[]>([]);
	const [recentItems, setRecentItems] = useState<RecentMangaItem[]>([]);
	const [searching, setSearching] = useState(false);
	const modEnterRef = useRef(false);

	const contextCommands = useSyncExternalStore(
		subscribePaletteContextCommands,
		getPaletteContextCommands,
		getPaletteContextCommands,
	);

	const navGroups = useMemo(
		() => getVisibleNavGroups(semanticEnabled),
		[semanticEnabled],
	);

	const isCommandOnlyMode = query.trimStart().startsWith(">");
	const effectiveQuery = isCommandOnlyMode
		? query.trimStart().slice(1).trim()
		: query.trim();

	// Register command palette opener for ReviewEditor smart mod+k and `/` fallback
	useEffect(() => {
		const opener = shortcutCtx?.setCommandPaletteOpener;
		if (!opener) return;
		opener(() => onOpenChange(true));
		return () => opener(null);
	}, [onOpenChange, shortcutCtx?.setCommandPaletteOpener]);

	// Keyboard shortcut Ctrl+K / Cmd+K via unified shortcut registry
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
				onOpenChange(!open);
			},
		},
	]);

	// Refresh recent manga on open; reset query on close
	useEffect(() => {
		if (open) {
			setRecentItems(readRecentManga());
		} else {
			setQuery("");
			setMangaHits([]);
			modEnterRef.current = false;
		}
	}, [open]);

	// Debounced manga quick search when typing >= 2 characters (skipped in `>` command mode)
	useEffect(() => {
		if (!open || isCommandOnlyMode) {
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
	}, [open, effectiveQuery, isCommandOnlyMode]);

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
		const themeLabel = `Chuyển sang giao diện ${theme === "dark" ? "Sáng" : "Tối"}`;
		const all = [
			{
				id: "toggle-theme",
				label: themeLabel,
				keywords: ["theme", "dark", "light", "giao diện", "sáng", "tối"],
				icon: theme === "dark" ? Sun : Moon,
				onSelect: toggleTheme,
				url: undefined as string | undefined,
				shortcut: undefined as string[] | undefined,
			},
			{
				id: "quick-settings",
				label: "Mở Cài đặt nhanh",
				keywords: ["global", "settings", "cài đặt nhanh", "modal"],
				icon: SlidersHorizontal,
				onSelect: onOpenQuickSettings,
				url: undefined,
				shortcut: undefined,
			},
			{
				id: "settings-page",
				label: "Mở trang Cài đặt đầy đủ",
				keywords: ["settings", "page", "trang cài đặt đầy đủ"],
				icon: Settings,
				onSelect: () => navigate("/settings"),
				url: "/settings",
				shortcut: ["G", "S"],
			},
			{
				id: "activity-drawer",
				label: "Mở Nhật ký trực tiếp",
				keywords: ["activity", "live", "logs", "drawer", "nhật ký trực tiếp"],
				icon: Terminal,
				onSelect: () => setDrawerOpen(true),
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
				url: undefined,
				shortcut: ["\\"],
			},
			{
				id: DEV_NAV_ITEM.id,
				label: "Design System Catalog",
				keywords: [DEV_NAV_ITEM.label, ...DEV_NAV_ITEM.keywords],
				icon: DEV_NAV_ITEM.icon,
				onSelect: () => navigate(DEV_NAV_ITEM.to),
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
		theme,
		toggleTheme,
		onOpenQuickSettings,
		navigate,
		setDrawerOpen,
		onToggleSidebar,
	]);

	const visibleMangaHits = isCommandOnlyMode
		? []
		: mangaHits.filter((m) => Boolean(m.id || m._id));
	const showRecent =
		!isCommandOnlyMode && !effectiveQuery && recentItems.length > 0;

	const hasAnyResults =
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
				onKeyDown={(e) => {
					if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
						modEnterRef.current = true;
					} else if (e.key === "Enter") {
						modEnterRef.current = false;
					}
				}}
			>
				<CommandInput
					value={query}
					onValueChange={setQuery}
					placeholder="Tìm manga, chuyển trang hoặc gõ > để lọc lệnh..."
				/>
				<CommandList className="max-h-96">
					{!hasAnyResults && (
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
							{filteredContextCommands.map((cmd) => (
								<CommandItem
									key={cmd.id}
									value={`ctx-${cmd.id}`}
									onSelect={() => runAndClose(cmd.onSelect, cmd.url)}
								>
									<Compass className="size-4 text-primary" />
									<span>{cmd.label}</span>
									{cmd.shortcut && (
										<span className="ml-auto flex items-center gap-1">
											{cmd.shortcut.map((k) => (
												<Kbd key={k}>{k}</Kbd>
											))}
										</span>
									)}
								</CommandItem>
							))}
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
										<span>{item.label}</span>
										{item.goKey && (
											<span className="ml-auto flex items-center gap-1">
												<Kbd>G</Kbd>
												<Kbd>{item.goKey.toUpperCase()}</Kbd>
											</span>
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
								return (
									<CommandItem
										key={action.id}
										value={`action-${action.id}`}
										onSelect={() => runAndClose(action.onSelect, action.url)}
									>
										<Icon className="size-4 text-muted-foreground" />
										<span>{action.label}</span>
										{action.shortcut && (
											<span className="ml-auto flex items-center gap-1">
												{action.shortcut.map((k) => (
													<Kbd key={k}>{k}</Kbd>
												))}
											</span>
										)}
									</CommandItem>
								);
							})}
						</CommandGroup>
					)}
				</CommandList>
			</Command>
		</CommandDialog>
	);
};
