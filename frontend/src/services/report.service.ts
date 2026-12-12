import apiFetch from './api';

export type ReportStatus = 'pending' | 'resolved' | 'rejected';
export type ReportTargetType = 'post' | 'user' | 'event';

/** A report as moderators list it. `targetUsername` is set for user reports (the target's id). */
export interface Report {
    id: string;
    reporter: { id: string; username: string; name: string; email: string; profilePicture?: string };
    targetType: ReportTargetType;
    targetId: string;
    targetUsername?: string;
    targetDetails?: { username?: string; title?: string };
    reason: string;
    description?: string;
    status: ReportStatus;
    createdAt: string;
}

interface ApiReport extends Omit<Report, 'id' | 'reporter' | 'targetUsername'> {
    _id: string;
    reporter?: { _id: string; username?: string; name?: string; email?: string; profilePicture?: string };
}

const toReport = (report: ApiReport): Report => ({
    id: report._id,
    reporter: {
        id: report.reporter?._id || 'unknown',
        username: report.reporter?.username || 'unknown',
        name: report.reporter?.name || report.reporter?.username || 'Unknown',
        email: report.reporter?.email || '',
        profilePicture: report.reporter?.profilePicture,
    },
    targetType: report.targetType,
    targetId: report.targetId,
    targetUsername: report.targetType === 'user' ? report.targetId : undefined,
    targetDetails: report.targetDetails,
    reason: report.reason,
    description: report.description,
    status: report.status,
    createdAt: report.createdAt,
});

/** Every report the caller moderates, newest first, optionally of one status. */
export async function listReports(status?: ReportStatus) {
    const data = await apiFetch<ApiReport[]>('/report/admin/all', { query: { status } });
    return (data || []).map(toReport);
}

/** The reports on one event's posts. */
export async function listEventReports(eventId: string) {
    const data = await apiFetch<ApiReport[]>(`/report/event/${eventId}/reports`);
    return (data || []).map(toReport);
}

export async function setReportStatus(reportId: string, status: Exclude<ReportStatus, 'pending'>) {
    await apiFetch(`/report/${reportId}`, { method: 'PATCH', body: JSON.stringify({ status }) });
}

export interface ReportData {
    reason: string;
    description?: string;
}

export async function reportEvent(eventId: string, data: ReportData) {
    return apiFetch('/report/event', {
        method: 'POST',
        body: JSON.stringify({ eventId, ...data }),
        headers: { "Content-Type": "application/json" }
    });
}

export async function reportUser(userId: string, data: ReportData) {
    return apiFetch('/report/user', {
        method: 'POST',
        body: JSON.stringify({ targetId: userId, ...data }),
        headers: { "Content-Type": "application/json" }
    });
}

export async function reportPost(postId: string, data: ReportData) {
    return apiFetch('/report/post', {
        method: 'POST',
        body: JSON.stringify({ postId, ...data }),
        headers: { "Content-Type": "application/json" }
    });
}
