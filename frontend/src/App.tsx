import { MotionConfig } from "motion/react";
import type React from "react";
import { lazy, Suspense } from "react";
import {
	createBrowserRouter,
	Navigate,
	Outlet,
	RouterProvider,
	useLocation,
	useParams,
} from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "./components/common/ErrorBoundary";
import Layout from "./components/layout/Layout";
import {
	DefaultPageSkeleton,
	ReaderPageSkeleton,
} from "./components/loading/PageSkeletons";
import { ShortcutHelp } from "./components/shortcuts/ShortcutHelp";
import { ActivityProvider } from "./hooks/useActivityTracker";
import { AlertProvider } from "./hooks/useAlert";
import { AppearanceProvider, useAppearance } from "./hooks/useAppearance";
import { ConfirmProvider } from "./hooks/useConfirm";
import { DownloadProvider } from "./hooks/useDownload";
import { ShortcutProvider } from "./hooks/useShortcuts";

const MangaListPage = lazy(() => import("./pages/MangaListPage"));
const MangaDetailPage = lazy(() => import("./pages/MangaDetailPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
const InsightsPage = lazy(() => import("./pages/InsightsPage"));
const TagsPage = lazy(() => import("./pages/TagsPage"));
const ListsPage = lazy(() => import("./pages/ListsPage"));
const ListDetailPage = lazy(() => import("./pages/ListDetailPage"));
const TierlistsPage = lazy(() => import("./pages/TierlistsPage"));
const TierlistNewPage = lazy(() => import("./pages/TierlistNewPage"));
const TierlistBoardPage = lazy(() => import("./pages/TierlistBoardPage"));
const AuthorDetailPage = lazy(() => import("./pages/AuthorDetailPage"));
const ImageToolsPage = lazy(() => import("./pages/ImageToolsPage"));
const DownloadsPage = lazy(() => import("./pages/DownloadsPage"));
const SyncManagerPage = lazy(() => import("./pages/SyncManagerPage"));
const AuditLogsPage = lazy(() => import("./pages/AuditLogsPage"));
const MangaReaderPage = lazy(() => import("./pages/MangaReaderPage"));
const PanelWordsDetectorPage = lazy(
	() => import("./pages/PanelWordsDetectorPage"),
);
const TranslationStudioPage = lazy(
	() => import("./pages/TranslationStudioPage"),
);
const DataLakePoolPage = lazy(() => import("./pages/DataLakePoolPage"));
const SemanticLabPage = lazy(() => import("./pages/SemanticLabPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const DesignSystemPage = lazy(() => import("./pages/DesignSystemPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

const MANGA_TAB_SET = new Set([
	"chapters",
	"panels",
	"reviews",
	"art",
	"recommendations",
	"logs",
]);

const MangaTabRedirect: React.FC = () => {
	const { id, tab } = useParams<{ id: string; tab: string }>();
	const location = useLocation();
	const next = new URLSearchParams(location.search);
	if (
		!tab ||
		tab === "details" ||
		tab === "overview" ||
		!MANGA_TAB_SET.has(tab)
	) {
		next.delete("tab");
	} else {
		next.set("tab", tab);
	}
	const search = next.toString();
	return (
		<Navigate
			to={{ pathname: `/manga/${id}`, search: search ? `?${search}` : "" }}
			replace
		/>
	);
};

/**
 * Root route layout inside Data Router so ActivityProvider (`useLocation`)
 * and ShortcutProvider have full router context (T3.6).
 */
const RootProvidersLayout: React.FC = () => {
	const { singleKeyShortcuts, setSingleKeyShortcuts } = useAppearance();
	return (
		<AlertProvider>
			<ConfirmProvider>
				<DownloadProvider>
					<TooltipProvider>
						<ShortcutProvider
							singleKeyShortcutsOverride={singleKeyShortcuts}
							onSingleKeyShortcutsChange={setSingleKeyShortcuts}
						>
							<ActivityProvider>
								<ErrorBoundary>
									<Suspense fallback={<DefaultPageSkeleton />}>
										<Outlet />
									</Suspense>
									<Toaster
										position="top-center"
										offset={{ top: 64 }}
										mobileOffset={{ top: 60 }}
										richColors
										closeButton
									/>
									<ShortcutHelp />
								</ErrorBoundary>
							</ActivityProvider>
						</ShortcutProvider>
					</TooltipProvider>
				</DownloadProvider>
			</ConfirmProvider>
		</AlertProvider>
	);
};

const router = createBrowserRouter([
	{
		path: "/",
		element: <RootProvidersLayout />,
		children: [
			{
				path: "manga/:id/read/:chapterId",
				element: (
					<Suspense fallback={<ReaderPageSkeleton />}>
						<MangaReaderPage />
					</Suspense>
				),
			},
			{
				element: <Layout />,
				children: [
					{ index: true, element: <MangaListPage /> },
					{ path: "manga/:id", element: <MangaDetailPage /> },
					{ path: "manga/:id/:tab", element: <MangaTabRedirect /> },
					{
						path: "panel-words-detector",
						element: <PanelWordsDetectorPage />,
					},
					{
						path: "panels",
						element: <Navigate to="/panel-words-detector" replace />,
					},
					{ path: "analytics", element: <AnalyticsPage /> },
					{ path: "insights", element: <InsightsPage /> },
					{
						path: "analytics-lab",
						element: <Navigate to="/insights?view=explorer" replace />,
					},
					{ path: "tags", element: <TagsPage /> },
					{ path: "lists", element: <ListsPage /> },
					{ path: "lists/:id", element: <ListDetailPage /> },
					{ path: "tierlists", element: <TierlistsPage /> },
					{ path: "tierlists/new", element: <TierlistNewPage /> },
					{ path: "tierlists/:id", element: <TierlistBoardPage /> },
					{ path: "author/:id/:slug", element: <AuthorDetailPage /> },
					{ path: "author/:name", element: <AuthorDetailPage /> },
					{ path: "tools", element: <ImageToolsPage /> },
					{ path: "downloads", element: <DownloadsPage /> },
					{ path: "sync", element: <SyncManagerPage /> },
					{ path: "audit-logs", element: <AuditLogsPage /> },
					{
						path: "audit",
						element: <Navigate to="/audit-logs" replace />,
					},
					{ path: "translation", element: <TranslationStudioPage /> },
					{
						path: "studio",
						element: <Navigate to="/translation" replace />,
					},
					{ path: "datalake-pool", element: <DataLakePoolPage /> },
					{
						path: "reader-pool",
						element: <Navigate to="/datalake-pool" replace />,
					},
					{ path: "semantic-lab", element: <SemanticLabPage /> },
					{ path: "settings", element: <SettingsPage /> },
					{ path: "design-system", element: <DesignSystemPage /> },
					{ path: "*", element: <NotFoundPage /> },
				],
			},
		],
	},
]);

const AppShell: React.FC = () => {
	const { motion } = useAppearance();
	const motionPref =
		motion === "full" ? "never" : motion === "off" ? "always" : "user";

	return (
		<MotionConfig reducedMotion={motionPref}>
			<RouterProvider router={router} />
		</MotionConfig>
	);
};

export const App: React.FC = () => {
	return (
		<AppearanceProvider>
			<AppShell />
		</AppearanceProvider>
	);
};

export default App;
