export const myRequestsPath = "/my-requests";

export const weeklySummaryPath = "/overview/weekly-summary";
export const weeklySummaryHeader = "x-mahamm-weekly-summary";

export function weeklySummaryHref(weekStart: string) {
  return `${weeklySummaryPath}?week=${encodeURIComponent(weekStart)}`;
}

export const dailyDigestAnchorId = "daily-digest";
export const dailyDigestToggleId = `${dailyDigestAnchorId}-toggle`;
export const dailyDigestNotificationHref = `/?digest=open#${dailyDigestAnchorId}`;
