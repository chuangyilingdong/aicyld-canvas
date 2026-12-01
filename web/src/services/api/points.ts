import { http } from "@/services/api/request";

export type PointsWallet = {
    pointsSub: number;
    pointsPaid: number;
    total: number;
    subPlan?: string;
    subExpiresAt?: string | null;
    pointsExpiresAt?: string | null;
};

export type PointsLedgerItem = {
    id: string;
    source: string;
    amount: number;
    refId?: string | null;
    pool?: string;
    note?: string | null;
    createdAt: string;
    orderAmountYuan?: number | null;
    orderPayMethod?: string | null;
    payChannel?: string | null;
    taskId?: string | null;
    projectId?: string | null;
    projectName?: string | null;
    modelKey?: string | null;
    modelDisplayName?: string | null;
    modelCategory?: string | null;
    operation?: string | null;
    billingStatus?: string | null;
    taskType?: string | null;
    taskStatus?: string | null;
    taskOperation?: string | null;
    taskModel?: string | null;
    taskDetail?: string | null;
};

export type PointsSummary = {
    totalEarn: number;
    totalSpend: number;
    totalExpire: number;
};

export type RechargeOption = {
    points: number;
    priceYuan: number;
    popular?: boolean;
    badge?: string;
};

export type PointsPlans = {
    plans?: Record<string, unknown>;
    recharges: RechargeOption[];
};

export type PointsOrder = {
    id: string;
    type: string;
    amountYuan: number;
    pointsGrant: number;
    status: string;
};

export type PointsPayment = {
    outTradeNo: string;
    qrDataUrl?: string;
    codeUrl?: string;
    qrCode?: string;
    url?: string;
};

export function getPointsWallet() {
    return http.get<PointsWallet>("/points/wallet");
}

export type PointsLedgerQuery = {
    filter: "earn" | "spend" | "expire";
    limit?: number;
    offset?: number;
    from?: string;
    to?: string;
    category?: string;
    modelKey?: string;
    projectId?: string;
    taskId?: string;
};

export function getPointsLedger(params: PointsLedgerQuery) {
    const query = new URLSearchParams({ filter: params.filter });
    for (const key of ["limit", "offset", "from", "to", "category", "modelKey", "projectId", "taskId"] as const) {
        const value = params[key];
        if (value != null && String(value).trim() !== "") query.set(key, String(value).trim());
    }
    return http.get<{ items: PointsLedgerItem[]; total: number }>(`/points/ledger?${query.toString()}`);
}

export function getPointsSummary() {
    return http.get<PointsSummary>("/points/summary");
}

export function getPointsPlans() {
    return http.get<PointsPlans>("/points/plans");
}

export function createPointsRechargeOrder(option: RechargeOption, payMethod: "wechat" | "alipay") {
    return http.post<{ order: PointsOrder }>("/points/order", {
        type: "recharge",
        payMethod,
        pointsPkg: `${option.points}_${option.priceYuan}`,
    });
}

export function createPointsPayment(orderId: string, method: "wechat" | "alipay") {
    return http.post<PointsPayment>(method === "wechat" ? "/points/pay/wxpay" : "/points/pay/alipay", { orderId });
}

export type PointsPaymentStatus = { trade_state?: string; tradeStatus?: string; status?: string; state?: string };

export function queryPointsPayment(outTradeNo: string, method: "wechat" | "alipay") {
    return method === "wechat"
        ? http.get<PointsPaymentStatus>(`/points/pay/wxpay/query/${encodeURIComponent(outTradeNo)}`)
        : http.get<PointsPaymentStatus>(`/points/pay/alipay/status?outTradeNo=${encodeURIComponent(outTradeNo)}`);
}
