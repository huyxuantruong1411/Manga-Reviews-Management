import type React from "react";
import { getTagBadgePresentation } from "@/lib/tagContrast";
import { MALExtendedMetadataPanel } from "../../components/manga/MALExtendedMetadataPanel";
import {
	getDemographicBadge,
	getTrackerIcon,
	getTrackerStyle,
} from "./detailHelpers";
import { useMangaDetailContext } from "./MangaDetailContext";

export const MangaMetadataShowcase: React.FC = () => {
	const { manga, genres, themes, formats, trackers } = useMangaDetailContext();
	return (
		<>
			{/* Tracker Metadata Showcase Card */}
			{manga.tracker_metadata && (
				<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm space-y-4">
					<div className="flex items-center justify-between border-b border-[var(--border-primary)] pb-3">
						<h3 className="text-sm font-extrabold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-2">
							<span className="w-2.5 h-2.5 rounded-full bg-purple-500 animate-pulse"></span>
							Tracker Intelligence (AniList & MyAnimeList)
						</h3>
						{manga.tracker_metadata.fetched_at && (
							<span className="text-[10px] text-[var(--text-secondary)] font-medium">
								Last updated:{" "}
								{new Date(manga.tracker_metadata.fetched_at).toLocaleString()}
							</span>
						)}
					</div>

					<div className="grid grid-cols-2 md:grid-cols-4 gap-4">
						{/* AniList Score */}
						{manga.tracker_metadata.anilist?.average_score != null && (
							<div className="p-3.5 bg-blue-500/10 border border-blue-500/20 rounded-2xl flex items-center justify-between">
								<div>
									<span className="text-[10px] uppercase font-bold text-blue-500 block">
										AniList Score
									</span>
									<span className="text-xl font-extrabold text-blue-600 dark:text-blue-400">
										{manga.tracker_metadata.anilist.average_score}%
									</span>
								</div>
								{manga.tracker_metadata.anilist.popularity != null && (
									<span className="text-[11px] font-bold text-blue-500 bg-blue-500/20 px-2 py-1 rounded-lg">
										{(manga.tracker_metadata.anilist.popularity / 1000).toFixed(
											1,
										)}
										k users
									</span>
								)}
							</div>
						)}

						{/* MAL Score */}
						{manga.tracker_metadata.myanimelist?.score != null && (
							<div className="p-3.5 bg-sky-500/10 border border-sky-500/20 rounded-2xl flex items-center justify-between">
								<div>
									<span className="text-[10px] uppercase font-bold text-sky-500 block">
										MAL Score
									</span>
									<span className="text-xl font-extrabold text-sky-600 dark:text-sky-400">
										★ {manga.tracker_metadata.myanimelist.score}
									</span>
								</div>
								{manga.tracker_metadata.myanimelist.rank != null && (
									<span className="text-[11px] font-bold text-sky-500 bg-sky-500/20 px-2 py-1 rounded-lg">
										#{manga.tracker_metadata.myanimelist.rank}
									</span>
								)}
							</div>
						)}

						{/* Source */}
						{manga.tracker_metadata.combined?.source && (
							<div className="p-3.5 bg-purple-500/10 border border-purple-500/20 rounded-2xl">
								<span className="text-[10px] uppercase font-bold text-purple-500 block">
									Original Source
								</span>
								<span className="text-sm font-bold text-purple-600 dark:text-purple-300 capitalize">
									{manga.tracker_metadata.combined.source.replace(/_/g, " ")}
								</span>
							</div>
						)}

						{/* Format */}
						{manga.tracker_metadata.combined?.format && (
							<div className="p-3.5 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl">
								<span className="text-[10px] uppercase font-bold text-emerald-500 block">
									Format
								</span>
								<span className="text-sm font-bold text-emerald-600 dark:text-emerald-300 uppercase">
									{manga.tracker_metadata.combined.format}
								</span>
							</div>
						)}
					</div>
				</div>
			)}

			{/* MAL Extended Metadata Panel */}
			{manga.tracker_metadata?.mal_extended && (
				<MALExtendedMetadataPanel
					metadata={manga.tracker_metadata.mal_extended}
				/>
			)}

			{/* Grouped Metadata Grid */}
			<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm">
				<div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-6">
					{(
						[
							["Thể loại", genres],
							["Chủ đề", themes],
						] as const
					).map(([label, list]) => (
						<div key={label} className="space-y-2">
							<span className="text-[10px] font-extrabold text-[var(--text-secondary)] uppercase tracking-wider block">
								{label}
							</span>
							<div className="flex flex-wrap gap-1.5">
								{list.length > 0 ? (
									list.map((tag: any) => {
										const badge = getTagBadgePresentation(tag.color);
										return (
											<span
												key={tag._id}
												className={`px-2 py-0.5 rounded text-[10px] font-semibold ${badge.className}`}
												style={badge.style}
											>
												{tag.name.en}
											</span>
										);
									})
								) : (
									<span className="text-xs text-muted-foreground italic">
										None
									</span>
								)}
							</div>
						</div>
					))}

					{/* Demographic */}
					<div className="space-y-2">
						<span className="text-[10px] font-extrabold text-[var(--text-secondary)] uppercase tracking-wider block">
							Demographic
						</span>
						<div>{getDemographicBadge(manga.publication_demographic)}</div>
					</div>

					{/* Format */}
					<div className="space-y-2">
						<span className="text-[10px] font-extrabold text-[var(--text-secondary)] uppercase tracking-wider block">
							Format
						</span>
						<div className="flex flex-wrap gap-1.5">
							{formats.length > 0 ? (
								formats.map((tag: any) => {
									const badge = getTagBadgePresentation(tag.color);
									return (
										<span
											key={tag._id}
											className={`px-2 py-0.5 rounded text-[10px] font-semibold ${badge.className}`}
											style={badge.style}
										>
											{tag.name.en}
										</span>
									);
								})
							) : (
								<span className="text-xs text-muted-foreground italic">
									None
								</span>
							)}
						</div>
					</div>

					{/* Track */}
					<div className="space-y-2">
						<span className="text-[10px] font-extrabold text-[var(--text-secondary)] uppercase tracking-wider block">
							Trackers
						</span>
						<div className="flex flex-wrap gap-1.5">
							{trackers.length > 0 ? (
								trackers.map((link: any) => (
									<a
										key={link.title}
										href={link.url}
										target="_blank"
										rel="noopener noreferrer"
										className={`inline-flex items-center space-x-1 px-2.5 py-1 text-[10px] font-bold rounded-xl border transition ${getTrackerStyle(link.title)}`}
									>
										{getTrackerIcon(link.title)}
										<span className="ml-1">{link.title}</span>
									</a>
								))
							) : (
								<span className="text-xs text-muted-foreground italic">
									None
								</span>
							)}
						</div>
					</div>
				</div>
			</div>
		</>
	);
};
