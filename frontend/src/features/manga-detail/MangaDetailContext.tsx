import { createContext, useContext } from "react";

// biome-ignore lint/suspicious/noExplicitAny: internal view-model context bridging split modules
export type MangaDetailViewModel = any;

const MangaDetailContext = createContext<MangaDetailViewModel | null>(null);

export const MangaDetailProvider = MangaDetailContext.Provider;

export function useMangaDetailContext(): MangaDetailViewModel {
	const ctx = useContext(MangaDetailContext);
	if (!ctx) {
		throw new Error(
			"useMangaDetailContext must be used inside MangaDetailProvider",
		);
	}
	return ctx;
}
