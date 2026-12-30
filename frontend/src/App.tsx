import { MotionConfig } from "motion/react";
import type React from "react";
import { lazy, Suspense } from "react";
import {
	BrowserRouter,
	Navigate,
	Route,
	Routes,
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

const AppShell: React.FC = () => {
	const { motion, singleKeyShortcuts, setSingleKeyShortcuts } = useAppearance();
	const motionPref =
		motion === "full" ? "never" : motion === "off" ? "always" : "user";

	return (
		<MotionConfig reducedMotion={motionPref}>
			<BrowserRouter>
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
												<Routes>
													{/* Dedicated full-screen MangaDex-style reader route */}
													<Route
														path="manga/:id/read/:chapterId"
														element={
															<Suspense fallback={<ReaderPageSkeleton />}>
																<MangaReaderPage />
															</Suspense>
														}
													/>

													<Route path="/" element={<Layout />}>
														<Route index element={<MangaListPage />} />
														<Route
															path="manga/:id"
															element={<MangaDetailPage />}
														/>
														<Route
															path="manga/:id/:tab"
															element={<MangaTabRedirect />}
														/>
														<Route
															path="panel-words-detector"
															element={<PanelWordsDetectorPage />}
														/>
														<Route
															path="panels"
															element={
																<Navigate to="/panel-words-detector" replace />
															}
														/>
														<Route
															path="analytics"
															element={<AnalyticsPage />}
														/>
														<Route path="insights" element={<InsightsPage />} />
														<Route
															path="analytics-lab"
															element={
																<Navigate
																	to="/insights?view=explorer"
																	replace
																/>
															}
														/>
														<Route path="tags" element={<TagsPage />} />
														<Route
															path="author/:id/:slug"
															element={<AuthorDetailPage />}
														/>
														<Route
															path="author/:name"
															element={<AuthorDetailPage />}
														/>
														<Route path="tools" element={<ImageToolsPage />} />
														<Route
															path="downloads"
															element={<DownloadsPage />}
														/>
														<Route path="sync" element={<SyncManagerPage />} />
														<Route
															path="audit-logs"
															element={<AuditLogsPage />}
														/>
														<Route
															path="audit"
															element={<Navigate to="/audit-logs" replace />}
														/>
														<Route
															path="translation"
															element={<TranslationStudioPage />}
														/>
														<Route
															path="studio"
															element={<Navigate to="/translation" replace />}
														/>
														<Route
															path="datalake-pool"
															element={<DataLakePoolPage />}
														/>
														<Route
															path="reader-pool"
															element={<Navigate to="/datalake-pool" replace />}
														/>
														<Route
															path="semantic-lab"
															element={<SemanticLabPage />}
														/>
														<Route path="settings" element={<SettingsPage />} />
														<Route
															path="design-system"
															element={<DesignSystemPage />}
														/>
														<Route path="*" element={<NotFoundPage />} />
													</Route>
												</Routes>
											</Suspense>
											<Toaster position="bottom-right" richColors closeButton />
											<ShortcutHelp />
										</ErrorBoundary>
									</ActivityProvider>
								</ShortcutProvider>
							</TooltipProvider>
						</DownloadProvider>
					</ConfirmProvider>
				</AlertProvider>
			</BrowserRouter>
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
