import {
	BookOpen,
	CheckCircle2,
	Layers,
	Palette,
	Sparkles,
	Star,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import {
	ChartCard,
	DataState,
	FilterBar,
	MangaCover,
	PageShell,
	StatCard,
	StatusBadge,
	Workbench,
} from "@/components/patterns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTheme } from "@/hooks/useTheme";

const SEMANTIC_SWATCHES = [
	{ name: "background", cls: "bg-background text-foreground border" },
	{ name: "card", cls: "bg-card text-card-foreground border" },
	{ name: "muted", cls: "bg-muted text-muted-foreground border" },
	{ name: "primary", cls: "bg-primary text-primary-foreground" },
	{ name: "brand-orange", cls: "bg-brand-orange text-primary-foreground" },
	{ name: "brand-coral", cls: "bg-brand-coral text-primary-foreground" },
	{
		name: "success",
		cls: "bg-success-subtle text-success-foreground border border-success-border",
	},
	{
		name: "warning",
		cls: "bg-warning-subtle text-warning-foreground border border-warning-border",
	},
	{
		name: "destructive",
		cls: "bg-destructive-subtle text-destructive-foreground border border-destructive-border",
	},
	{
		name: "info",
		cls: "bg-info-subtle text-info-foreground border border-info-border",
	},
] as const;

const CHART_SWATCHES = [
	{ name: "chart-1", cls: "bg-chart-1" },
	{ name: "chart-2", cls: "bg-chart-2" },
	{ name: "chart-3", cls: "bg-chart-3" },
	{ name: "chart-4", cls: "bg-chart-4" },
	{ name: "chart-5", cls: "bg-chart-5" },
	{ name: "chart-6", cls: "bg-chart-6" },
	{ name: "chart-7", cls: "bg-chart-7" },
	{ name: "chart-8", cls: "bg-chart-8" },
] as const;

export const DesignSystemPage: React.FC = () => {
	const { theme, toggleTheme } = useTheme();
	const [demoState, setDemoState] = useState<
		"ready" | "loading" | "empty" | "error"
	>("ready");
	const [search, setSearch] = useState("");
	const [blurred, setBlurred] = useState(false);

	return (
		<PageShell
			eyebrow="Design System v2"
			icon={<Palette className="size-5" />}
			title="Catalog Giao Diện & Token"
			description="Nguồn tham chiếu chuẩn cho màu sắc, typography, primitives shadcn và các composite pattern dùng chung toàn hệ thống."
			badges={<StatusBadge tone="primary">WCAG 2.2 AA</StatusBadge>}
			actions={
				<Button type="button" variant="outline" onClick={toggleTheme}>
					Chế độ hiện tại: {theme === "dark" ? "Tối" : "Sáng"}
				</Button>
			}
		>
			<Tabs defaultValue="tokens" className="space-y-6">
				<TabsList className="max-w-full flex-wrap">
					<TabsTrigger value="tokens">Màu sắc & Chart</TabsTrigger>
					<TabsTrigger value="primitives">Primitives</TabsTrigger>
					<TabsTrigger value="patterns">Composite Patterns</TabsTrigger>
				</TabsList>

				<TabsContent value="tokens" className="space-y-6">
					<Card>
						<CardHeader>
							<CardTitle>Semantic Tokens</CardTitle>
							<CardDescription>
								Tất cả giao diện mới sử dụng token ngữ nghĩa thay cho mã hex
								hoặc palette gray/zinc thô.
							</CardDescription>
						</CardHeader>
						<CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
							{SEMANTIC_SWATCHES.map((swatch) => (
								<div
									key={swatch.name}
									className={`flex h-20 flex-col justify-between rounded-xl p-3 text-xs font-semibold ${swatch.cls}`}
								>
									<span>{swatch.name}</span>
									<span className="font-mono font-normal">Aa Bb 123</span>
								</div>
							))}
						</CardContent>
					</Card>

					<Card>
						<CardHeader>
							<CardTitle>Chart Palette (8 kênh phân biệt màu)</CardTitle>
							<CardDescription>
								Tự động thích ứng Light / Dark mode qua{" "}
								<code>--chart-1..8</code>.
							</CardDescription>
						</CardHeader>
						<CardContent className="grid grid-cols-4 gap-3 sm:grid-cols-8">
							{CHART_SWATCHES.map((swatch) => (
								<div key={swatch.name} className="space-y-1.5 text-center">
									<div
										className={`h-12 w-full rounded-xl border border-border/50 ${swatch.cls}`}
									/>
									<span className="font-mono text-xs text-muted-foreground">
										{swatch.name}
									</span>
								</div>
							))}
						</CardContent>
					</Card>
				</TabsContent>

				<TabsContent value="primitives" className="space-y-6">
					<div className="grid gap-4 md:grid-cols-2">
						<Card>
							<CardHeader>
								<CardTitle>Buttons & Badges</CardTitle>
							</CardHeader>
							<CardContent className="space-y-4">
								<div className="flex flex-wrap gap-2">
									<Button type="button">Primary</Button>
									<Button type="button" variant="secondary">
										Secondary
									</Button>
									<Button type="button" variant="outline">
										Outline
									</Button>
									<Button type="button" variant="ghost">
										Ghost
									</Button>
									<Button type="button" variant="destructive">
										Destructive
									</Button>
									<Button type="button" disabled>
										Disabled
									</Button>
								</div>
								<div className="flex flex-wrap gap-2">
									<StatusBadge tone="neutral">Mặc định</StatusBadge>
									<StatusBadge tone="primary" dot>
										Đang hoạt động
									</StatusBadge>
									<StatusBadge tone="success" dot pulse>
										Hoàn tất
									</StatusBadge>
									<StatusBadge tone="warning" dot>
										Cảnh báo
									</StatusBadge>
									<StatusBadge tone="destructive" dot>
										Lỗi
									</StatusBadge>
									<StatusBadge tone="info">Thông tin</StatusBadge>
								</div>
							</CardContent>
						</Card>

						<Card>
							<CardHeader>
								<CardTitle>Form Controls & Phím tắt</CardTitle>
							</CardHeader>
							<CardContent className="space-y-4">
								<div className="space-y-1.5">
									<Label htmlFor="ds-sample-input">Tên bộ manga</Label>
									<Input id="ds-sample-input" placeholder="Nhập tiêu đề..." />
								</div>
								<div className="flex items-center justify-between">
									<Label htmlFor="ds-blur-switch">Làm mờ bìa mẫu</Label>
									<Switch
										id="ds-blur-switch"
										checked={blurred}
										onCheckedChange={setBlurred}
									/>
								</div>
								<div className="flex items-center gap-2 text-xs text-muted-foreground">
									<span>Mở tìm kiếm nhanh:</span>
									<Kbd>Ctrl</Kbd>
									<span>+</span>
									<Kbd>K</Kbd>
								</div>
							</CardContent>
						</Card>
					</div>
				</TabsContent>

				<TabsContent value="patterns" className="space-y-6">
					{/* StatCard strip */}
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
						<StatCard
							label="Tổng số Manga"
							value="1,248"
							hint="Tăng 14 bộ trong tháng"
							accent="primary"
							icon={<BookOpen className="size-5" />}
						/>
						<StatCard
							label="Đánh giá trung bình"
							value="8.42"
							delta={<Badge variant="secondary">+0.15</Badge>}
							accent="warning"
							icon={<Star className="size-5" />}
						/>
						<StatCard
							label="Trạng thái kiểm thử"
							value="100%"
							hint="WCAG AA & Responsive"
							accent="success"
							icon={<CheckCircle2 className="size-5" />}
						/>
					</div>

					{/* FilterBar + DataState demo */}
					<FilterBar
						searchValue={search}
						onSearchChange={setSearch}
						searchPlaceholder="Thử nhập từ khóa lọc..."
						activeFilterCount={demoState === "ready" ? 0 : 1}
						onResetFilters={() => {
							setSearch("");
							setDemoState("ready");
						}}
						trailing={
							<div className="flex flex-wrap gap-1.5">
								{(["ready", "loading", "empty", "error"] as const).map((s) => (
									<Button
										key={s}
										type="button"
										size="sm"
										variant={demoState === s ? "default" : "outline"}
										onClick={() => setDemoState(s)}
									>
										{s}
									</Button>
								))}
							</div>
						}
					/>

					<DataState
						isLoading={demoState === "loading"}
						isEmpty={demoState === "empty"}
						isError={demoState === "error"}
						error={new Error("Mất kết nối máy chủ mô phỏng (HTTP 503)")}
						onRetry={() => setDemoState("ready")}
						emptyAction={
							<Button
								type="button"
								size="sm"
								onClick={() => setDemoState("ready")}
							>
								Khôi phục dữ liệu mẫu
							</Button>
						}
					>
						<div className="grid gap-4 md:grid-cols-3">
							<MangaCover
								src={null}
								alt="Bìa minh họa"
								blurred={blurred}
								topLeft={<Badge>Reading</Badge>}
								topRight={<Badge variant="secondary">8.5 ★</Badge>}
								bottomOverlay={
									<p className="truncate text-sm font-bold">
										Manga Cover Pattern
									</p>
								}
							/>
							<div className="md:col-span-2">
								<ChartCard
									title="ChartCard Pattern"
									description="Bao bọc mọi biểu đồ bằng khung Loading / Empty / Error thống nhất."
								>
									<div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-border bg-muted/40 text-sm text-muted-foreground">
										<Sparkles className="mr-2 size-4 text-primary" />
										Khu vực vẽ Recharts / Perspective
									</div>
								</ChartCard>
							</div>
						</div>
					</DataState>

					{/* Workbench demo */}
					<Workbench
						leftTitle="Nguồn"
						rightTitle="Inspector"
						toolbar={
							<span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
								<Layers className="size-4 text-primary" />
								Workbench 3-pane responsive (tự thu về Sheet trên mobile)
							</span>
						}
						leftPane={
							<p className="text-xs text-muted-foreground">
								Danh sách manga / chương / nguồn đầu vào.
							</p>
						}
						rightPane={
							<p className="text-xs text-muted-foreground">
								Thuộc tính vùng OCR, bản dịch hoặc metadata chi tiết.
							</p>
						}
					>
						<div className="flex h-36 items-center justify-center rounded-2xl border border-border bg-card text-sm text-muted-foreground">
							Canvas làm việc chính
						</div>
					</Workbench>
				</TabsContent>
			</Tabs>
		</PageShell>
	);
};

export default DesignSystemPage;
