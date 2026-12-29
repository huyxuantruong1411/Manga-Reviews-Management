export const formatLogTimestamp = (ts: string) => {
	if (!ts) return "";
	let dateStr = ts;
	if (
		!dateStr.endsWith("Z") &&
		!dateStr.includes("+") &&
		!dateStr.includes("-", 10)
	) {
		dateStr += "Z";
	}
	const d = new Date(dateStr);
	return isNaN(d.getTime())
		? ts
		: d.toLocaleString(undefined, {
				year: "numeric",
				month: "numeric",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
				second: "2-digit",
				hour12: true,
			});
};

export const formatHistoryValue = (
	field: string | undefined,
	val: any,
	allTags: Array<{ _id: string; name: { en: string } }> = [],
): string => {
	if (val === null || val === undefined) return "";
	const strVal = typeof val === "string" ? val : JSON.stringify(val);
	if (
		!strVal ||
		strVal === '""' ||
		strVal === "null" ||
		strVal === "[]" ||
		strVal === "{}"
	) {
		return "(empty)";
	}

	if (field === "tag_ids") {
		const hex24Regex = /[0-9a-fA-F]{24}/g;
		const ids = strVal.match(hex24Regex);
		if (ids && ids.length > 0) {
			const names = ids.map((id) => {
				const tag = allTags.find((t) => t._id === id);
				return tag ? tag.name.en : `Tag(${id.slice(-4)})`;
			});
			return names.join(", ");
		}
	}

	if (field === "alt_titles") {
		try {
			const cleaned = strVal.replace(/'/g, '"');
			const parsed = JSON.parse(cleaned);
			if (Array.isArray(parsed)) {
				return parsed
					.map((item: string) => {
						if (typeof item === "string" && item.includes("|")) {
							const [lang, ...rest] = item.split("|");
							return `[${lang.toUpperCase()}] ${rest.join("|")}`;
						}
						return item;
					})
					.join(", ");
			}
		} catch {
			const items = strVal.match(/'([^']+)'/g);
			if (items) {
				return items
					.map((s) => s.replace(/'/g, ""))
					.map((item) => {
						if (item.includes("|")) {
							const [lang, ...rest] = item.split("|");
							return `[${lang.toUpperCase()}] ${rest.join("|")}`;
						}
						return item;
					})
					.join(", ");
			}
		}
	}

	if (field === "read_status") {
		return strVal.replace(/_/g, " ").toUpperCase();
	}

	if (field === "personal_rating") {
		return strVal ? `${strVal} / 10 ★` : "None";
	}

	return strVal;
};

export const getActionBadge = (action: string) => {
	const norm = (action || "").toLowerCase();
	if (norm.includes("create") && norm.includes("review")) {
		return {
			label: "Review Added",
			bg: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
		};
	}
	if (norm.includes("update") && norm.includes("review")) {
		return {
			label: "Review Updated",
			bg: "bg-blue-500/10 text-blue-500 border-blue-500/20",
		};
	}
	if (norm.includes("delete") && norm.includes("review")) {
		return {
			label: "Review Deleted",
			bg: "bg-red-500/10 text-red-500 border-red-500/20",
		};
	}
	if (norm === "create") {
		return {
			label: "Manga Created",
			bg: "bg-green-500/10 text-green-500 border-green-500/20",
		};
	}
	if (norm.includes("status")) {
		return {
			label: "Status Updated",
			bg: "bg-purple-500/10 text-purple-500 border-purple-500/20",
		};
	}
	if (norm.includes("rating")) {
		return {
			label: "Rating Updated",
			bg: "bg-amber-500/10 text-amber-500 border-amber-500/20",
		};
	}
	if (norm.includes("metadata")) {
		return {
			label: "Metadata Updated",
			bg: "bg-cyan-500/10 text-cyan-500 border-cyan-500/20",
		};
	}
	if (norm.includes("download")) {
		return {
			label: "Download Completed",
			bg: "bg-teal-500/10 text-teal-500 border-teal-500/20",
		};
	}
	return {
		label: action.replace(/_/g, " "),
		bg: "bg-zinc-500/10 text-zinc-400 border-zinc-500/20",
	};
};
