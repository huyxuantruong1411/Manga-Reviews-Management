import {
	BarChart3,
	Compass,
	Database,
	DownloadCloud,
	History,
	Languages,
	ListChecks,
	type LucideIcon,
	Microscope,
	Palette,
	RefreshCw,
	ScanSearch,
	Settings,
	Sparkles,
	Tag,
	Trophy,
	Wrench,
} from "lucide-react";

export interface NavItemConfig {
	id: string;
	to: string;
	label: string;
	shortLabel?: string;
	goKey?: string;
	icon: LucideIcon;
	keywords: string[];
	requiresSemantic?: boolean;
	badgeKey?: "downloads";
	end?: boolean;
}

export interface NavGroupConfig {
	id: string;
	label: string;
	items: NavItemConfig[];
}

export const NAV_GROUPS: NavGroupConfig[] = [
	{
		id: "library",
		label: "Thư viện",
		items: [
			{
				id: "library",
				to: "/",
				label: "Thư viện Manga",
				goKey: "l",
				icon: Compass,
				keywords: ["manga", "library", "thu vien", "home", "danh sach"],
				end: true,
			},
			{
				id: "tags",
				to: "/tags",
				label: "Quản lý Thẻ",
				goKey: "t",
				icon: Tag,
				keywords: ["tags", "the loai", "genre", "categories"],
			},
			{
				id: "lists",
				to: "/lists",
				label: "Danh sách",
				goKey: "i",
				icon: ListChecks,
				keywords: ["lists", "danh sach", "collection", "bo suu tap"],
			},
			{
				id: "tierlists",
				to: "/tierlists",
				label: "Tierlist Studio",
				goKey: "r",
				icon: Trophy,
				keywords: ["tierlist", "tier", "xep hang", "ranking", "studio"],
			},
		],
	},
	{
		id: "reading-language",
		label: "Đọc & Ngôn ngữ",
		items: [
			{
				id: "panel-words",
				to: "/panel-words-detector",
				label: "Quét Từ Khung Truyện",
				shortLabel: "Panel OCR",
				goKey: "p",
				icon: ScanSearch,
				keywords: [
					"panel",
					"ocr",
					"words",
					"detector",
					"khung truyen",
					"tu vung",
				],
			},
			{
				id: "translation",
				to: "/translation",
				label: "Xưởng Dịch Thuật",
				goKey: "x",
				icon: Languages,
				keywords: ["translation", "studio", "dich thuat", "translate"],
			},
			{
				id: "semantic-lab",
				to: "/semantic-lab",
				// Exact label required by E2E suite (ux-audit-semantic.spec.ts)
				label: "Phòng đặc trưng",
				goKey: "f",
				icon: Microscope,
				keywords: ["semantic", "lab", "dac trung", "curation", "pipeline"],
				requiresSemantic: true,
			},
		],
	},
	{
		id: "data-sync",
		label: "Dữ liệu & Đồng bộ",
		items: [
			{
				id: "downloads",
				to: "/downloads",
				label: "Tải Xuống",
				goKey: "d",
				icon: DownloadCloud,
				keywords: ["downloads", "tai xuong", "queue", "chapters"],
				badgeKey: "downloads",
			},
			{
				id: "sync",
				to: "/sync",
				label: "Đồng Bộ MangaDex",
				goKey: "m",
				icon: RefreshCw,
				keywords: ["sync", "mangadex", "dong bo", "pools", "batch"],
			},
			{
				id: "datalake-pool",
				to: "/datalake-pool",
				label: "Kho Lưu Trữ (ETL)",
				goKey: "k",
				icon: Database,
				keywords: [
					"datalake",
					"pool",
					"etl",
					"storage",
					"connector",
					"kho luu tru",
				],
			},
		],
	},
	{
		id: "analytics",
		label: "Phân tích",
		items: [
			{
				id: "analytics",
				to: "/analytics",
				label: "Phân Tích & Thống Kê",
				goKey: "c",
				icon: BarChart3,
				end: true,
				keywords: ["analytics", "thong ke", "charts", "reviews", "corpus"],
			},
			{
				id: "insights",
				to: "/insights",
				label: "Phân Tích Chuyên Sâu",
				goKey: "n",
				icon: Sparkles,
				keywords: [
					"insight",
					"chuyen sau",
					"olap",
					"medallion",
					"goi y",
					"hanh dong",
					"perspective",
				],
			},
		],
	},
	{
		id: "system",
		label: "Hệ thống",
		items: [
			{
				id: "audit-logs",
				to: "/audit-logs",
				label: "Nhật Ký Hệ Thống",
				goKey: "h",
				icon: History,
				keywords: ["audit", "logs", "nhat ky", "kibana", "observability"],
			},
			{
				id: "tools",
				to: "/tools",
				label: "Công Cụ Ảnh",
				goKey: "b",
				icon: Wrench,
				keywords: ["tools", "image", "color", "cong cu anh"],
			},
			{
				id: "settings",
				to: "/settings",
				label: "Cài Đặt",
				goKey: "s",
				icon: Settings,
				keywords: ["settings", "cai dat", "preferences", "theme", "livestream"],
			},
		],
	},
];

export const DEV_NAV_ITEM: NavItemConfig = {
	id: "design-system",
	to: "/design-system",
	label: "Design System",
	icon: Palette,
	keywords: ["design", "system", "tokens", "components", "catalog", "ui"],
};

export interface BreadcrumbEntry {
	label: string;
	to?: string;
}

export interface RouteMeta {
	title: string;
	group?: string;
	breadcrumbs: BreadcrumbEntry[];
}

export function getVisibleNavGroups(
	semanticEnabled: boolean,
): NavGroupConfig[] {
	return NAV_GROUPS.map((group) => ({
		...group,
		items: group.items.filter(
			(item) => !item.requiresSemantic || semanticEnabled,
		),
	})).filter((group) => group.items.length > 0);
}

export function resolveRouteMeta(pathname: string, search = ""): RouteMeta {
	const clean = pathname.replace(/\/+$/, "") || "/";

	if (clean === "/") {
		return {
			title: "Thư viện Manga",
			group: "Thư viện",
			breadcrumbs: [{ label: "Thư viện Manga" }],
		};
	}

	if (clean.startsWith("/manga/")) {
		const segments = clean.split("/").filter(Boolean);
		const tabLabels: Record<string, string> = {
			chapters: "Chương",
			panels: "Khung truyện",
			reviews: "Đánh giá",
			art: "Bìa & Art",
			recommendations: "Gợi ý",
			logs: "Nhật ký",
		};
		const params = new URLSearchParams(search);
		const queryTab = params.get("tab") ?? undefined;
		const queryReview = params.get("review") ?? undefined;
		const rawTab = segments[2] || queryTab;
		const sub =
			rawTab && rawTab !== "details" && rawTab !== "overview"
				? tabLabels[rawTab]
				: undefined;
		const breadcrumbs: BreadcrumbEntry[] = [
			{ label: "Thư viện", to: "/" },
			sub
				? { label: "Chi tiết Manga", to: `/manga/${segments[1]}` }
				: { label: "Chi tiết Manga" },
		];
		if (sub) {
			if (sub === "Đánh giá" && queryReview) {
				const reviewLabel =
					queryReview === "new" ? "Viết đánh giá" : "Chỉnh sửa đánh giá";
				breadcrumbs.push({
					label: sub,
					to: `/manga/${segments[1]}?tab=reviews`,
				});
				breadcrumbs.push({ label: reviewLabel });
				return {
					title: `Chi tiết Manga · ${reviewLabel}`,
					group: "Thư viện",
					breadcrumbs,
				};
			}
			breadcrumbs.push({ label: sub });
		}
		return {
			title: sub ? `Chi tiết Manga · ${sub}` : "Chi tiết Manga",
			group: "Thư viện",
			breadcrumbs,
		};
	}

	if (clean === "/tierlists/new") {
		return {
			title: "Tạo Tierlist",
			group: "Thư viện",
			breadcrumbs: [
				{ label: "Thư viện", to: "/" },
				{ label: "Tierlist Studio", to: "/tierlists" },
				{ label: "Tạo mới" },
			],
		};
	}

	if (clean.startsWith("/tierlists/")) {
		return {
			title: "Bàn xếp hạng",
			group: "Thư viện",
			breadcrumbs: [
				{ label: "Thư viện", to: "/" },
				{ label: "Tierlist Studio", to: "/tierlists" },
				{ label: "Bàn xếp hạng" },
			],
		};
	}

	if (clean.startsWith("/lists/")) {
		return {
			title: "Chi tiết Danh sách",
			group: "Thư viện",
			breadcrumbs: [
				{ label: "Thư viện", to: "/" },
				{ label: "Danh sách", to: "/lists" },
				{ label: "Chi tiết" },
			],
		};
	}

	if (clean.startsWith("/author/")) {
		const segments = clean.split("/").filter(Boolean);
		const rawName = decodeURIComponent(segments[segments.length - 1] || "");
		return {
			title: rawName ? `Tác giả: ${rawName}` : "Chi tiết Tác giả",
			group: "Thư viện",
			breadcrumbs: [
				{ label: "Thư viện", to: "/" },
				{ label: rawName || "Tác giả" },
			],
		};
	}

	if (clean === "/design-system") {
		return {
			title: "Design System",
			group: "Hệ thống",
			breadcrumbs: [
				{ label: "Hệ thống", to: "/settings" },
				{ label: "Design System" },
			],
		};
	}

	const aliasMap: Record<string, string> = {
		"/panels": "/panel-words-detector",
		"/studio": "/translation",
		"/reader-pool": "/datalake-pool",
		"/audit": "/audit-logs",
		"/analytics-lab": "/insights",
	};
	const target = aliasMap[clean] ?? clean;

	for (const group of NAV_GROUPS) {
		for (const item of group.items) {
			if (item.to === target) {
				return {
					title: item.label,
					group: group.label,
					breadcrumbs: [{ label: group.label }, { label: item.label }],
				};
			}
		}
	}

	return {
		title: "Không tìm thấy trang",
		breadcrumbs: [{ label: "Thư viện", to: "/" }, { label: "404" }],
	};
}
