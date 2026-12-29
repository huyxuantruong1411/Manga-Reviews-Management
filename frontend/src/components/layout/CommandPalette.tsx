import {
	BookOpen,
	Moon,
	PanelLeft,
	Settings,
	SlidersHorizontal,
	Sun,
	Terminal,
} from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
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
	const [searching, setSearching] = useState(false);

	const navGroups = useMemo(
		() => getVisibleNavGroups(semanticEnabled),
		[semanticEnabled],
	);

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
				// Prevent stacking on top of another open dialog/alertdialog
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

	// Reset query when closed
	useEffect(() => {
		if (!open) {
			setQuery("");
			setMangaHits([]);
		}
	}, [open]);

	// Debounced manga quick search when typing >= 2 characters
	useEffect(() => {
		if (!open) return;
		const trimmed = query.trim();
		if (trimmed.length < 2) {
			setMangaHits([]);
			setSearching(false);
			return;
		}
		const controller = new AbortController();
		const timer = window.setTimeout(async () => {
			try {
				setSearching(true);
				const res = await client.get("/api/manga", {
					params: { search: trimmed, limit: 6, page: 1 },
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
	}, [open, query]);

	const runAndClose = (action: () => void) => {
		onOpenChange(false);
		action();
	};

	const filteredNavGroups = useMemo(() => {
		if (!query.trim()) return navGroups;
		return navGroups
			.map((group) => ({
				...group,
				items: group.items.filter((item) =>
					matchesNormalizedQuery(
						query,
						item.label,
						item.shortLabel,
						group.label,
						...item.keywords,
					),
				),
			}))
			.filter((group) => group.items.length > 0);
	}, [navGroups, query]);

	const quickActions = useMemo(() => {
		const themeLabel = `Chuyển sang giao diện ${theme === "dark" ? "Sáng" : "Tối"}`;
		const all = [
			{
				id: "toggle-theme",
				label: themeLabel,
				keywords: ["theme", "dark", "light", "giao diện", "sáng", "tối"],
				icon: theme === "dark" ? Sun : Moon,
				onSelect: toggleTheme,
			},
			{
				id: "quick-settings",
				label: "Mở Cài đặt nhanh",
				keywords: ["global", "settings", "cài đặt nhanh", "modal"],
				icon: SlidersHorizontal,
				onSelect: onOpenQuickSettings,
			},
			{
				id: "settings-page",
				label: "Mở trang Cài đặt đầy đủ",
				keywords: ["settings", "page", "trang cài đặt đầy đủ"],
				icon: Settings,
				onSelect: () => navigate("/settings"),
			},
			{
				id: "activity-drawer",
				label: "Mở Nhật ký trực tiếp",
				keywords: ["activity", "live", "logs", "drawer", "nhật ký trực tiếp"],
				icon: Terminal,
				onSelect: () => setDrawerOpen(true),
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
			},
			{
				id: DEV_NAV_ITEM.id,
				label: "Design System Catalog",
				keywords: [DEV_NAV_ITEM.label, ...DEV_NAV_ITEM.keywords],
				icon: DEV_NAV_ITEM.icon,
				onSelect: () => navigate(DEV_NAV_ITEM.to),
			},
		];
		if (!query.trim()) return all;
		return all.filter((action) =>
			matchesNormalizedQuery(query, action.label, ...action.keywords),
		);
	}, [
		query,
		theme,
		toggleTheme,
		onOpenQuickSettings,
		navigate,
		setDrawerOpen,
		onToggleSidebar,
	]);

	const visibleMangaHits = mangaHits.filter((m) => Boolean(m.id || m._id));
	const hasAnyResults =
		visibleMangaHits.length > 0 ||
		filteredNavGroups.length > 0 ||
		quickActions.length > 0;

	return (
		<CommandDialog
			open={open}
			onOpenChange={onOpenChange}
			title="Tìm kiếm & Lệnh nhanh"
			description="Nhảy nhanh tới trang, tìm bộ manga hoặc chạy lệnh hệ thống."
		>
			<Command shouldFilter={false}>
				<CommandInput
					value={query}
					onValueChange={setQuery}
					placeholder="Tìm manga, chuyển trang hoặc chạy lệnh..."
				/>
				<CommandList className="max-h-96">
					{!hasAnyResults && (
						<CommandEmpty>
							{searching
								? "Đang tìm trong thư viện..."
								: "Không tìm thấy kết quả phù hợp."}
						</CommandEmpty>
					)}

					{visibleMangaHits.length > 0 && (
						<CommandGroup heading="Manga trong thư viện">
							{visibleMangaHits.map((m) => {
								const targetId = m.id || m._id;
								if (!targetId) return null;
								return (
									<CommandItem
										key={targetId}
										value={`manga-${targetId}`}
										onSelect={() =>
											runAndClose(() => navigate(`/manga/${targetId}`))
										}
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

					{visibleMangaHits.length > 0 && filteredNavGroups.length > 0 && (
						<CommandSeparator />
					)}

					{filteredNavGroups.map((group) => (
						<CommandGroup key={group.id} heading={group.label}>
							{group.items.map((item) => {
								const Icon = item.icon;
								return (
									<CommandItem
										key={item.id}
										value={`nav-${item.id}`}
										onSelect={() => runAndClose(() => navigate(item.to))}
									>
										<Icon className="size-4 text-muted-foreground" />
										<span>{item.label}</span>
									</CommandItem>
								);
							})}
						</CommandGroup>
					))}

					{(visibleMangaHits.length > 0 || filteredNavGroups.length > 0) &&
						quickActions.length > 0 && <CommandSeparator />}

					{quickActions.length > 0 && (
						<CommandGroup heading="Thao tác nhanh">
							{quickActions.map((action) => {
								const Icon = action.icon;
								return (
									<CommandItem
										key={action.id}
										value={`action-${action.id}`}
										onSelect={() => runAndClose(action.onSelect)}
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
