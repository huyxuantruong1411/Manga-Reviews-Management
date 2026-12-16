import { MotionConfig } from "motion/react";
import type React from "react";
import { lazy, Suspense } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/layout/Layout";

const MangaListPage = lazy(() => import("./pages/MangaListPage"));
const MangaDetailPage = lazy(() => import("./pages/MangaDetailPage"));
const AnalyticsPage = lazy(() => import("./pages/AnalyticsPage"));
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

import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "./components/common/ErrorBoundary";
import {
	DefaultPageSkeleton,
	ReaderPageSkeleton,
} from "./components/loading/PageSkeletons";
import { ActivityProvider } from "./hooks/useActivityTracker";
import { AlertProvider } from "./hooks/useAlert";
import { ConfirmProvider } from "./hooks/useConfirm";
import { DownloadProvider } from "./hooks/useDownload";

export const App: React.FC = () => {
	return (
		<MotionConfig reducedMotion="user">
			<BrowserRouter>
				<AlertProvider>
					<ConfirmProvider>
						<DownloadProvider>
							<TooltipProvider>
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
														path="panel-words-detector"
														element={<PanelWordsDetectorPage />}
													/>
													<Route
														path="panels"
														element={<PanelWordsDetectorPage />}
													/>
													<Route path="analytics" element={<AnalyticsPage />} />
													<Route
														path="analytics-lab"
														element={
															<Navigate to="/analytics?tab=olap-lab" replace />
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
													<Route path="downloads" element={<DownloadsPage />} />
													<Route path="sync" element={<SyncManagerPage />} />
													<Route
														path="audit-logs"
														element={<AuditLogsPage />}
													/>
													<Route path="audit" element={<AuditLogsPage />} />
													<Route
														path="translation"
														element={<TranslationStudioPage />}
													/>
													<Route
														path="studio"
														element={<TranslationStudioPage />}
													/>
													<Route
														path="datalake-pool"
														element={<DataLakePoolPage />}
													/>
													<Route
														path="reader-pool"
														element={<DataLakePoolPage />}
													/>
													<Route
														path="semantic-lab"
														element={<SemanticLabPage />}
													/>
													<Route
														path="*"
														element={
															<div className="p-8 text-center space-y-4">
																<h1>Không tìm thấy trang</h1>
																<Link to="/" className="underline">
																	Về thư viện manga
																</Link>
															</div>
														}
													/>
												</Route>
											</Routes>
										</Suspense>
									</ErrorBoundary>
								</ActivityProvider>
							</TooltipProvider>
						</DownloadProvider>
					</ConfirmProvider>
				</AlertProvider>
			</BrowserRouter>
		</MotionConfig>
	);
};

export default App;
