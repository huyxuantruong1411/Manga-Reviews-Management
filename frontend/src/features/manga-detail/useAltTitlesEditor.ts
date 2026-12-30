import { useState } from "react";
import client from "../../api/client";
import type { AlertType } from "../../hooks/useAlert";
import type { AuditLog, Manga } from "./types";

interface UseAltTitlesEditorOptions {
	id: string | undefined;
	manga: Manga | null;
	setManga: React.Dispatch<React.SetStateAction<Manga | null>>;
	setHistory: React.Dispatch<React.SetStateAction<AuditLog[]>>;
	showAlert: (opts: {
		title: string;
		message: string;
		type?: AlertType;
	}) => void;
	showToast: (message: string, type?: AlertType) => void;
}

export function useAltTitlesEditor({
	id,
	manga,
	setManga,
	setHistory,
	showAlert,
	showToast,
}: UseAltTitlesEditorOptions) {
	const [isEditingAltTitles, setIsEditingAltTitles] = useState(false);
	const [localAltTitles, setLocalAltTitles] = useState<string[]>([]);
	const [newAltTitle, setNewAltTitle] = useState("");
	const [newAltLang, setNewAltLang] = useState("vi");
	const [savingAltTitles, setSavingAltTitles] = useState(false);

	const handleStartEditAltTitles = () => {
		if (!manga) return;
		setLocalAltTitles([...(manga.alt_titles || [])]);
		setNewAltTitle("");
		setNewAltLang("vi");
		setIsEditingAltTitles(true);
	};

	const handleAddAltTitle = () => {
		const trimmed = newAltTitle.trim();
		if (!trimmed) return;
		const lang = newAltLang.trim().toLowerCase();
		const formatted = lang ? `${lang}|${trimmed}` : trimmed;
		setLocalAltTitles((prev) =>
			prev.includes(formatted) ? prev : [...prev, formatted],
		);
		setNewAltTitle("");
	};

	const handleDeleteAltTitle = (index: number) => {
		setLocalAltTitles((prev) => prev.filter((_, i) => i !== index));
	};

	const handleSaveAltTitles = async () => {
		if (!manga || !id) return;
		try {
			setSavingAltTitles(true);
			const formData = new FormData();
			formData.append(
				"metadata",
				JSON.stringify({ alt_titles: localAltTitles }),
			);

			const res = await client.put(`/api/manga/${manga._id}`, formData, {
				headers: { "Content-Type": "multipart/form-data" },
			});
			setManga((prev) =>
				prev
					? {
							...prev,
							...res.data,
							cover_url: res.data.cover_url || prev.cover_url || null,
						}
					: res.data,
			);
			setIsEditingAltTitles(false);

			const historyRes = await client.get(`/api/manga/${id}/history`);
			setHistory(historyRes.data);

			showToast("Alternative titles updated successfully!", "success");
		} catch (err) {
			console.error("Failed to save alt titles:", err);
			showAlert({
				title: "Save Failed",
				message: "Failed to save alternative titles.",
				type: "error",
			});
		} finally {
			setSavingAltTitles(false);
		}
	};

	return {
		isEditingAltTitles,
		setIsEditingAltTitles,
		localAltTitles,
		setLocalAltTitles,
		newAltTitle,
		setNewAltTitle,
		newAltLang,
		setNewAltLang,
		savingAltTitles,
		handleStartEditAltTitles,
		handleAddAltTitle,
		handleDeleteAltTitle,
		handleSaveAltTitles,
	};
}
