const VI_NUMBER = new Intl.NumberFormat("vi-VN");
const VI_DATETIME = new Intl.DateTimeFormat("vi-VN", {
	dateStyle: "short",
	timeStyle: "medium",
});
const VI_TIME = new Intl.DateTimeFormat("vi-VN", {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
});

export function formatViNumber(value: number | null | undefined): string {
	if (value === null || value === undefined || !Number.isFinite(value)) {
		return "0";
	}
	return VI_NUMBER.format(value);
}

export function formatViDateTime(iso?: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return VI_DATETIME.format(d);
}

export function formatViTimeShort(iso?: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return VI_TIME.format(d);
}

export function formatRelativeVi(iso?: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "—";
	const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
	if (diffSec < 10) return "Vừa xong";
	if (diffSec < 60) return `${diffSec} giây trước`;
	const diffMin = Math.round(diffSec / 60);
	if (diffMin < 60) return `${diffMin} phút trước`;
	const diffHours = Math.round(diffMin / 60);
	if (diffHours < 24) return `${diffHours} giờ trước`;
	const diffDays = Math.round(diffHours / 24);
	return `${diffDays} ngày trước`;
}
