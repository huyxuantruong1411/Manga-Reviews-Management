import {
	Check,
	Edit2,
	FileText,
	Globe,
	Loader2,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import type React from "react";
import {
	ALT_TITLE_LANGUAGES,
	getFlagInfo,
	getProviderIcon,
	getProviderStyle,
} from "../detailHelpers";
import { useMangaDetailContext } from "../MangaDetailContext";
import { renderMarkdown } from "../markdownRenderer";

export const DetailsOverviewTab: React.FC = () => {
	const {
		manga,
		activeTab,
		providers,
		isEditingAltTitles,
		handleStartEditAltTitles,
		setIsEditingAltTitles,
		handleSaveAltTitles,
		savingAltTitles,
		localAltTitles,
		handleDeleteAltTitle,
		newAltLang,
		setNewAltLang,
		newAltTitle,
		setNewAltTitle,
		handleAddAltTitle,
	} = useMangaDetailContext();
	return (
		<>
			{activeTab === "details" && (
				<div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
					{/* Synopsis (Col Span 2) */}
					<div className="lg:col-span-2 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 space-y-4 shadow-sm">
						<h3 className="text-lg font-bold flex items-center space-x-2 text-[var(--text-primary)]">
							<FileText size={18} className="text-[var(--brand-orange)]" />
							<span>Synopsis</span>
						</h3>
						<div className="text-sm leading-relaxed text-[var(--text-secondary)]">
							{renderMarkdown(manga.description)}
						</div>
						{providers.length > 0 && (
							<div className="pt-4 border-t border-[var(--border-primary)]/60 space-y-2">
								<span className="text-xs font-extrabold text-[var(--text-secondary)] uppercase tracking-wider block">
									Official Links & Retailers
								</span>
								<div className="flex flex-wrap gap-2.5">
									{providers.map((link: any, idx: number) => (
										<a
											key={idx}
											href={link.url}
											target="_blank"
											rel="noopener noreferrer"
											className={`inline-flex items-center space-x-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border transition ${getProviderStyle(link.title)}`}
										>
											{getProviderIcon(link.title)}
											<span>{link.title}</span>
										</a>
									))}
								</div>
							</div>
						)}
					</div>

					{/* Alternative Titles (Col Span 1) */}
					<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 space-y-4 shadow-sm overflow-hidden">
						<div className="flex justify-between items-center">
							<h3 className="text-base font-bold flex items-center space-x-2 text-[var(--text-primary)]">
								<Globe size={18} className="text-blue-500" />
								<span>Alternative Titles</span>
							</h3>
							{!isEditingAltTitles ? (
								<button
									type="button"
									onClick={handleStartEditAltTitles}
									className="flex items-center space-x-1.5 px-3 py-1.5 border border-[var(--border-primary)] rounded-xl hover:bg-gray-100 dark:hover:bg-zinc-800 font-bold text-xs transition text-[var(--text-secondary)]"
								>
									<Edit2 size={12} />
									<span>Edit</span>
								</button>
							) : (
								<div className="flex items-center space-x-2">
									<button
										type="button"
										onClick={handleSaveAltTitles}
										disabled={savingAltTitles}
										className="flex items-center space-x-1 px-3 py-1.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl transition shadow-sm"
									>
										{savingAltTitles ? (
											<Loader2 size={12} className="animate-spin" />
										) : (
											<Check size={12} />
										)}
										<span>Save</span>
									</button>
									<button
										type="button"
										onClick={() => setIsEditingAltTitles(false)}
										disabled={savingAltTitles}
										className="flex items-center space-x-1 px-3 py-1.5 border border-[var(--border-primary)] rounded-xl hover:bg-gray-100 dark:hover:bg-zinc-800 font-bold text-xs transition text-[var(--text-secondary)]"
									>
										<X size={12} />
										<span>Cancel</span>
									</button>
								</div>
							)}
						</div>

						{!isEditingAltTitles ? (
							manga.alt_titles && manga.alt_titles.length > 0 ? (
								<div className="overflow-x-auto max-h-[460px] overflow-y-auto pr-1">
									<table className="w-full text-left border-collapse">
										<tbody>
											{manga.alt_titles.map((alt: any, idx: number) => {
												let lang = "en";
												let title = alt;
												if (alt.includes("|")) {
													const parts = alt.split("|");
													lang = parts[0];
													title = parts.slice(1).join("|");
												}
												const flag = getFlagInfo(lang);
												return (
													<tr
														key={idx}
														className="border-b border-[var(--border-primary)]/40 last:border-0"
													>
														<td className="py-2.5 pr-3 text-xs font-semibold text-[var(--text-secondary)] whitespace-nowrap w-[75px] align-middle">
															<div className="flex items-center space-x-1.5">
																<img
																	src={flag.flagUrl}
																	alt={flag.label}
																	className="w-5 h-3.5 object-cover rounded shadow-sm shrink-0"
																	onError={(e) => {
																		(e.target as HTMLImageElement).src =
																			"https://flagcdn.com/w20/us.png";
																	}}
																/>
																<span className="min-w-[20px]">
																	{flag.label}
																</span>
																{flag.isRomanized && (
																	<span className="px-1 py-0.5 text-[8px] bg-zinc-100 dark:bg-zinc-800 text-[var(--text-secondary)] border border-[var(--border-primary)] rounded font-mono font-bold uppercase scale-90">
																		RO
																	</span>
																)}
															</div>
														</td>
														<td className="py-2.5 text-xs text-[var(--text-primary)] font-medium break-words align-middle">
															{title}
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
							) : (
								<div className="text-xs text-[var(--text-secondary)] italic py-4 text-center">
									No alternative titles available. Click Edit to add titles.
								</div>
							)
						) : (
							<div className="space-y-4">
								{localAltTitles.length > 0 ? (
									<div className="overflow-x-auto max-h-[360px] overflow-y-auto pr-1">
										<table className="w-full text-left border-collapse">
											<tbody>
												{localAltTitles.map((alt: any, idx: number) => {
													let lang = "en";
													let title = alt;
													if (alt.includes("|")) {
														const parts = alt.split("|");
														lang = parts[0];
														title = parts.slice(1).join("|");
													}
													const flag = getFlagInfo(lang);
													return (
														<tr
															key={idx}
															className="border-b border-[var(--border-primary)]/40 last:border-0"
														>
															<td className="py-2.5 pr-3 text-xs font-semibold text-[var(--text-secondary)] whitespace-nowrap w-[75px] align-middle">
																<div className="flex items-center space-x-1.5">
																	<img
																		src={flag.flagUrl}
																		alt={flag.label}
																		className="w-5 h-3.5 object-cover rounded shadow-sm shrink-0"
																		onError={(e) => {
																			(e.target as HTMLImageElement).src =
																				"https://flagcdn.com/w20/us.png";
																		}}
																	/>
																	<span className="min-w-[20px]">
																		{flag.label}
																	</span>
																	{flag.isRomanized && (
																		<span className="px-1 py-0.5 text-[8px] bg-zinc-100 dark:bg-zinc-800 text-[var(--text-secondary)] border border-[var(--border-primary)] rounded font-mono font-bold uppercase scale-90">
																			RO
																		</span>
																	)}
																</div>
															</td>
															<td className="py-2.5 text-xs text-[var(--text-primary)] font-medium break-words align-middle">
																{title}
															</td>
															<td className="py-2.5 text-right w-8 align-middle">
																<button
																	type="button"
																	onClick={() => handleDeleteAltTitle(idx)}
																	className="p-1 hover:bg-red-50 dark:hover:bg-red-950/20 text-red-500 rounded transition"
																	title="Delete alternative title"
																>
																	<Trash2 size={13} />
																</button>
															</td>
														</tr>
													);
												})}
											</tbody>
										</table>
									</div>
								) : (
									<div className="text-xs text-[var(--text-secondary)] italic py-2 text-center">
										No alternative titles. Use the form below to add.
									</div>
								)}

								{/* Add new Alt Title Form */}
								<div className="pt-3 border-t border-[var(--border-primary)]/40 space-y-2.5">
									<div className="flex items-center gap-2">
										<label
											htmlFor="new-alt-lang-select"
											className="text-xs font-semibold text-[var(--text-secondary)] shrink-0"
										>
											Language:
										</label>
										<select
											id="new-alt-lang-select"
											value={newAltLang}
											onChange={(e) => setNewAltLang(e.target.value)}
											className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-orange)] cursor-pointer"
										>
											{ALT_TITLE_LANGUAGES.map((lang) => (
												<option key={lang.code} value={lang.code}>
													{lang.label}
												</option>
											))}
										</select>
									</div>
									<div className="flex items-center gap-2">
										<input
											type="text"
											value={newAltTitle}
											onChange={(e) => setNewAltTitle(e.target.value)}
											onKeyDown={(e) => {
												if (e.key === "Enter") {
													e.preventDefault();
													handleAddAltTitle();
												}
											}}
											placeholder="Enter alternative title..."
											className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder-zinc-400 focus:outline-none focus:ring-1 focus:ring-[var(--brand-orange)] transition"
										/>
										<button
											type="button"
											onClick={handleAddAltTitle}
											className="px-3 py-1.5 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground font-bold text-xs rounded-xl flex items-center space-x-1 transition shadow-sm shrink-0 active:scale-95"
										>
											<Plus size={13} />
											<span>Add</span>
										</button>
									</div>
								</div>
							</div>
						)}
					</div>
				</div>
			)}
		</>
	);
};
