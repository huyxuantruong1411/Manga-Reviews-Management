import { cn } from "cn";
import {
	BookOpen,
	Keyboard,
	Menu,
	PanelLeftClose,
	PanelLeftOpen,
	Search,
	Settings,
	Shield,
	ShieldAlert,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import React, {
	Suspense,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	Link,
	NavLink,
	Outlet,
	useLocation,
	useNavigate,
} from "react-router-dom";
import { checkSemanticEnabled } from "@/api/semantic";
import { LiveActivityDrawer } from "@/components/activity/LiveActivityDrawer";
import { LiveActivityPill } from "@/components/activity/LiveActivityPill";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { GlobalSettingsDialog } from "@/components/layout/GlobalSettingsDialog";
import { DefaultPageSkeleton } from "@/components/loading/PageSkeletons";
import {
	MOTION_EASE,
	PageTransition,
} from "@/components/motion/MotionPrimitives";
import { Badge } from "@/components/ui/badge";
import {
	Breadcrumb,
	BreadcrumbItem,
	BreadcrumbLink,
	BreadcrumbList,
	BreadcrumbPage,
	BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import DownloadWidget from "@/components/ui/DownloadWidget";
import { Kbd } from "@/components/ui/kbd";
import { ScrollToTopButton } from "@/components/ui/ScrollToTopButton";
import { SteamNotification } from "@/components/ui/SteamNotification";
import { Separator } from "@/components/ui/separator";
import ThemeToggle from "@/components/ui/ThemeToggle";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import {
	getVisibleNavGroups,
	NAV_GROUPS,
	resolveRouteMeta,
} from "@/config/navigation";
import { useAppearance } from "@/hooks/useAppearance";
import { useDownload } from "@/hooks/useDownload";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import { useRegisterShortcuts, useShortcuts } from "@/hooks/useShortcuts";
import { formatShortcutKeys } from "@/lib/shortcuts/registry";

const LazySakuraPetals = React.lazy(
	() => import("@/components/effects/SakuraPetals"),
);

export const Layout: React.FC = () => {
	const location = useLocation();
	const navigate = useNavigate();
	const { activeTasksCount } = useDownload();
	const { rules: streamRules, toggleStreamMode } = useMangaBlur();
	const { setHelpOpen, pendingChord, singleKeyShortcuts } = useShortcuts();
	const { palette, effects, resolvedMotion } = useAppearance();
	const [isEditorActive, setIsEditorActive] = useState(false);

	useEffect(() => {
		const checkEditor = () => {
			setIsEditorActive(
				Boolean(document.querySelector(".review-editor-container")),
			);
		};
		checkEditor();
		const observer = new MutationObserver(checkEditor);
		observer.observe(document.body, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, [location.pathname]);

	const showSakuraPetals =
		palette === "sakura" &&
		effects &&
		resolvedMotion === "full" &&
		!isEditorActive;

	const [mobileNavOpen, setMobileNavOpen] = useState(false);
	const mobileMenuTriggerRef = useRef<HTMLButtonElement>(null);
	const asideRef = useRef<HTMLElement>(null);
	const mainContentRef = useRef<HTMLElement>(null);
	const touchStartRef = useRef<{ x: number; y: number } | null>(null);
	const hasMountedRef = useRef(false);
	const wasMobileNavOpenRef = useRef(false);
	const [routeAnnouncement, setRouteAnnouncement] = useState("");
	const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
		try {
			return localStorage.getItem("manga_sidebar_collapsed") === "true";
		} catch {
			return false;
		}
	});
	const [isSettingsOpen, setIsSettingsOpen] = useState(false);
	const [commandOpen, setCommandOpen] = useState(false);
	const [semanticEnabled, setSemanticEnabled] = useState(false);

	const toggleSidebarCollapsed = useCallback(() => {
		setSidebarCollapsed((prev) => {
			const next = !prev;
			try {
				localStorage.setItem("manga_sidebar_collapsed", String(next));
			} catch {
				// ignore storage failures
			}
			return next;
		});
	}, []);

	useEffect(() => {
		void checkSemanticEnabled().then(setSemanticEnabled);
		const onConfigChanged = () => {
			void checkSemanticEnabled().then(setSemanticEnabled);
		};
		window.addEventListener("semantic:config-changed", onConfigChanged);
		return () =>
			window.removeEventListener("semantic:config-changed", onConfigChanged);
	}, []);

	// Close mobile drawer on route change
	const pathname = location.pathname;
	useEffect(() => {
		if (pathname) {
			setMobileNavOpen(false);
		}
	}, [pathname]);

	const navGroups = useMemo(
		() => getVisibleNavGroups(semanticEnabled),
		[semanticEnabled],
	);

	const routeMeta = useMemo(
		() => resolveRouteMeta(location.pathname, location.search),
		[location.pathname, location.search],
	);

	useEffect(() => {
		document.title = `${routeMeta.title} · Manga Reviews Manager`;
	}, [routeMeta.title]);

	// Route change focus & sr-only live announcement (skip initial mount)
	const routeTitleRef = useRef(routeMeta.title);
	routeTitleRef.current = routeMeta.title;
	useEffect(() => {
		if (!hasMountedRef.current) {
			hasMountedRef.current = true;
			return;
		}
		setRouteAnnouncement(`Đã chuyển tới ${routeTitleRef.current}`);
		mainContentRef.current?.focus({ preventScroll: true });
	}, [pathname]);

	// Mobile drawer: Esc close, Tab focus trap, initial focus & trigger focus restore
	useEffect(() => {
		if (!mobileNavOpen) {
			if (wasMobileNavOpenRef.current) {
				wasMobileNavOpenRef.current = false;
				mobileMenuTriggerRef.current?.focus();
			}
			return;
		}
		wasMobileNavOpenRef.current = true;

		const drawerEl = asideRef.current;
		const getFocusable = () => {
			if (!drawerEl) return [] as HTMLElement[];
			return Array.from(
				drawerEl.querySelectorAll<HTMLElement>(
					'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
				),
			).filter((el) => el.offsetParent !== null);
		};

		const focusables = getFocusable();
		if (focusables.length > 0) {
			focusables[0].focus();
		}

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (e.defaultPrevented) return;
				if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
					return;
				}
				e.preventDefault();
				e.stopPropagation();
				setMobileNavOpen(false);
				return;
			}
			if (e.key === "Tab" && drawerEl) {
				const items = getFocusable();
				if (items.length === 0) return;
				const first = items[0];
				const last = items[items.length - 1];
				const active = document.activeElement;
				if (e.shiftKey) {
					if (active === first || !drawerEl.contains(active)) {
						e.preventDefault();
						last.focus();
					}
				} else if (active === last || !drawerEl.contains(active)) {
					e.preventDefault();
					first.focus();
				}
			}
		};

		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [mobileNavOpen]);

	const globalNavShortcuts = useMemo(() => {
		const goShortcuts = NAV_GROUPS.flatMap((group) => group.items)
			.filter((item): item is typeof item & { goKey: string } =>
				Boolean(item.goKey),
			)
			.map((item) => ({
				id: `global.go.${item.id}`,
				scope: "global" as const,
				keys: `g ${item.goKey}`,
				label: `Đi tới ${item.label}`,
				group: "Điều hướng" as const,
				enabled: !item.requiresSemantic || semanticEnabled,
				disabledReason: item.requiresSemantic
					? "Phòng đặc trưng đang tắt"
					: undefined,
				handler: () => {
					navigate(item.to);
				},
			}));

		return [
			...goShortcuts,
			{
				id: "global.toggle-sidebar",
				scope: "global" as const,
				keys: "\\",
				label: "Thu gọn / mở rộng sidebar",
				group: "Giao diện" as const,
				handler: (e: KeyboardEvent) => {
					e.preventDefault();
					toggleSidebarCollapsed();
				},
			},
			{
				id: "global.page-search",
				scope: "global" as const,
				keys: "/",
				label: "Tìm trên trang / mở Command Palette",
				group: "Điều hướng" as const,
				handler: (e: KeyboardEvent) => {
					e.preventDefault();
					const searchEl = document.querySelector<HTMLInputElement>(
						'input[data-page-search="true"]:not(:disabled)',
					);
					if (searchEl && searchEl.offsetParent !== null) {
						searchEl.focus();
						searchEl.select();
						return;
					}
					setCommandOpen(true);
				},
			},
		];
	}, [navigate, semanticEnabled, toggleSidebarCollapsed]);

	useRegisterShortcuts(globalNavShortcuts);

	return (
		<div className="flex min-h-screen bg-background text-foreground">
			{/* Keyboard Skip Link */}
			<a
				href="#main-content"
				className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-modal focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
			>
				Chuyển tới nội dung chính
			</a>

			{/* Mobile backdrop */}
			<AnimatePresence>
				{mobileNavOpen && (
					<motion.div
						role="presentation"
						initial={{ opacity: 0 }}
						animate={{ opacity: 1 }}
						exit={{ opacity: 0 }}
						transition={{ duration: 0.16, ease: MOTION_EASE }}
						onClick={() => setMobileNavOpen(false)}
						className="fixed inset-0 z-dropdown bg-black/60 backdrop-blur-[2px] md:hidden"
					/>
				)}
			</AnimatePresence>

			{/* Grouped Collapsible Sidebar */}
			<aside
				ref={asideRef}
				id="main-navigation"
				data-overlay-open={mobileNavOpen ? "true" : undefined}
				onTouchStart={(e) => {
					if (!mobileNavOpen) return;
					const touch = e.touches[0];
					if (touch) {
						touchStartRef.current = { x: touch.clientX, y: touch.clientY };
					}
				}}
				onTouchEnd={(e) => {
					if (!mobileNavOpen || !touchStartRef.current) return;
					const touch = e.changedTouches[0];
					if (touch) {
						const dx = touch.clientX - touchStartRef.current.x;
						const dy = touch.clientY - touchStartRef.current.y;
						if (dx < -50 && Math.abs(dy) < 40) {
							setMobileNavOpen(false);
						}
					}
					touchStartRef.current = null;
				}}
				className={cn(
					"fixed z-overlay flex h-full w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-all duration-200 md:visible md:translate-x-0",
					sidebarCollapsed ? "md:w-[72px]" : "md:w-64",
					mobileNavOpen
						? "visible translate-x-0"
						: "invisible -translate-x-full",
				)}
			>
				{/* Brand Header */}
				<div
					className={cn(
						"flex h-16 shrink-0 items-center border-b border-sidebar-border px-5",
						sidebarCollapsed && "md:justify-center md:px-0",
					)}
				>
					<Link
						to="/"
						className="flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
					>
						<div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-brand-orange to-brand-coral text-primary-foreground shadow-sm">
							<BookOpen className="size-5" aria-hidden="true" />
						</div>
						<div className={cn("min-w-0", sidebarCollapsed && "md:hidden")}>
							<span className="block font-heading text-xl leading-none font-extrabold tracking-tight text-sidebar-foreground">
								Manga<span className="text-primary">List</span>
							</span>
							<span className="mt-0.5 block text-xs font-medium text-muted-foreground">
								Reviews & Vision
							</span>
						</div>
					</Link>
				</div>

				{/* Grouped Navigation */}
				<nav
					aria-label="Điều hướng chính"
					className={cn(
						"flex-1 space-y-5 overflow-y-auto px-3 py-4",
						sidebarCollapsed && "md:space-y-2 md:px-2",
					)}
				>
					{navGroups.map((group, groupIdx) => (
						<div key={group.id} className="space-y-1">
							{groupIdx > 0 && sidebarCollapsed && (
								<Separator className="my-2 hidden bg-sidebar-border md:block" />
							)}
							<p
								className={cn(
									"px-3.5 pb-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase",
									sidebarCollapsed && "md:hidden",
								)}
							>
								{group.label}
							</p>
							{group.items.map((item) => {
								const Icon = item.icon;
								const badgeCount =
									item.badgeKey === "downloads" ? activeTasksCount : 0;

								const linkNode = (
									<NavLink
										key={item.id}
										to={item.to}
										end={item.end}
										aria-label={item.label}
										onClick={() => setMobileNavOpen(false)}
										className={({ isActive }) =>
											cn(
												"group relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[15px] leading-snug font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
												sidebarCollapsed && "md:justify-center md:px-0",
												isActive
													? "bg-primary/12 text-primary font-semibold before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-r-full before:bg-primary"
													: "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
											)
										}
									>
										<Icon className="size-5 shrink-0" aria-hidden="true" />
										<span
											className={cn(
												"min-w-0 flex-1 truncate",
												sidebarCollapsed && "md:hidden",
											)}
										>
											{item.label}
										</span>
										{badgeCount > 0 && (
											<Badge
												variant="secondary"
												className={cn(
													"h-5 px-1.5 font-mono text-2xs font-bold",
													sidebarCollapsed &&
														"md:absolute md:top-1 md:right-1 md:h-4 md:min-w-4 md:px-1",
												)}
											>
												{badgeCount}
											</Badge>
										)}
									</NavLink>
								);

								if (!sidebarCollapsed) {
									return linkNode;
								}

								return (
									<Tooltip key={item.id}>
										<TooltipTrigger asChild>{linkNode}</TooltipTrigger>
										<TooltipContent side="right" className="hidden md:block">
											{item.label}
										</TooltipContent>
									</Tooltip>
								);
							})}
						</div>
					))}
				</nav>

				{/* Sidebar Footer */}
				<div
					className={cn(
						"border-t border-sidebar-border px-3 py-2.5 text-xs text-muted-foreground",
						sidebarCollapsed && "md:hidden",
					)}
				>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setHelpOpen(true)}
						className="h-8 w-full justify-between px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
					>
						<span className="flex items-center gap-1.5 truncate">
							<Keyboard className="size-3.5 shrink-0" aria-hidden="true" />
							<span>Phím tắt</span>
						</span>
						{singleKeyShortcuts ? (
							<Kbd>?</Kbd>
						) : (
							<span className="text-xs text-muted-foreground">Tùy chỉnh</span>
						)}
					</Button>
				</div>
			</aside>

			{/* Main Column */}
			<div
				inert={mobileNavOpen ? true : undefined}
				className={cn(
					"flex min-h-screen min-w-0 flex-1 flex-col transition-[margin] duration-200",
					sidebarCollapsed ? "md:ml-[72px]" : "md:ml-64",
				)}
			>
				{/* Dynamic Context Header */}
				<header className="sticky top-0 z-sticky flex h-16 items-center justify-between gap-2 border-b border-border bg-card/90 px-3 backdrop-blur-md sm:px-5">
					<div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
						<Button
							ref={mobileMenuTriggerRef}
							type="button"
							variant="ghost"
							size="icon"
							aria-label="Mở menu"
							aria-controls="main-navigation"
							aria-expanded={mobileNavOpen}
							onClick={() => setMobileNavOpen((prev) => !prev)}
							className="size-9 shrink-0 rounded-xl md:hidden"
						>
							<Menu className="size-5" />
						</Button>

						<Tooltip>
							<TooltipTrigger asChild>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									aria-label={
										sidebarCollapsed
											? "Mở rộng thanh điều hướng"
											: "Thu gọn thanh điều hướng"
									}
									aria-controls="main-navigation"
									aria-expanded={!sidebarCollapsed}
									onClick={toggleSidebarCollapsed}
									className="hidden size-9 shrink-0 rounded-xl text-muted-foreground hover:text-foreground md:inline-flex"
								>
									{sidebarCollapsed ? (
										<PanelLeftOpen className="size-5" />
									) : (
										<PanelLeftClose className="size-5" />
									)}
								</Button>
							</TooltipTrigger>
							<TooltipContent side="bottom" className="flex items-center gap-2">
								<span>
									{sidebarCollapsed
										? "Mở rộng thanh điều hướng"
										: "Thu gọn thanh điều hướng"}
								</span>
								{singleKeyShortcuts && <Kbd>\</Kbd>}
							</TooltipContent>
						</Tooltip>

						{/* Breadcrumb (sm+) and compact current title (mobile) */}
						<div className="min-w-0 flex-1">
							<Breadcrumb className="hidden sm:block">
								<BreadcrumbList className="flex-nowrap text-sm">
									{routeMeta.breadcrumbs.map((crumb, idx) => {
										const isLast = idx === routeMeta.breadcrumbs.length - 1;
										return (
											<React.Fragment
												key={`${crumb.to ?? "current"}-${crumb.label}`}
											>
												{idx > 0 && <BreadcrumbSeparator />}
												<BreadcrumbItem className="min-w-0">
													{isLast ? (
														<BreadcrumbPage className="truncate font-heading text-base font-bold text-foreground sm:text-lg">
															{crumb.label}
														</BreadcrumbPage>
													) : crumb.to ? (
														<BreadcrumbLink asChild>
															<Link
																to={crumb.to}
																className="truncate font-medium"
															>
																{crumb.label}
															</Link>
														</BreadcrumbLink>
													) : (
														<span className="truncate font-medium text-muted-foreground">
															{crumb.label}
														</span>
													)}
												</BreadcrumbItem>
											</React.Fragment>
										);
									})}
								</BreadcrumbList>
							</Breadcrumb>
							<span className="block truncate font-heading text-base font-bold text-foreground sm:hidden">
								{routeMeta.title}
							</span>
						</div>
					</div>

					{/* Right Utility Cluster */}
					<div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
						{/* Command Palette Trigger */}
						<Button
							type="button"
							variant="outline"
							size="sm"
							aria-label="Tìm kiếm và lệnh nhanh (Ctrl+K)"
							onClick={() => setCommandOpen(true)}
							className="h-9 gap-2 rounded-xl bg-muted/40 px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground lg:min-w-[240px] lg:justify-between lg:px-3"
						>
							<span className="flex items-center gap-2">
								<Search className="size-4 shrink-0" aria-hidden="true" />
								<span className="hidden lg:inline">Tìm nhanh...</span>
							</span>
							<span className="hidden items-center gap-1 lg:inline-flex">
								<Kbd>Ctrl</Kbd>
								<Kbd>K</Kbd>
							</span>
						</Button>

						<Tooltip>
							<TooltipTrigger asChild>
								{streamRules.enabled ? (
									<Button
										type="button"
										variant="destructive"
										size="sm"
										data-testid="stream-mode-header-toggle"
										aria-label="Chế độ stream: BẬT — Bấm để tắt"
										onClick={() => void toggleStreamMode(false)}
										className="h-9 shrink-0 gap-1.5 rounded-xl px-2.5 text-xs font-bold shadow-xs"
									>
										<ShieldAlert
											className="size-4 shrink-0"
											aria-hidden="true"
										/>
										<span className="hidden sm:inline">Chế độ stream: BẬT</span>
										<span className="sm:hidden">Stream</span>
									</Button>
								) : (
									<Button
										type="button"
										variant="ghost"
										size="icon"
										data-testid="stream-mode-header-toggle"
										aria-label="Bật Chế độ stream"
										onClick={() => void toggleStreamMode(true)}
										className="size-9 shrink-0 rounded-xl text-muted-foreground hover:text-foreground"
									>
										<Shield className="size-5" aria-hidden="true" />
									</Button>
								)}
							</TooltipTrigger>
							<TooltipContent side="bottom">
								{streamRules.enabled
									? "Chế độ stream đang BẬT (che bìa ở server). Bấm để tắt."
									: "Bật chế độ stream (che bìa 18+ ở server)"}
							</TooltipContent>
						</Tooltip>

						<LiveActivityPill />
						<ThemeToggle />

						<Button
							type="button"
							variant="ghost"
							size="icon"
							onClick={() => setIsSettingsOpen(true)}
							aria-label="Cài đặt nhanh"
							title="Cài đặt nhanh"
							className="size-9 rounded-xl text-muted-foreground hover:text-foreground"
						>
							<Settings className="size-5" />
						</Button>
					</div>
				</header>

				{/* Route announcer for screen readers */}
				<div aria-live="polite" aria-atomic="true" className="sr-only">
					{routeAnnouncement}
				</div>

				{/* Page Content */}
				<main
					ref={mainContentRef}
					id="main-content"
					tabIndex={-1}
					className="min-w-0 flex-1 p-2.5 outline-none sm:p-4 lg:p-5"
				>
					<Suspense fallback={<DefaultPageSkeleton />}>
						<PageTransition pageKey={location.pathname}>
							<Outlet />
						</PageTransition>
					</Suspense>
				</main>
			</div>

			{/* Command Palette (Ctrl+K) */}
			<CommandPalette
				open={commandOpen}
				onOpenChange={setCommandOpen}
				semanticEnabled={semanticEnabled}
				onOpenQuickSettings={() => setIsSettingsOpen(true)}
				onToggleSidebar={toggleSidebarCollapsed}
			/>

			{/* Quick Global Settings Modal */}
			<GlobalSettingsDialog
				open={isSettingsOpen}
				onOpenChange={setIsSettingsOpen}
				semanticEnabled={semanticEnabled}
				onSemanticEnabledChange={setSemanticEnabled}
			/>

			{/* Global live telemetry & activity console drawer */}
			<LiveActivityDrawer sidebarCollapsed={sidebarCollapsed} />

			{/* Global floating download widget */}
			<DownloadWidget />

			{/* Floating Scroll To Top Button */}
			<ScrollToTopButton />

			{/* Floating chord hint card (shows after 400ms waiting for second key) */}
			{pendingChord?.visible && (
				<div
					role="status"
					aria-live="polite"
					className="fixed bottom-4 left-1/2 z-overlay w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl border border-border bg-popover/95 p-3 text-popover-foreground shadow-xl backdrop-blur-md"
				>
					<div className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
						<span>Đi tới sau phím</span>
						<Kbd>{pendingChord.prefix.toUpperCase()}</Kbd>
					</div>
					<div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
						{pendingChord.candidates
							.filter((c) => c.enabled !== false)
							.map((c) => {
								const tokens = formatShortcutKeys(c.keys);
								const second = tokens[1]?.join("+") ?? "";
								return (
									<div
										key={c.id}
										className="flex items-center justify-between gap-1.5 truncate"
									>
										<span className="truncate text-foreground">
											{c.label.replace(/^Đi tới\s+/, "")}
										</span>
										<Kbd>{second}</Kbd>
									</div>
								);
							})}
					</div>
				</div>
			)}

			{/* Task Completion Popup */}
			<SteamNotification />

			{/* Optional falling sakura petals (#15) */}
			{showSakuraPetals && (
				<Suspense fallback={null}>
					<LazySakuraPetals />
				</Suspense>
			)}
		</div>
	);
};

export default Layout;
