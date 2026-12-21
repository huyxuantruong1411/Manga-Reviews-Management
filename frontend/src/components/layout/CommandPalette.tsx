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
import { useTheme } from "@/hooks/useTheme";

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
	const [query, setQuery] = useState("");
	const [mangaHits, setMangaHits] = useState<QuickMangaHit[]>([]);
	const [searching, setSearching] = useState(false);

	const navGroups = useMemo(
		() => getVisibleNavGroups(semanticEnabled),
		[semanticEnabled],
	);

	// Keyboard shortcut Ctrl+K / Cmd+K
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				e.preventDefault();
				onOpenChange(!open);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, onOpenChange]);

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

	return (
		<CommandDialog
			open={open}
			onOpenChange={onOpenChange}
			title="Tìm kiếm & Lệnh nhanh"
			description="Nhảy nhanh tới trang, tìm bộ manga hoặc chạy lệnh hệ thống."
		>
			<Command shouldFilter>
				<CommandInput
					value={query}
					onValueChange={setQuery}
					placeholder="Tìm manga, chuyển trang hoặc chạy lệnh..."
				/>
				<CommandList className="max-h-96">
					<CommandEmpty>
						{searching
							? "Đang tìm trong thư viện..."
							: "Không tìm thấy kết quả phù hợp."}
					</CommandEmpty>

					{mangaHits.length > 0 && (
						<>
							<CommandGroup heading="Manga trong thư viện">
								{mangaHits.map((m) => {
									const targetId = m.id || m._id;
									if (!targetId) return null;
									return (
										<CommandItem
											key={targetId}
											value={`manga ${m.title} ${m.author ?? ""}`}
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
							<CommandSeparator />
						</>
					)}

					{navGroups.map((group) => (
						<CommandGroup key={group.id} heading={group.label}>
							{group.items.map((item) => {
								const Icon = item.icon;
								return (
									<CommandItem
										key={item.id}
										value={`${item.label} ${item.keywords.join(" ")}`}
										onSelect={() => runAndClose(() => navigate(item.to))}
									>
										<Icon className="size-4 text-muted-foreground" />
										<span>{item.label}</span>
									</CommandItem>
								);
							})}
						</CommandGroup>
					))}

					<CommandSeparator />

					<CommandGroup heading="Thao tác nhanh">
						<CommandItem
							value="theme dark light giao dien sang toi"
							onSelect={() => runAndClose(toggleTheme)}
						>
							{theme === "dark" ? (
								<Sun className="size-4 text-muted-foreground" />
							) : (
								<Moon className="size-4 text-muted-foreground" />
							)}
							<span>
								Chuyển sang giao diện {theme === "dark" ? "Sáng" : "Tối"}
							</span>
						</CommandItem>
						<CommandItem
							value="global settings cai dat nhanh modal"
							onSelect={() => runAndClose(onOpenQuickSettings)}
						>
							<SlidersHorizontal className="size-4 text-muted-foreground" />
							<span>Mở Cài đặt nhanh</span>
						</CommandItem>
						<CommandItem
							value="settings page trang cai dat day du"
							onSelect={() => runAndClose(() => navigate("/settings"))}
						>
							<Settings className="size-4 text-muted-foreground" />
							<span>Mở trang Cài đặt đầy đủ</span>
						</CommandItem>
						<CommandItem
							value="activity live logs drawer nhat ky truc tiep"
							onSelect={() => runAndClose(() => setDrawerOpen(true))}
						>
							<Terminal className="size-4 text-muted-foreground" />
							<span>Mở Nhật ký trực tiếp</span>
							<span className="ml-auto flex items-center gap-1">
								<Kbd>Ctrl</Kbd>
								<Kbd>`</Kbd>
							</span>
						</CommandItem>
						<CommandItem
							value="sidebar collapse toggle thu gon thanh dieu huong"
							onSelect={() => runAndClose(onToggleSidebar)}
						>
							<PanelLeft className="size-4 text-muted-foreground" />
							<span>Thu gọn / Mở rộng thanh điều hướng</span>
						</CommandItem>
						<CommandItem
							value={`${DEV_NAV_ITEM.label} ${DEV_NAV_ITEM.keywords.join(" ")}`}
							onSelect={() => runAndClose(() => navigate(DEV_NAV_ITEM.to))}
						>
							<DEV_NAV_ITEM.icon className="size-4 text-muted-foreground" />
							<span>Design System Catalog</span>
						</CommandItem>
					</CommandGroup>
				</CommandList>
			</Command>
		</CommandDialog>
	);
};
