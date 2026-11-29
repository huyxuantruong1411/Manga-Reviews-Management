import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/react-query";
import { AlertCircle, Microscope, RefreshCw } from "lucide-react";
import type React from "react";
import { Link } from "react-router-dom";
import { semanticApi } from "@/api/semantic";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

const semanticQueryClient = new QueryClient({
	defaultOptions: {
		queries: {
			retry: 1,
			staleTime: 30_000,
		},
	},
});

const SemanticLabShell: React.FC = () => {
	const { data, isLoading, isError, refetch } = useQuery({
		queryKey: ["semantic", "capabilities"],
		queryFn: semanticApi.getCapabilities,
	});

	if (isLoading) {
		return (
			<div
				className="p-4 sm:p-6 space-y-4"
				role="status"
				aria-label="Đang tải năng lực trích xuất đặc trưng"
			>
				<Skeleton className="h-10 w-64" />
				<Skeleton className="h-32 w-full" />
			</div>
		);
	}

	if (isError || !data) {
		return (
			<div className="p-4 sm:p-6">
				<Card className="border-destructive/40">
					<CardHeader>
						<CardTitle className="flex items-center gap-2 text-destructive">
							<AlertCircle className="h-5 w-5" />
							<span>Phòng đặc trưng chưa khả dụng</span>
						</CardTitle>
					</CardHeader>
					<CardContent className="space-y-4">
						<p className="text-sm text-muted-foreground">
							Module trích xuất đặc trưng ngữ nghĩa hiện đang tắt (
							<code>SEMANTIC_ENABLED=false</code>) hoặc không kết nối được máy
							chủ.
						</p>
						<div className="flex flex-wrap gap-2">
							<Button type="button" onClick={() => void refetch()}>
								<RefreshCw className="mr-2 h-4 w-4" />
								Thử lại
							</Button>
							<Button type="button" variant="outline" asChild>
								<Link to="/">Về thư viện manga</Link>
							</Button>
						</div>
					</CardContent>
				</Card>
			</div>
		);
	}

	const readyCount = data.stages.filter(
		(s) => s.status === "ready" || s.status === "degraded",
	).length;

	if (data.stages.length === 0) {
		return (
			<div className="p-4 sm:p-6">
				<Card>
					<CardContent className="py-10 text-center space-y-3">
						<Microscope className="mx-auto h-10 w-10 text-muted-foreground" />
						<p className="text-sm text-muted-foreground">
							Chưa có stage nào được đăng ký trong hệ thống.
						</p>
						<Button type="button" onClick={() => void refetch()}>
							Tải lại
						</Button>
					</CardContent>
				</Card>
			</div>
		);
	}

	return (
		<div className="p-4 sm:p-6 space-y-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					<Microscope className="h-6 w-6 text-brand-orange" />
					<div>
						<h1 className="text-2xl font-bold tracking-tight">
							Phòng đặc trưng ngữ nghĩa
						</h1>
						<p className="text-sm text-muted-foreground">
							Tinh tuyển trang, chọn trang đa bộ và trích xuất đặc trưng theo
							stage.
						</p>
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<Badge variant="secondary">Hồ sơ: {data.profile}</Badge>
					<Badge variant="outline">
						{readyCount}/{data.stages.length} stage sẵn sàng
					</Badge>
				</div>
			</div>
			<Card>
				<CardHeader>
					<CardTitle className="text-base">Trạng thái stage hệ thống</CardTitle>
				</CardHeader>
				<CardContent>
					<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
						{data.stages.map((stage) => (
							<div
								key={stage.key}
								className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"
							>
								<div className="min-w-0">
									<div className="font-mono text-xs font-semibold truncate">
										{stage.key}
									</div>
									<div className="text-xs text-muted-foreground truncate">
										{stage.title}
									</div>
								</div>
								<Badge variant="outline">{stage.status}</Badge>
							</div>
						))}
					</div>
				</CardContent>
			</Card>
		</div>
	);
};

export const SemanticLabPage: React.FC = () => (
	<QueryClientProvider client={semanticQueryClient}>
		<SemanticLabShell />
	</QueryClientProvider>
);

export default SemanticLabPage;
