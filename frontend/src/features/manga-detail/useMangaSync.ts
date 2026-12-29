import { useState } from "react";
import client from "../../api/client";
import type { AuditLog, Manga } from "./types";

interface UseMangaSyncOptions {
	id: string | undefined;
	manga: Manga | null;
	setManga: React.Dispatch<React.SetStateAction<Manga | null>>;
	setHistory: React.Dispatch<React.SetStateAction<AuditLog[]>>;
	setCoversCount: React.Dispatch<React.SetStateAction<number>>;
	setRecsCount: React.Dispatch<React.SetStateAction<number>>;
}

export function useMangaSync({
	id,
	manga,
	setManga,
	setHistory,
	setCoversCount,
	setRecsCount,
}: UseMangaSyncOptions) {
	const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
	const [syncSteps, setSyncSteps] = useState<{
		metadata: "pending" | "running" | "completed" | "failed";
		covers: "pending" | "running" | "completed" | "failed";
		recommendations: "pending" | "running" | "completed" | "failed";
	}>({
		metadata: "pending",
		covers: "pending",
		recommendations: "pending",
	});
	const [syncStatusMsg, setSyncStatusMsg] = useState("");
	const [syncStats, setSyncStats] = useState<{
		coversSynced: number;
		coversFailed: number;
		recsSynced: number;
	}>({
		coversSynced: 0,
		coversFailed: 0,
		recsSynced: 0,
	});

	const [syncLogs, setSyncLogs] = useState<string[]>([]);
	const [syncProgress, setSyncProgress] = useState<number>(0);

	const addLog = (msg: string) => {
		const timestamp = new Date().toLocaleTimeString();
		setSyncLogs((prev) => [...prev, `[${timestamp}] ${msg}`]);
	};

	const handleSyncMetadata = async () => {
		if (!manga?.mangadex_id) return;
		setIsSyncModalOpen(true);
		setSyncLogs([]);
		setSyncProgress(5);
		setSyncSteps({
			metadata: "running",
			covers: "pending",
			recommendations: "pending",
		});
		setSyncStatusMsg("Connecting to MangaDex API and downloading metadata...");
		addLog("Connecting to MangaDex API...");

		let progressInterval: any = null;

		try {
			// Step 1: Metadata
			addLog("Step 1: Synchronizing catalog metadata...");
			const metaRes = await client.post(`/api/manga/${manga._id}/sync`);
			setManga((prev) => ({
				...prev,
				...metaRes.data,
				cover_url: metaRes.data.cover_url || prev?.cover_url || null,
			}));
			setSyncProgress(30);
			setSyncSteps((prev) => ({
				...prev,
				metadata: "completed",
				covers: "running",
			}));
			setSyncStatusMsg(
				"Metadata synced! Now scanning and fetching all Cover Arts...",
			);
			addLog("Metadata updated in database successfully.");

			// Step 2: Cover Arts
			addLog("Step 2: Scanning cover art assets on MangaDex...");

			let coverTick = 0;
			progressInterval = setInterval(() => {
				coverTick++;
				setSyncProgress((prev) => Math.min(prev + 3, 65));
				if (coverTick === 1)
					addLog("Resolving volume list & language locales...");
				if (coverTick === 2) addLog("Downloading cover art files...");
				if (coverTick === 3)
					addLog("Generating premium covers thumbnails (256px/512px)...");
				if (coverTick === 4) addLog("Saving assets to MinIO cloud storage...");
				if (coverTick === 5) addLog("Index caching in database...");
			}, 1500);

			try {
				const coverRes = await client.post(
					`/api/manga/${manga._id}/covers/sync`,
				);
				if (progressInterval) clearInterval(progressInterval);

				if (coverRes.data?.primary_cover_updated && coverRes.data?.cover_url) {
					setManga((prev) =>
						prev
							? {
									...prev,
									cover_url: coverRes.data.cover_url,
								}
							: prev,
					);
				}

				setSyncStats((prev) => ({
					...prev,
					coversSynced: coverRes.data.covers_synced || 0,
					coversFailed: coverRes.data.covers_failed || 0,
				}));
				setSyncProgress(70);
				setSyncSteps((prev) => ({
					...prev,
					covers: "completed",
					recommendations: "running",
				}));
				setSyncStatusMsg(
					`Downloaded ${coverRes.data.covers_synced || 0} covers successfully! Now syncing recommended titles...`,
				);
				addLog(
					`Step 2 complete: ${coverRes.data.covers_synced || 0} covers cached. (${coverRes.data.covers_failed || 0} failed)`,
				);
			} catch (covErr) {
				if (progressInterval) clearInterval(progressInterval);
				console.error("Cover sync failed:", covErr);
				setSyncProgress(70);
				setSyncSteps((prev) => ({
					...prev,
					covers: "failed",
					recommendations: "running",
				}));
				setSyncStatusMsg(
					"Failed to sync some cover arts. Moving to recommendations sync...",
				);
				addLog("Step 2 failure: An error occurred during cover art sync.");
			}

			// Step 3: Recommendations
			addLog("Step 3: Accessing similar titles and user recommendations...");
			let recTick = 0;
			progressInterval = setInterval(() => {
				recTick++;
				setSyncProgress((prev) => Math.min(prev + 4, 95));
				if (recTick === 1)
					addLog("Deduplicating local system library entries...");
				if (recTick === 2)
					addLog("Fetching external covers from MangaDex for match list...");
				if (recTick === 3)
					addLog("Writing recommendations cache inside MongoDB...");
			}, 1500);

			try {
				const recRes = await client.post(
					`/api/manga/${manga._id}/recommendations/sync`,
				);
				if (progressInterval) clearInterval(progressInterval);

				setSyncStats((prev) => ({
					...prev,
					recsSynced: recRes.data.recommendations_synced || 0,
				}));
				setSyncProgress(100);
				setSyncSteps((prev) => ({ ...prev, recommendations: "completed" }));
				setSyncStatusMsg("Sync complete! Cached recommendations successfully.");
				addLog(
					`Step 3 complete: ${recRes.data.recommendations_synced || 0} recommendations synchronized.`,
				);
				addLog("Sync execution finished successfully!");
			} catch (recErr) {
				if (progressInterval) clearInterval(progressInterval);
				console.error("Rec sync failed:", recErr);
				setSyncProgress(100);
				setSyncSteps((prev) => ({ ...prev, recommendations: "failed" }));
				setSyncStatusMsg("Failed to cache recommendations.");
				addLog("Step 3 failure: Failed to sync recommendations.");
			}

			// Reload counts and history in background
			try {
				const historyRes = await client.get(`/api/manga/${id}/history`);
				setHistory(historyRes.data);
			} catch (err) {
				console.error("Error reloading history:", err);
			}
			try {
				const coversRes = await client.get(`/api/manga/${id}/covers`);
				setCoversCount(coversRes.data.length);
			} catch (err) {
				console.error("Error reloading covers count:", err);
			}
			try {
				const recsRes = await client.get(`/api/manga/${id}/recommendations`);
				setRecsCount(recsRes.data.length);
			} catch (err) {
				console.error("Error reloading recommendations count:", err);
			}

			// Reload fresh manga details so any new covers/metadata are loaded immediately
			try {
				const freshMangaRes = await client.get(`/api/manga/${id}`);
				if (freshMangaRes.data) {
					setManga((prev) => ({
						...prev,
						...freshMangaRes.data,
						cover_url: freshMangaRes.data.cover_url || prev?.cover_url || null,
					}));
				}
			} catch (mErr) {
				console.error("Error refreshing manga after sync:", mErr);
			}
		} catch (err: any) {
			if (progressInterval) clearInterval(progressInterval);
			console.error("Metadata sync failed:", err);
			const errDetail =
				err?.response?.data?.detail ||
				err?.message ||
				"Failed to sync metadata from MangaDex.";
			setSyncProgress(100);
			setSyncStatusMsg(`Sync failed: ${errDetail}`);
			addLog(`Step 1 failure: ${errDetail}`);
			setSyncSteps((prev) => ({
				metadata: "failed",
				covers: prev.covers === "running" ? "failed" : prev.covers,
				recommendations:
					prev.recommendations === "running" ? "failed" : prev.recommendations,
			}));
		}
	};

	return {
		isSyncModalOpen,
		setIsSyncModalOpen,
		syncSteps,
		syncStatusMsg,
		syncStats,
		syncLogs,
		syncProgress,
		handleSyncMetadata,
	};
}
